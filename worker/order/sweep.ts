/**
 * Cron sweep, every 5 minutes (`triggers` in wrangler.jsonc). Without work it
 * only runs a few D1 queries: it retries due fulfillments, expires unpaid
 * orders, and deletes card and customer details that are no longer needed.
 * Once a day it also reconciles payments with SUMIT, which also keeps the API
 * key in use (SUMIT deletes keys unused for 120 days).
 */
import type { Env } from '../env';
import { alertOncePerDay } from './alerts';
import { dueOrderIds, exhaustedOrderIds, expirePendingOrders, purgePersonalData } from './db';
import { errorCode, failExhaustedOrder, fulfillOrder, MAX_ATTEMPTS } from './fulfill';
import { paymentMode } from './mode';
import { reconcilePayments } from './payment';
import { sumitConfigured } from './sumit';
import { israelDate, israelHour, nowSeconds } from './time';

/** The payment link lasts 1 hour. */
const PENDING_EXPIRE_SECONDS = 2 * 3600;
const UNPAID_PURGE_SECONDS = 2 * 86400;
const FAILED_PURGE_SECONDS = 7 * 86400;
/** One attempt can take 2 minutes; the rest wait for the next run. */
const MAX_FULFILL_PER_RUN = 5;
const RECONCILE_HOUR = 3;

export async function runSweep(env: Env): Promise<void> {
  const now = nowSeconds();
  const expired = await expirePendingOrders(env.DB, now - PENDING_EXPIRE_SECONDS);
  const purged = await purgePersonalData(env.DB, now - UNPAID_PURGE_SECONDS, now - FAILED_PURGE_SECONDS);
  await reconcileOncePerDay(env, now);

  for (const id of await exhaustedOrderIds(env.DB, now, MAX_ATTEMPTS)) {
    await failExhaustedOrder(env, id).catch((err) => console.error('Failing order crashed:', id, errorCode(err)));
  }
  const due = await dueOrderIds(env.DB, now, MAX_ATTEMPTS, MAX_FULFILL_PER_RUN);
  for (const id of due) {
    await fulfillOrder(env, id).catch((err) => console.error('Fulfillment crashed:', id, errorCode(err)));
  }

  if (expired || purged || due.length) console.log('Sweep:', { expired, purged, attempted: due.length });
}

/** On the first run after 03:00 Israel time. */
async function reconcileOncePerDay(env: Env, now: number): Promise<void> {
  const mode = paymentMode(env);
  if ((mode !== 'test' && mode !== 'live') || !sumitConfigured(env) || israelHour(now) < RECONCILE_HOUR) return;
  const key = `reconcile/${israelDate(now)}`;
  if (await env.ORDER_FILES.get(key, 'text')) return;
  // Marked first, so a failing call is not repeated every 5 minutes.
  await env.ORDER_FILES.put(key, '1', { expirationTtl: 2 * 86400 });
  try {
    await reconcilePayments(env);
  } catch (err) {
    const code = errorCode(err);
    console.error('Reconciliation failed:', code);
    await alertOncePerDay(env, 'reconcile', 'Daily payment check with SUMIT failed', [
      `The daily check for payments that missed the website failed: ${code}.`,
      'It runs again tomorrow but looks back only 28 hours: if a customer reports a missing order from today,',
      'look up their payment in SUMIT. Check the API key and its monthly call limit in SUMIT.',
    ]);
  }
}
