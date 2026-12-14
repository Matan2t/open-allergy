import type { CardChoice, CustomerDetails } from '../../src/lib/order';
import type { D1Database } from '../env';
import type { PaymentMode } from './mode';

export type OrderStatus = 'pending' | 'paid' | 'fulfilled' | 'failed' | 'expired';

export interface OrderRow {
  id: string;
  mode: PaymentMode;
  status: OrderStatus;
  product_id: string;
  amount_agorot: number;
  card_json: string | null;
  customer_json: string | null;
  sumit_payment_id: string | null;
  sumit_document_id: string | null;
  verify_count: number;
  attempts: number;
  last_error: string | null;
  created_at: number;
  paid_at: number | null;
}

export const ORDER_ID_PATTERN = /^(ord|sim)_[a-z2-7]{26}$/;
/** Orders paid through SUMIT (test and live modes). */
export const SUMIT_ORDER_ID_PATTERN = /^ord_[a-z2-7]{26}$/;

const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567';

/** `ord_` or `sim_` plus 128 random bits as 26 base32 characters. */
export function newOrderId(mode: PaymentMode): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let out = '';
  let value = 0;
  let bits = 0;
  for (const byte of bytes) {
    value = ((value << 8) | byte) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += BASE32[(value >>> bits) & 31];
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return `${mode === 'simulate' ? 'sim' : 'ord'}_${out}`;
}

export function randomToken(bytes: number): string {
  return [...crypto.getRandomValues(new Uint8Array(bytes))]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function insertPendingOrder(
  db: D1Database,
  order: {
    id: string;
    mode: PaymentMode;
    productId: string;
    amountAgorot: number;
    card: CardChoice;
    customer: CustomerDetails;
    createdAt: number;
  },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO orders (id, mode, status, product_id, amount_agorot, card_json, customer_json, created_at)
       VALUES (?, ?, 'pending', ?, ?, ?, ?, ?)`,
    )
    .bind(
      order.id,
      order.mode,
      order.productId,
      order.amountAgorot,
      JSON.stringify(order.card),
      JSON.stringify(order.customer),
      order.createdAt,
    )
    .run();
}

export function getOrder(db: D1Database, id: string): Promise<OrderRow | null> {
  return db
    .prepare(
      `SELECT id, mode, status, product_id, amount_agorot, card_json, customer_json,
              sumit_payment_id, sumit_document_id, verify_count, attempts, last_error, created_at, paid_at
       FROM orders WHERE id = ?`,
    )
    .bind(id)
    .first<OrderRow>();
}

export async function countOrdersSince(db: D1Database, since: number): Promise<number> {
  const row = await db
    .prepare('SELECT COUNT(*) AS n FROM orders WHERE created_at >= ?')
    .bind(since)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/** Marks a pending simulated order paid. False if it was not pending (already handled). */
export async function markSimulatedPaid(
  db: D1Database,
  id: string,
  paymentId: string,
  paidAt: number,
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE orders SET status = 'paid', sumit_payment_id = ?, paid_at = ?
       WHERE id = ? AND status = 'pending' AND mode = 'simulate'`,
    )
    .bind(paymentId, paidAt, id)
    .run();
  return result.meta.changes === 1;
}

/** The payment link could not be made, so the order can never be paid; its details go at once. */
export async function markLinkFailed(db: D1Database, id: string, error: string): Promise<void> {
  await db
    .prepare(
      `UPDATE orders SET status = 'failed', last_error = ?, card_json = NULL, customer_json = NULL
       WHERE id = ? AND status = 'pending'`,
    )
    .bind(error, id)
    .run();
}

/** Spends one of the order's SUMIT checks. False if none is left or the order is no longer unpaid. */
export async function spendPaymentCheck(db: D1Database, id: string, maxChecks: number): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE orders SET verify_count = verify_count + 1
       WHERE id = ? AND status IN ('pending', 'expired') AND verify_count < ?`,
    )
    .bind(id, maxChecks)
    .run();
  return result.meta.changes === 1;
}

/** Marks an unpaid order paid with a payment SUMIT confirmed. False if it was already handled. */
export async function markPaid(
  db: D1Database,
  id: string,
  paymentId: string,
  documentId: string | null,
  paidAt: number,
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE orders SET status = 'paid', sumit_payment_id = ?, sumit_document_id = ?, paid_at = ?
       WHERE id = ? AND status IN ('pending', 'expired')`,
    )
    .bind(paymentId, documentId, paidAt, id)
    .run();
  return result.meta.changes === 1;
}

