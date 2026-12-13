import { FROM_EMAIL, FROM_NAME, INBOX } from '../contact';
import { sendErrorCode } from '../http';
import type { Env } from '../env';
import { israelDate, nowSeconds } from './time';

const MARKER_TTL_SECONDS = 2 * 86400;

/** Plain-text email to the admin inbox. Never throws; failures are logged. */
export async function sendAdminEmail(env: Env, subject: string, lines: string[]): Promise<void> {
  if (!env.EMAIL) {
    console.error('Admin alert not sent: no EMAIL binding');
    return;
  }
  const text = [...lines, '', `Site: ${env.SITE_URL ?? '(SITE_URL not set)'}`, `Mode: ${env.PAYMENT_MODE ?? '(not set)'}`];
  try {
    await env.EMAIL.send({
      to: INBOX,
      from: { email: FROM_EMAIL, name: FROM_NAME },
      replyTo: INBOX,
      subject: `[Open Allergy alert] ${subject}`,
      text: text.join('\n'),
    });
  } catch (err) {
    console.error('Admin alert failed:', sendErrorCode(err));
  }
}

/** Sends an alert of the given type at most once per Israel day. */
export async function alertOncePerDay(
  env: Env,
  type: string,
  subject: string,
  lines: string[],
): Promise<void> {
  const key = `alert/${type}/${israelDate(nowSeconds())}`;
  try {
    if (await env.ORDER_FILES.get(key, 'text')) return;
    await env.ORDER_FILES.put(key, '1', { expirationTtl: MARKER_TTL_SECONDS });
  } catch {
    console.error('Alert marker failed:', type);
    return;
  }
  await sendAdminEmail(env, subject, lines);
}
