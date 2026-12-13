import { SITE_HOST } from '../../src/lib/site';
import type { Env } from '../env';

export type PaymentMode = 'live' | 'test' | 'simulate';

const PRODUCTION_HOSTS = new Set([SITE_HOST, `www.${SITE_HOST}`]);

export function paymentMode(env: Env): PaymentMode | null {
  const mode = env.PAYMENT_MODE;
  return mode === 'live' || mode === 'test' || mode === 'simulate' ? mode : null;
}

/**
 * Simulated payments never run against the production site, even if
 * PAYMENT_MODE is set wrong there: neither the request host nor SITE_URL may
 * be the production domain.
 */
export function simulateAllowed(request: Request, env: Env): boolean {
  if (paymentMode(env) !== 'simulate' || !env.SITE_URL) return false;
  let siteHost: string;
  try {
    siteHost = new URL(env.SITE_URL).hostname.toLowerCase();
  } catch {
    return false;
  }
  const requestHost = new URL(request.url).hostname.toLowerCase();
  return !PRODUCTION_HOSTS.has(siteHost) && !PRODUCTION_HOSTS.has(requestHost);
}

/** Lowercased TEST_EMAILS. Outside live mode, only these addresses get order emails. */
export function testEmails(env: Env): Set<string> {
  return new Set(
    (env.TEST_EMAILS ?? '')
      .split(',')
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean),
  );
}

/** Whether an order email may go to this address in this mode. */
export function emailAllowed(env: Env, mode: PaymentMode, email: string): boolean {
  return mode === 'live' || testEmails(env).has(email.toLowerCase());
}

/** DAILY_PAYMENT_LINK_CAP as a number; anything unparsable counts as 0 (orders off). */
export function dailyCap(env: Env): number {
  const cap = Number(env.DAILY_PAYMENT_LINK_CAP);
  return Number.isInteger(cap) && cap > 0 ? cap : 0;
}
