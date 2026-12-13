/**
 * Client for the Google Apps Script mail relay (automation/apps-script/Code.gs).
 *
 * The body is { payload: "<JSON string>", sig: "<hex HMAC-SHA256(MAIL_RELAY_SECRET, payload)>" }.
 * The signature covers the exact string, so neither side re-serializes JSON,
 * and it travels in the body because doPost cannot read request headers.
 */
import type { Env } from '../env';
import type { PaymentMode } from './mode';

export interface RelayPayload {
  v: 1;
  orderId: string;
  /** Unix seconds; the relay rejects requests more than 10 minutes off. */
  ts: number;
  mode: PaymentMode;
  customer: { name: string; email: string };
  admins: string[];
  printShop: string[];
  shipTo: { name: string; street: string; city: string; zip: string; country: string; phone: string };
  summary: {
    packageName: string;
    contents: string[];
    allergens: string[];
    language: string;
    personalName: string;
    copies: number;
    totalIls: number;
    dispatchDays: number;
  };
  /** Signed links to our own /api/files/ endpoint; the relay downloads them. */
  files: { card: string; receipt?: string };
}

const RELAY_TIMEOUT_MS = 90_000;
const ERROR_CODE = /^[a-z0-9_]{1,40}$/;

const encoder = new TextEncoder();

async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ]);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(message)));
  return [...mac].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Resolves once the relay reports both emails sent (now or earlier); throws a short error code otherwise. */
export async function sendToRelay(env: Env, payload: RelayPayload): Promise<void> {
  if (!env.MAIL_RELAY_URL || !env.MAIL_RELAY_SECRET) throw new Error('relay_not_configured');
  // Pure ASCII, so the signed bytes do not depend on how Apps Script decodes the body.
  const body = JSON.stringify(payload).replace(
    /[\u007f-\uffff]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
  const sig = await hmacHex(env.MAIL_RELAY_SECRET, body);

  let response: Response;
  try {
    // The /exec URL answers with a redirect to script.googleusercontent.com, where the result is.
    response = await fetch(env.MAIL_RELAY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ payload: body, sig }),
      redirect: 'follow',
      signal: AbortSignal.timeout(RELAY_TIMEOUT_MS),
    });
  } catch (err) {
    throw new Error(err instanceof Error && err.name === 'TimeoutError' ? 'relay_timeout' : 'relay_unreachable');
  }
  if (!response.ok) throw new Error(`relay_http_${response.status}`);

  // An expired Google authorization comes back as an HTML page, not JSON.
  const result = (await response.json().catch(() => null)) as { ok?: unknown; error?: unknown } | null;
  if (result?.ok === true) return;
  const code = typeof result?.error === 'string' && ERROR_CODE.test(result.error) ? result.error : 'bad_response';
  throw new Error(`relay_${code}`);
}
