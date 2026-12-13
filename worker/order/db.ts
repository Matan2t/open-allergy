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
  created_at: number;
  paid_at: number | null;
}

export const ORDER_ID_PATTERN = /^(ord|sim)_[a-z2-7]{26}$/;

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
              sumit_payment_id, created_at, paid_at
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

export function parseCard(order: OrderRow): CardChoice | null {
  if (!order.card_json) return null;
  try {
    return JSON.parse(order.card_json) as CardChoice;
  } catch {
    return null;
  }
}