/** A real payment for this order with the wrong amount or currency: nothing ships automatically. */
export async function markPaymentMismatch(
  db: D1Database,
  id: string,
  paymentId: string,
  paidAt: number,
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE orders SET status = 'failed', last_error = 'payment_mismatch', sumit_payment_id = ?, paid_at = ?
       WHERE id = ? AND status IN ('pending', 'expired')`,
    )
    .bind(paymentId, paidAt, id)
    .run();
  return result.meta.changes === 1;
}

export async function setDocumentId(db: D1Database, id: string, documentId: string): Promise<void> {
  await db.prepare('UPDATE orders SET sumit_document_id = ? WHERE id = ?').bind(documentId, id).run();
}

/**
 * Takes the fulfillment lease on a paid order and counts the attempt. False if
 * the order is not paid, is out of attempts, or someone else holds the lease
 * (or a retry is scheduled for later).
 */
export async function claimOrder(
  db: D1Database,
  id: string,
  now: number,
  leaseSeconds: number,
  maxAttempts: number,
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE orders SET lock_until = ?, attempts = attempts + 1
       WHERE id = ? AND status = 'paid' AND attempts < ?
         AND (lock_until IS NULL OR lock_until < ?)`,
    )
    .bind(now + leaseSeconds, id, maxAttempts, now)
    .run();
  return result.meta.changes === 1;
}

/** Marks the order fulfilled and deletes its card and customer details. */
export async function markFulfilled(db: D1Database, id: string, now: number): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE orders SET status = 'fulfilled', fulfilled_at = ?, card_json = NULL, customer_json = NULL,
              lock_until = NULL, last_error = NULL
       WHERE id = ? AND status = 'paid'`,
    )
    .bind(now, id)
    .run();
  return result.meta.changes === 1;
}

/** Records a failed attempt; the next one may start at `retryAt`. */
export async function scheduleRetry(db: D1Database, id: string, error: string, retryAt: number): Promise<void> {
  await db
    .prepare(`UPDATE orders SET last_error = ?, lock_until = ? WHERE id = ? AND status = 'paid'`)
    .bind(error, retryAt, id)
    .run();
}

/** Gives up on a paid order. False if it was no longer paid. */
export async function markFailed(db: D1Database, id: string, error: string): Promise<boolean> {
  const result = await db
    .prepare(`UPDATE orders SET status = 'failed', last_error = ?, lock_until = NULL WHERE id = ? AND status = 'paid'`)
    .bind(error, id)
    .run();
  return result.meta.changes === 1;
}

/** Paid orders whose next attempt is due, oldest payment first. */
export async function dueOrderIds(db: D1Database, now: number, maxAttempts: number, limit: number): Promise<string[]> {
  const { results } = await db
    .prepare(
      `SELECT id FROM orders
       WHERE status = 'paid' AND attempts < ? AND (lock_until IS NULL OR lock_until < ?)
       ORDER BY paid_at LIMIT ?`,
    )
    .bind(maxAttempts, now, limit)
    .all<{ id: string }>();
  return results.map((row) => row.id);
}

/** Paid orders that used every attempt without being marked failed (the last one was cut off). */
export async function exhaustedOrderIds(db: D1Database, now: number, maxAttempts: number): Promise<string[]> {
  const { results } = await db
    .prepare(
      `SELECT id FROM orders
       WHERE status = 'paid' AND attempts >= ? AND (lock_until IS NULL OR lock_until < ?)`,
    )
    .bind(maxAttempts, now)
    .all<{ id: string }>();
  return results.map((row) => row.id);
}

/** Pending orders created before `before` will not be paid through their link any more. */
export async function expirePendingOrders(db: D1Database, before: number): Promise<number> {
  const result = await db
    .prepare(`UPDATE orders SET status = 'expired' WHERE status = 'pending' AND created_at < ?`)
    .bind(before)
    .run();
  return result.meta.changes;
}

/**
 * Safety-net deletion of card and customer details: unpaid orders created
 * before `unpaidBefore`, failed orders created before `failedBefore`.
 */
export async function purgePersonalData(db: D1Database, unpaidBefore: number, failedBefore: number): Promise<number> {
  const result = await db
    .prepare(
      `UPDATE orders SET card_json = NULL, customer_json = NULL
       WHERE (card_json IS NOT NULL OR customer_json IS NOT NULL)
         AND ((status IN ('pending', 'expired') AND created_at < ?)
              OR (status = 'failed' AND created_at < ?))`,
    )
    .bind(unpaidBefore, failedBefore)
    .run();
  return result.meta.changes;
}

export function parseCard(order: OrderRow): CardChoice | null {
  if (!order.card_json) return null;
  try {
    return JSON.parse(order.card_json) as CardChoice;
  } catch {
    return null;
  }
}

export function parseCustomer(order: OrderRow): CustomerDetails | null {
  if (!order.customer_json) return null;
  try {
    return JSON.parse(order.customer_json) as CustomerDetails;
  } catch {
    return null;
  }
}
