/**
 * Cron sweep, every 5 minutes (`triggers` in wrangler.jsonc). Without work it
 * only runs a few D1 queries: it retries due fulfillments, expires unpaid
 * orders, and deletes card and customer details that are no longer needed.
 */
import type { Env } from '../env';
import { dueOrderIds, exhaustedOrderIds, expirePendingOrders, purgePersonalData } from './db';
import { errorCode, failExhaustedOrder, fulfillOrder, MAX_ATTEMPTS } from './fulfill';
import { nowSeconds } from './time';

/** The payment link lasts 1 hour. */
const PENDING_EXPIRE_SECONDS = 2 * 3600;
const UNPAID_PURGE_SECONDS = 2 * 86400;
const FAILED_PURGE_SECONDS = 7 * 86400;
/** One attempt can take 2 minutes; the rest wait for the next run. */
const MAX_FULFILL_PER_RUN = 5;

export async function runSweep(env: Env): Promise<void> {
  const now = nowSeconds();
  const expired = await expirePendingOrders(env.DB, now - PENDING_EXPIRE_SECONDS);
  const purged = await purgePersonalData(env.DB, now - UNPAID_PURGE_SECONDS, now - FAILED_PURGE_SECONDS);

  for (const id of await exhaustedOrderIds(env.DB, now, MAX_ATTEMPTS)) {
    await failExhaustedOrder(env, id).catch((err) => console.error('Failing order crashed:', id, errorCode(err)));
  }
  const due = await dueOrderIds(env.DB, now, MAX_ATTEMPTS, MAX_FULFILL_PER_RUN);
  for (const id of due) {
    await fulfillOrder(env, id).catch((err) => console.error('Fulfillment crashed:', id, errorCode(err)));
  }

  if (expired || purged || due.length) console.log('Sweep:', { expired, purged, attempted: due.length });
}
