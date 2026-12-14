/**
 * POST /api/order
 *
 * Checks the order form, stores the order as pending and returns where the
 * customer pays. Checks run cheapest first; nothing is stored until all pass.
 */
import { COUNTRY_CODES } from '../../src/lib/countries';
import { CUSTOMER_LIMITS, type CustomerDetails, type OrderError } from '../../src/lib/order';
import { PRODUCTS, totalAgorot } from '../../src/lib/products';
import type { Env, ExecutionContext } from '../env';
import {
  MAX_BODY_BYTES,
  clientIp,
  honeypotFilled,
  isJsonRequest,
  json,
  originAllowed,
  readJsonObject,
  singleLine,
  turnstileAllows,
  turnstileToken,
  visitorEmail,
  visitorPhone,
} from '../http';
import { alertOncePerDay } from './alerts';
import { checkCard, loadCatalog } from './catalog';
import { countOrdersSince, insertPendingOrder, markLinkFailed, newOrderId } from './db';
import { errorCode } from './fulfill';
import { dailyCap, emailAllowed, paymentMode, simulateAllowed } from './mode';
import { beginRedirect, sumitConfigured } from './sumit';
import { israelDayStart, nowSeconds } from './time';

const ZIP_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 -]*$/;

function fail(error: OrderError, status: number): Response {
  return json({ error }, status);
}

function checkCustomer(input: unknown): CustomerDetails | OrderError {
  if (typeof input !== 'object' || input === null) return 'invalid_request';
  const c = input as Record<string, unknown>;
  const text = (value: unknown, max: number) =>
    typeof value === 'string' ? singleLine(value, max) : null;

  const name = text(c.name, CUSTOMER_LIMITS.name);
  if (!name) return 'invalid_name';
  const email = typeof c.email === 'string' ? visitorEmail(c.email) : null;
  if (!email) return 'invalid_email';
  const phone = typeof c.phone === 'string' ? visitorPhone(c.phone) : null;
  if (!phone) return 'invalid_phone';
  const street = text(c.street, CUSTOMER_LIMITS.street);
  if (!street) return 'invalid_street';
  const city = text(c.city, CUSTOMER_LIMITS.city);
  if (!city) return 'invalid_city';

  if (c.zip !== undefined && typeof c.zip !== 'string') return 'invalid_zip';
  const zipInput = ((c.zip as string | undefined) ?? '').trim();
  const zip = zipInput ? text(zipInput, CUSTOMER_LIMITS.zip) : '';
  if (zip === null || (zip && !ZIP_PATTERN.test(zip))) return 'invalid_zip';

  const country = typeof c.country === 'string' ? c.country.toUpperCase() : '';
  if (!COUNTRY_CODES.includes(country)) return 'invalid_country';

  return { name, email, phone, street, city, zip, country };
}

export async function handleCreateOrder(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
): Promise<Response> {
  if (!originAllowed(request)) return fail('forbidden', 403);
  if (!isJsonRequest(request)) return fail('invalid_request', 400);
  const body = await readJsonObject(request, MAX_BODY_BYTES);
  if (body === 'too_large') return fail('too_large', 413);
  if (!body) return fail('invalid_request', 400);

  // Bots that fill the hidden field get a believable answer and no order.
  if (honeypotFilled(body.oa_hp)) return json({ redirectUrl: '/order/thanks/?result=pending' });

  const { success } = await env.ORDER_LIMITER.limit({ key: `order:${clientIp(request)}` });
  if (!success) return fail('rate_limited', 429);

  const mode = paymentMode(env);
  const cap = dailyCap(env);
  if (!mode || cap === 0 || !env.TURNSTILE_SECRET_KEY || !env.SITE_URL) return fail('unavailable', 503);
  if (mode === 'simulate' ? !simulateAllowed(request, env) : !sumitConfigured(env)) return fail('unavailable', 503);

  const product = typeof body.product === 'string' ? PRODUCTS[body.product] : undefined;
  if (!product) return fail('invalid_product', 400);

  let catalog;
  try {
    catalog = await loadCatalog(env);
  } catch (err) {
    console.error('Order catalog unavailable:', err instanceof Error ? err.message : 'unknown');
    return fail('unavailable', 503);
  }
  const card = checkCard(catalog, body.card);
  if (typeof card === 'string') return fail(card, 400);

  const customer = checkCustomer(body.customer);
  if (typeof customer === 'string') return fail(customer, 400);
  if (body.consent !== true) return fail('invalid_consent', 400);
  if (!emailAllowed(env, mode, customer.email)) return fail('test_email_only', 400);

  const token = turnstileToken(body.turnstileToken);
  if (!token || !(await turnstileAllows(request, token, env.TURNSTILE_SECRET_KEY))) {
    return fail('verification_failed', 403);
  }

  const now = nowSeconds();
  const createdToday = await countOrdersSince(env.DB, israelDayStart(now));
  if (createdToday >= cap) {
    ctx.waitUntil(
      alertOncePerDay(env, 'daily-cap', 'Daily order cap reached', [
        `Today's ${cap} orders have been created, so new orders get "temporarily unavailable" until midnight Israel time.`,
        'If these are real customers, raise DAILY_PAYMENT_LINK_CAP. If it looks like abuse, lower it or set it to 0.',
      ]),
    );
    return fail('unavailable', 503);
  }

  const id = newOrderId(mode);
  await insertPendingOrder(env.DB, {
    id,
    mode,
    productId: product.id,
    amountAgorot: totalAgorot(product),
    card,
    customer,
    createdAt: now,
  });
  console.log('Order created:', id);
  if (mode === 'simulate') return json({ redirectUrl: `/order/simulate/?o=${id}` });

  try {
    const redirectUrl = await beginRedirect(env, {
      orderId: id,
      product,
      customer,
      returnUrl: new URL(`/api/sumit/return?o=${id}`, env.SITE_URL).href,
      cancelUrl: new URL(`/api/sumit/cancel?o=${id}`, env.SITE_URL).href,
      ipnUrl: new URL(`/api/sumit/ipn?o=${id}`, env.SITE_URL).href,
    });
    return json({ redirectUrl });
  } catch (err) {
    const code = errorCode(err);
    console.error('Payment link failed:', id, code);
    await markLinkFailed(env.DB, id, code);
    ctx.waitUntil(
      alertOncePerDay(env, 'payment-link', 'SUMIT payment links are failing', [
        `SUMIT refused to create a payment link for order ${id}: ${code}.`,
        'Customers get "temporarily unavailable" while this lasts. Check the API key and its monthly call limit in SUMIT.',
      ]),
    );
    return fail('unavailable', 503);
  }
}
