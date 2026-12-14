/**
 * Fulfillment: turns a paid order into the customer email and the print email
 * (sent by the Apps Script relay), then deletes the order's card and customer
 * details and its files.
 *
 * Each attempt takes a lease on the order (`lock_until`), so the payment
 * request's background task and the cron sweep never work on it at once. A
 * failed attempt schedules the next one with growing delays; after the last
 * one the order is marked failed and the admin gets its details by email. The
 * relay remembers which emails it already sent, so a retry after a lost reply
 * sends nothing twice.
 */
import { countryName } from '../../src/lib/countries';
import { DISPATCH_DAYS, PRODUCTS } from '../../src/lib/products';
import type { Env } from '../env';
import { EMAIL_PATTERN } from '../http';
import { sendAdminEmail } from './alerts';
import { loadCatalog } from './catalog';
import {
  claimOrder,
  getOrder,
  markFailed,
  markFulfilled,
  parseCard,
  parseCustomer,
  scheduleRetry,
  setDocumentId,
  type OrderRow,
} from './db';
import { cardPrintUrl, deleteOrderFiles, ensureCardPdf, hasOrderFile, putOrderFile, signedFileUrl } from './files';
import { adminEmails, emailAllowed, printShopEmails } from './mode';
import { sendToRelay, type RelayPayload } from './relay';
import { getDocumentPdf, getPayment } from './sumit';
import { nowSeconds } from './time';

export const MAX_ATTEMPTS = 6;
/** Longer than one attempt: a card render (up to about 30 s) plus the relay (up to 90 s). */
const LEASE_SECONDS = 180;
/** Wait before attempts 2 to 6; with the 5-minute sweep, about 2 hours from first to last. */
const RETRY_DELAYS_SECONDS = [5 * 60, 10 * 60, 20 * 60, 30 * 60, 60 * 60];
const RELAY_LINK_SECONDS = 3600;
/** Shorter than the file's own 7 days, which started up to 2 hours earlier. */
const ALERT_LINK_SECONDS = 6 * 86400;
/** The relay allows 5 recipients on the customer email: the customer plus 4 admins. */
const MAX_ADMINS = 4;
const MAX_PRINT_SHOP = 3;
const ERROR_CODE = /^[a-z0-9_]{1,60}$/;

/** A failure no retry can fix. */
class PermanentError extends Error {}

export type FulfillResult = 'fulfilled' | 'retry' | 'failed' | 'skipped';

/** Only our own short codes are stored or logged; other messages may contain personal details. */
export function errorCode(err: unknown): string {
  return err instanceof Error && ERROR_CODE.test(err.message) ? err.message : 'unexpected_error';
}

/** One fulfillment attempt. 'skipped' when the order is not paid, is leased, or is waiting for a retry. */
export async function fulfillOrder(env: Env, orderId: string): Promise<FulfillResult> {
  if (!(await claimOrder(env.DB, orderId, nowSeconds(), LEASE_SECONDS, MAX_ATTEMPTS))) return 'skipped';
  const order = await getOrder(env.DB, orderId);
  if (!order) return 'skipped';

  try {
    await deliver(env, order);
  } catch (err) {
    const code = errorCode(err);
    if (err instanceof PermanentError || order.attempts >= MAX_ATTEMPTS) {
      await giveUp(env, order, code);
      return 'failed';
    }
    const delay = RETRY_DELAYS_SECONDS[order.attempts - 1] ?? RETRY_DELAYS_SECONDS[RETRY_DELAYS_SECONDS.length - 1];
    await scheduleRetry(env.DB, order.id, code, nowSeconds() + delay);
    console.warn('Fulfillment attempt failed:', order.id, `attempt ${order.attempts}`, code);
    return 'retry';
  }

  if (await markFulfilled(env.DB, order.id, nowSeconds())) {
    await deleteOrderFiles(env, order.id).catch(() => console.warn('File cleanup failed:', order.id));
  }
  console.log('Order fulfilled:', order.id);
  return 'fulfilled';
}

/** For a paid order whose last attempt was cut off before it could record the failure. */
export async function failExhaustedOrder(env: Env, orderId: string): Promise<void> {
  const order = await getOrder(env.DB, orderId);
  if (order?.status === 'paid') await giveUp(env, order, order.last_error ?? 'attempt_cut_off');
}

