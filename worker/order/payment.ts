/**
 * Confirming payments with SUMIT.
 *
 * Nothing that reaches us through the customer's browser or an IPN is
 * trusted: a payment ID there only says which payment to look up. An order
 * becomes paid only on SUMIT's own answer, and only once (a conditional
 * update). Each order may spend 2 SUMIT checks; anything still unconfirmed is
 * left to the daily reconciliation, which reads SUMIT's list of payments.
 */
import { formatIls } from '../../src/lib/products';
import type { Env } from '../env';
import { sendAdminEmail } from './alerts';
import {
  getOrder,
  markPaid,
  markPaymentMismatch,
  spendPaymentCheck,
  SUMIT_ORDER_ID_PATTERN,
  type OrderRow,
} from './db';
import { errorCode } from './fulfill';
import { CURRENCY_ILS, getPayment, listPayments, type SumitPayment } from './sumit';
import { nowSeconds } from './time';

const MAX_CHECKS_PER_ORDER = 2;
/** Longer than a day, so a run that is late or skipped is covered by the next. */
const RECONCILE_WINDOW_SECONDS = 28 * 3600;
/** A payment stays in the window for at most two daily runs. */
const DOUBLE_ALERT_TTL_SECONDS = 3 * 86400;

export type PaymentResult = 'paid' | 'already_handled' | 'not_paid' | 'mismatch' | 'no_checks_left' | 'error';

type PaymentCheck = 'ok' | 'not_paid' | 'mismatch';

function checkPayment(order: OrderRow, payment: SumitPayment): PaymentCheck {
  if (payment.ExternalIdentifier !== order.id || !payment.ValidPayment || payment.Status !== '000') {
    return 'not_paid';
  }
  if (Math.round(payment.Amount * 100) !== order.amount_agorot || payment.Currency !== CURRENCY_ILS) {
    return 'mismatch';
  }
  return 'ok';
}

/** For the return page and the IPN: confirms one payment ID for an unpaid order. */
export async function verifyAndMarkPaid(env: Env, orderId: string, paymentId: number): Promise<PaymentResult> {
  if (!(await spendPaymentCheck(env.DB, orderId, MAX_CHECKS_PER_ORDER))) return 'no_checks_left';
  const order = await getOrder(env.DB, orderId);
  if (!order) return 'not_paid';
  let payment: SumitPayment;
  try {
    payment = await getPayment(env, paymentId);
  } catch (err) {
    console.warn('Payment check failed:', orderId, errorCode(err));
    return 'error';
  }
  return applyPayment(env, order, payment);
}

async function applyPayment(env: Env, order: OrderRow, payment: SumitPayment): Promise<PaymentResult> {
  const check = checkPayment(order, payment);
  if (check === 'not_paid') return 'not_paid';
  const now = nowSeconds();

  if (check === 'mismatch') {
    if (!(await markPaymentMismatch(env.DB, order.id, String(payment.ID), now))) return 'already_handled';
    console.error('Payment does not match the order:', order.id);
    await sendAdminEmail(env, `Order ${order.id} was paid with the wrong amount`, [
      `SUMIT payment ${payment.ID} for order ${order.id} is valid, but it does not match the order.`,
      `Paid: ${payment.Amount} (currency code ${payment.Currency}; 0 is ILS)`,
      `Expected: ${formatIls(order.amount_agorot)}`,
      '',
      'Nothing was sent to the print shop. Check the payment in SUMIT and sort it out with the customer;',
      'their contact details are on the payment there.',
    ]);
    return 'mismatch';
  }

  const documentId = payment.DocumentID > 0 ? String(payment.DocumentID) : null;
  if (!(await markPaid(env.DB, order.id, String(payment.ID), documentId, now))) return 'already_handled';
  console.log('Payment confirmed:', order.id);
  return 'paid';
}

/**
 * Daily: finds payments the return page and the IPN missed, and customers
 * who paid one order twice. Newly paid orders are fulfilled by the sweep.
 */
export async function reconcilePayments(env: Env): Promise<void> {
  const now = nowSeconds();
  const payments = await listPayments(env, now - RECONCILE_WINDOW_SECONDS, now);
  let recovered = 0;
  for (const payment of payments) {
    const orderId = payment.ExternalIdentifier;
    if (typeof orderId !== 'string' || !SUMIT_ORDER_ID_PATTERN.test(orderId)) continue;
    const order = await getOrder(env.DB, orderId);
    if (!order || order.sumit_payment_id === String(payment.ID)) continue;

    if (order.status === 'pending' || order.status === 'expired') {
      if ((await applyPayment(env, order, payment)) === 'paid') recovered++;
    } else if (checkPayment(order, payment) !== 'not_paid') {
      await alertDoublePayment(env, order, payment);
    }
  }
  console.log('Reconciliation:', { payments: payments.length, recovered });
}

async function alertDoublePayment(env: Env, order: OrderRow, payment: SumitPayment): Promise<void> {
  const key = `alert/double/${payment.ID}`;
  if (await env.ORDER_FILES.get(key, 'text')) return;
  await env.ORDER_FILES.put(key, '1', { expirationTtl: DOUBLE_ALERT_TTL_SECONDS });
  console.warn('Order paid twice:', order.id);
  await sendAdminEmail(env, `Order ${order.id} was paid twice`, [
    `Order ${order.id} (${order.status}) was paid with SUMIT payment ${order.sumit_payment_id ?? '(none)'},`,
    `and again with payment ${payment.ID} (${payment.Amount}, currency code ${payment.Currency}; 0 is ILS).`,
    '',
    'We ship a second package instead of refunding: forward the order\'s "Print and ship" email to the print shop',
    "as a second package. It is in the Sent folder of the Google account that runs the mail relay.",
  ]);
}
