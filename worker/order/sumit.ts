/**
 * SUMIT API client. Schema: https://api.sumit.co.il/swagger/v1/swagger.json
 *
 * Every call is a JSON POST carrying the company credentials. HTTP 200 alone
 * means little: a call succeeded only when the body's Status is 0, and a
 * payment only when it is valid with status "000".
 */
import { countryName } from '../../src/lib/countries';
import type { CustomerDetails } from '../../src/lib/order';
import { SHIPPING, type Product } from '../../src/lib/products';
import type { Env } from '../env';

const API_URL = 'https://api.sumit.co.il';
const TIMEOUT_MS = 20_000;
const MAX_PDF_BYTES = 5 * 1024 * 1024;
/** payments/list pages hold 1,000 payments; a day needs far fewer. */
const MAX_LIST_PAGES = 3;

const STATUS_SUCCESS = 0;
export const CURRENCY_ILS = 0;
const LANGUAGE_ENGLISH = 1;
const DOCUMENT_INVOICE_AND_RECEIPT = 1;
/**
 * Search modes. An email search reuses an older customer record, name included;
 * an SKU search writes an unknown SKU onto some existing item that has none, so
 * the receipt shows that item's name. So every order gets a new customer, and
 * items are found by exact name.
 */
const CUSTOMER_NEW = 1;
const ITEM_BY_NAME = 3;
const PAGE_HEADER = 'Open Allergy Cards';

/** The fields of SUMIT's Payment object that we read. */
export interface SumitPayment {
  ID: number;
  ValidPayment: boolean;
  Status: string | null;
  Amount: number;
  Currency: number | null;
  ExternalIdentifier: string | null;
  /** 0 when the payment has no document (yet). */
  DocumentID: number;
}

export function sumitConfigured(env: Env): boolean {
  return Boolean(env.SUMIT_API_KEY) && /^\d+$/.test(env.SUMIT_COMPANY_ID ?? '');
}

async function post(env: Env, path: string, body: Record<string, unknown>): Promise<Response> {
  if (!sumitConfigured(env)) throw new Error('sumit_not_configured');
  try {
    return await fetch(`${env.SUMIT_API_URL ?? API_URL}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...body,
        Credentials: { CompanyID: Number(env.SUMIT_COMPANY_ID), APIKey: env.SUMIT_API_KEY },
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    throw new Error(err instanceof Error && err.name === 'TimeoutError' ? 'sumit_timeout' : 'sumit_unreachable');
  }
}

/** The call's Data, or a short error code. Error messages are not kept: they may quote customer details. */
async function call<T>(env: Env, path: string, body: Record<string, unknown>): Promise<T> {
  const response = await post(env, path, body);
  if (!response.ok) throw new Error(`sumit_http_${response.status}`);
  const result = (await response.json().catch(() => null)) as { Status?: unknown; Data?: unknown } | null;
  if (!result) throw new Error('sumit_bad_response');
  if (result.Status !== STATUS_SUCCESS) {
    throw new Error(typeof result.Status === 'number' ? `sumit_status_${result.Status}` : 'sumit_bad_response');
  }
  return result.Data as T;
}

function isPayment(value: unknown): value is SumitPayment {
  const p = value as SumitPayment | null;
  return typeof p === 'object' && p !== null && typeof p.ID === 'number' && typeof p.Amount === 'number';
}

export interface PaymentPageRequest {
  orderId: string;
  product: Product;
  customer: CustomerDetails;
  returnUrl: string;
  cancelUrl: string;
  ipnUrl: string;
}

/** Creates the hosted payment page (valid for 1 hour) and returns its URL. */
export async function beginRedirect(env: Env, req: PaymentPageRequest): Promise<string> {
  const { customer } = req;
  const data = await call<{ RedirectURL?: unknown } | null>(env, '/billing/payments/beginredirect/', {
    Customer: {
      Name: customer.name,
      EmailAddress: customer.email,
      Phone: customer.phone,
      City: customer.city,
      // SUMIT customers have no country field, so the receipt shows it as part of the address.
      Address: `${customer.street}, ${countryName(customer.country)}`,
      ZipCode: customer.zip,
      SearchMode: CUSTOMER_NEW,
    },
    Items: [
      {
        Item: { Name: req.product.name, SearchMode: ITEM_BY_NAME },
        Quantity: 1,
        UnitPrice: req.product.priceAgorot / 100,
        Currency: CURRENCY_ILS,
      },
      {
        Item: { Name: SHIPPING.name, SearchMode: ITEM_BY_NAME },
        Quantity: 1,
        UnitPrice: SHIPPING.priceAgorot / 100,
        Currency: CURRENCY_ILS,
      },
    ],
    VATIncluded: true,
    DocumentType: DOCUMENT_INVOICE_AND_RECEIPT,
    DocumentDescription: `Open Allergy Cards order ${req.orderId}`,
    ExternalIdentifier: req.orderId,
    RedirectURL: req.returnUrl,
    CancelRedirectURL: req.cancelUrl,
    IPNURL: req.ipnUrl,
    MaximumPayments: 0,
    ExpirationHours: 1,
    Header: PAGE_HEADER,
    Language: LANGUAGE_ENGLISH,
    DocumentLanguage: LANGUAGE_ENGLISH,
    // The customer gets the receipt once, in our email.
    SendDocumentByEmail: false,
    UpdateCustomerOnSuccess: false,
    UpdateOrganizationOnSuccess: true,
  });
  const url = data?.RedirectURL;
  if (typeof url !== 'string' || !url.startsWith('https://')) throw new Error('sumit_bad_response');
  return url;
}

export async function getPayment(env: Env, paymentId: number): Promise<SumitPayment> {
  const data = await call<{ Payment?: unknown } | null>(env, '/billing/payments/get/', { PaymentID: paymentId });
  if (!isPayment(data?.Payment)) throw new Error('sumit_bad_response');
  return data.Payment;
}

/** Valid payments made between two Unix times. */
export async function listPayments(env: Env, from: number, to: number): Promise<SumitPayment[]> {
  const payments: SumitPayment[] = [];
  for (let page = 0; page < MAX_LIST_PAGES; page++) {
    const data = await call<{ Payments?: unknown; HasNextPage?: unknown } | null>(env, '/billing/payments/list/', {
      Date_From: new Date(from * 1000).toISOString(),
      Date_To: new Date(to * 1000).toISOString(),
      Valid: true,
      StartIndex: page * 1000,
    });
    if (!Array.isArray(data?.Payments)) throw new Error('sumit_bad_response');
    payments.push(...data.Payments.filter(isPayment));
    if (data.HasNextPage !== true) break;
  }
  return payments;
}

/** The original receipt PDF. On failure SUMIT answers HTTP 200 with JSON, so the bytes are checked. */
export async function getDocumentPdf(env: Env, documentId: number): Promise<ArrayBuffer> {
  const response = await post(env, '/accounting/documents/getpdf/', { DocumentID: documentId, Original: true });
  if (!response.ok) throw new Error(`sumit_http_${response.status}`);
  const pdf = await response.arrayBuffer();
  const head = new TextDecoder().decode(new Uint8Array(pdf, 0, Math.min(4, pdf.byteLength)));
  if (head !== '%PDF') throw new Error('receipt_unavailable');
  if (pdf.byteLength > MAX_PDF_BYTES) throw new Error('receipt_too_large');
  return pdf;
}
