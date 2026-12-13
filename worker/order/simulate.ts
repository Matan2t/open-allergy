/**
 * POST /api/simulate/pay  { orderId: "sim_...", outcome: "success" | "cancel" }
 *
 * Stands in for the payment provider in simulate mode. Refused everywhere
 * else, including any request for the production host.
 */
import type { Env, ExecutionContext } from '../env';
import { clientIp, isJsonRequest, json, originAllowed, readJsonObject } from '../http';
import { getOrder, markSimulatedPaid, parseCard, randomToken } from './db';
import { ensureCardPdf, signedFileUrl } from './files';
import { simulateAllowed } from './mode';
import { nowSeconds } from './time';

const SIMULATED_ID_PATTERN = /^sim_[a-z2-7]{26}$/;
const MAX_BODY_BYTES = 1024;
const CARD_LINK_SECONDS = 3600;

export async function handleSimulatePay(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
): Promise<Response> {
  if (!simulateAllowed(request, env)) return json({ error: 'not_found' }, 404);
  if (!originAllowed(request)) return json({ error: 'forbidden' }, 403);
  if (!isJsonRequest(request)) return json({ error: 'invalid_request' }, 400);
  const body = await readJsonObject(request, MAX_BODY_BYTES);
  if (!body || body === 'too_large') return json({ error: 'invalid_request' }, 400);

  const { success } = await env.ORDER_LIMITER.limit({ key: `simulate:${clientIp(request)}` });
  if (!success) return json({ error: 'rate_limited' }, 429);

  const { orderId, outcome } = body;
  if (
    typeof orderId !== 'string' ||
    !SIMULATED_ID_PATTERN.test(orderId) ||
    (outcome !== 'success' && outcome !== 'cancel')
  ) {
    return json({ error: 'invalid_request' }, 400);
  }

  const order = await getOrder(env.DB, orderId);
  if (!order || order.mode !== 'simulate') return json({ error: 'not_found' }, 404);
  const card = parseCard(order);

  if (outcome === 'cancel') {
    const back = new URLSearchParams({ canceled: '1' });
    if (card) {
      back.set('a', card.allergens.join(','));
      back.set('lang', card.lang);
      if (card.name) back.set('n', card.name);
    }
    return json({ redirectUrl: `/order/?${back}` });
  }

  if (order.status === 'pending') {
    await markSimulatedPaid(env.DB, order.id, `SIM-${randomToken(8)}`, nowSeconds());
  } else if (order.status !== 'paid' && order.status !== 'fulfilled') {
    return json({ error: 'not_pending' }, 409);
  }

  if (card) {
    ctx.waitUntil(
      ensureCardPdf(env, order.id, card).catch((err) => {
        console.error('Card PDF failed:', order.id, err instanceof Error ? err.message : 'unknown');
      }),
    );
  }
  console.log('Simulated payment:', order.id);

  return json({
    redirectUrl: `/order/thanks/?result=paid&o=${order.id}`,
    cardUrl: card ? await signedFileUrl(env, order.id, 'card', CARD_LINK_SECONDS) : null,
  });
}
