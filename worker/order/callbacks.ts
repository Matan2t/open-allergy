/**
 * Where SUMIT sends the customer and its notifications:
 *   GET  /api/sumit/return?o=<orderId>&OG-PaymentID=...  after paying (the main signal)
 *   GET  /api/sumit/cancel?o=<orderId>                   after canceling
 *   POST /api/sumit/ipn?o=<orderId>                      server to server (the backup signal)
 * Whichever of the return and the IPN arrives first marks the order paid; the
 * other finds it paid and makes no SUMIT call.
 */
import type { Env, ExecutionContext } from '../env';
import { clientIp, json, readLimitedBody } from '../http';
import { getOrder, parseCard, SUMIT_ORDER_ID_PATTERN } from './db';
import { errorCode, fulfillOrder } from './fulfill';
import { verifyAndMarkPaid } from './payment';

const PAYMENT_ID_PATTERN = /^\d{1,18}$/;
const MAX_IPN_BYTES = 8 * 1024;

function redirect(location: string): Response {
  return new Response(null, { status: 303, headers: { Location: location, 'Cache-Control': 'no-store' } });
}

function thanks(result: 'paid' | 'pending', orderId: string): Response {
  return redirect(`/order/thanks/?result=${result}&o=${orderId}`);
}

function startFulfillment(env: Env, ctx: ExecutionContext, orderId: string): void {
  // The cron sweep retries whatever this attempt does not finish.
  ctx.waitUntil(fulfillOrder(env, orderId).catch((err) => console.error('Fulfillment crashed:', orderId, errorCode(err))));
}

export async function handleSumitReturn(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  const orderId = url.searchParams.get('o') ?? '';
  if (!SUMIT_ORDER_ID_PATTERN.test(orderId)) return json({ error: 'not_found' }, 404);
  const order = await getOrder(env.DB, orderId);
  if (!order) return json({ error: 'not_found' }, 404);

  if (order.status === 'paid' || order.status === 'fulfilled') return thanks('paid', orderId);
  const paymentId = url.searchParams.get('OG-PaymentID') ?? '';
  if ((order.status !== 'pending' && order.status !== 'expired') || !PAYMENT_ID_PATTERN.test(paymentId)) {
    return thanks('pending', orderId);
  }

  const { success } = await env.ORDER_LIMITER.limit({ key: `return:${clientIp(request)}` });
  if (!success) return thanks('pending', orderId);

  const result = await verifyAndMarkPaid(env, orderId, Number(paymentId));
  if (result === 'paid') {
    startFulfillment(env, ctx, orderId);
    return thanks('paid', orderId);
  }
  return thanks(result === 'already_handled' ? 'paid' : 'pending', orderId);
}

/** Back to the order form with the card design restored, without putting it in the URL SUMIT sees. */
export async function handleSumitCancel(request: Request, env: Env): Promise<Response> {
  const orderId = new URL(request.url).searchParams.get('o') ?? '';
  const back = new URLSearchParams({ canceled: '1' });
  const order = SUMIT_ORDER_ID_PATTERN.test(orderId) ? await getOrder(env.DB, orderId) : null;
  const card = order ? parseCard(order) : null;
  if (card) {
    back.set('a', card.allergens.join(','));
    back.set('lang', card.lang);
    if (card.name) back.set('n', card.name);
  }
  return redirect(`/order/?${back}`);
}

/**
 * The payment ID from SUMIT's IPN: a `paymentid` field (any case) in the form
 * or JSON body, or else an `OG-PaymentID` query parameter like the return URL gets.
 */
function ipnPaymentId(url: URL, body: string, contentType: string): { paymentId: string | null; fields: string[] } {
  let entries: [string, unknown][] = [];
  if (contentType.includes('application/json')) {
    try {
      const parsed: unknown = JSON.parse(body);
      if (parsed && typeof parsed === 'object') entries = Object.entries(parsed);
    } catch {
      // Not JSON after all; no fields.
    }
  } else {
    entries = [...new URLSearchParams(body)];
  }
  entries.push(...[...url.searchParams].filter(([key]) => key !== 'o'));
  const match = entries.find(
    ([key, value]) => ['paymentid', 'og-paymentid'].includes(key.toLowerCase()) && PAYMENT_ID_PATTERN.test(String(value)),
  );
  return { paymentId: match ? String(match[1]) : null, fields: entries.map(([key]) => key) };
}

export async function handleSumitIpn(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  const orderId = url.searchParams.get('o') ?? '';
  if (!SUMIT_ORDER_ID_PATTERN.test(orderId)) return json({ error: 'not_found' }, 404);
  const body = await readLimitedBody(request, MAX_IPN_BYTES);
  if (body === null) return json({ error: 'too_large' }, 413);

  try {
    const order = await getOrder(env.DB, orderId);
    if (!order) return json({ error: 'not_found' }, 404);
    if (order.status !== 'pending' && order.status !== 'expired') return json({ ok: true });

    const { paymentId, fields } = ipnPaymentId(url, body, (request.headers.get('Content-Type') ?? '').toLowerCase());
    // Field names only: the body can hold customer details.
    console.log('SUMIT IPN:', orderId, fields.join(','));
    if (!paymentId) return json({ ok: true });

    const result = await verifyAndMarkPaid(env, orderId, Number(paymentId));
    if (result === 'paid') startFulfillment(env, ctx, orderId);
    // SUMIT retries on errors; once the checks are spent, the daily reconciliation takes over.
    if (result === 'error') return json({ error: 'unavailable' }, 500);
    return json({ ok: true });
  } catch (err) {
    console.error('IPN failed:', orderId, errorCode(err));
    return json({ error: 'unavailable' }, 500);
  }
}