async function deliver(env: Env, order: OrderRow): Promise<void> {
  const card = parseCard(order);
  const customer = parseCustomer(order);
  const product = PRODUCTS[order.product_id];
  if (!card || !customer || !product) throw new PermanentError('order_data_missing');
  if (!emailAllowed(env, order.mode, customer.email)) throw new PermanentError('test_email_only');

  const admins = checkedList(adminEmails(env), MAX_ADMINS, 'admin_emails_invalid');
  const printShop = checkedList(printShopEmails(env, order.mode), MAX_PRINT_SHOP, 'print_shop_emails_invalid');
  if (order.mode === 'live' && printShop.length === 0) throw new Error('print_shop_not_configured');

  const withReceipt = order.mode !== 'simulate';
  await ensureCardPdf(env, order.id, card);
  if (withReceipt) await ensureReceiptPdf(env, order);

  const cardUrl = await signedFileUrl(env, order.id, 'card', RELAY_LINK_SECONDS);
  const receiptUrl = withReceipt ? await signedFileUrl(env, order.id, 'receipt', RELAY_LINK_SECONDS) : null;
  if (!cardUrl || (withReceipt && !receiptUrl)) throw new Error('file_links_not_configured');
  const catalog = await loadCatalog(env);

  const payload: RelayPayload = {
    v: 1,
    orderId: order.id,
    ts: nowSeconds(),
    mode: order.mode,
    customer: { name: customer.name, email: customer.email },
    admins,
    printShop,
    shipTo: {
      name: customer.name,
      street: customer.street,
      city: customer.city,
      zip: customer.zip,
      country: countryName(customer.country),
      phone: customer.phone,
    },
    summary: {
      packageName: product.name,
      contents: product.contents,
      allergens: card.allergens.map((id) => catalog.allergens.find((a) => a.id === id)?.name ?? id),
      language: catalog.languages.find((l) => l.code === card.lang)?.name ?? card.lang,
      personalName: card.name,
      copies: product.cardCopies,
      totalIls: order.amount_agorot / 100,
      dispatchDays: DISPATCH_DAYS,
    },
    files: receiptUrl ? { card: cardUrl, receipt: receiptUrl } : { card: cardUrl },
  };
  await sendToRelay(env, payload);
}

/** Fetches SUMIT's original receipt once; KV keeps it for retries. */
async function ensureReceiptPdf(env: Env, order: OrderRow): Promise<void> {
  if (await hasOrderFile(env, order.id, 'receipt')) return;
  let documentId = Number(order.sumit_document_id);
  if (!documentId) {
    // SUMIT may attach the document to the payment a little after the payment itself.
    const payment = await getPayment(env, Number(order.sumit_payment_id));
    if (!(payment.DocumentID > 0)) throw new Error('receipt_not_ready');
    documentId = payment.DocumentID;
    await setDocumentId(env.DB, order.id, String(documentId));
  }
  await putOrderFile(env, order.id, 'receipt', await getDocumentPdf(env, documentId));
}

function checkedList(list: string[], max: number, code: string): string[] {
  if (list.length > max || !list.every((email) => EMAIL_PATTERN.test(email))) throw new Error(code);
  return list;
}

async function giveUp(env: Env, order: OrderRow, code: string): Promise<void> {
  if (!(await markFailed(env.DB, order.id, code))) return;
  console.error('Order failed:', order.id, code);
  await sendAdminEmail(env, `Order ${order.id} needs manual handling`, await failureDetails(env, order, code));
}

async function failureDetails(env: Env, order: OrderRow, code: string): Promise<string[]> {
  const card = parseCard(order);
  const customer = parseCustomer(order);
  const lines = [
    `Order ${order.id} is paid, but its emails were not sent (attempt ${order.attempts} of ${MAX_ATTEMPTS}).`,
    `Last error: ${code}`,
    '',
    'Handle it by hand: send the card file and the shipping details below to the print shop, and email the customer.',
  ];
  if (order.sumit_payment_id) {
    lines.push('', `SUMIT payment ${order.sumit_payment_id}; the receipt is in SUMIT under that payment.`);
  }
  if (card) {
    lines.push('', 'Card:', `  Allergens: ${card.allergens.join(', ')}`, `  Language: ${card.lang}`);
    lines.push(`  Name on card: ${card.name || '(none)'}`);
  }
  if (customer) {
    lines.push('', 'Customer and shipping address:', `  ${customer.name}`, `  ${customer.email}`, `  ${customer.phone}`);
    lines.push(`  ${customer.street}`, `  ${[customer.zip, customer.city].filter(Boolean).join(' ')}`);
    lines.push(`  ${countryName(customer.country)}`);
  }
  const cardUrl = (await hasOrderFile(env, order.id, 'card'))
    ? await signedFileUrl(env, order.id, 'card', ALERT_LINK_SECONDS)
    : null;
  if (cardUrl) {
    lines.push('', `Card PDF (link valid for 6 days): ${cardUrl}`);
  } else if (card && env.SITE_URL) {
    lines.push('', `The card PDF was not made. Print this page to PDF: ${cardPrintUrl(env.SITE_URL, card)}`);
  }
  lines.push('', 'These details are deleted automatically 7 days after the order was placed.');
  return lines;
}
