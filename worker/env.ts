/**
 * The Worker's bindings and variables (see wrangler.jsonc). Binding types are
 * written by hand and cover only the methods this Worker calls.
 */
import type { ContactEnv } from './contact';

export interface D1Result {
  meta: { changes: number };
}

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<D1Result>;
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement;
}

export interface KVNamespace {
  get(key: string, type: 'text'): Promise<string | null>;
  get(key: string, type: 'stream'): Promise<ReadableStream | null>;
  put(key: string, value: string | ArrayBuffer, options?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface RateLimit {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface BrowserRun {
  quickAction(action: 'pdf', options: Record<string, unknown>): Promise<Response>;
}

export interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
}

export interface ScheduledController {
  /** Milliseconds since the epoch. */
  scheduledTime: number;
  cron: string;
}

export interface Env extends ContactEnv {
  ASSETS: { fetch(request: Request): Promise<Response> };
  DB: D1Database;
  /** Order PDFs (`files/<orderId>/<kind>.pdf`) and once-a-day alert markers. */
  ORDER_FILES: KVNamespace;
  /** Per-IP limit on order endpoints. */
  ORDER_LIMITER: RateLimit;
  BROWSER: BrowserRun;

  /** `live`, `test` or `simulate`. */
  PAYMENT_MODE?: string;
  /** Public origin, e.g. `https://openallergy.org`. Browser Run and file links use it. */
  SITE_URL?: string;
  /** Orders accepted per Israel day; 0 stops new orders. */
  DAILY_PAYMENT_LINK_CAP?: string;

  /** Secret: signs file links. */
  FILE_LINK_SECRET?: string;
  /** Secret, non-live modes only: comma-separated addresses allowed to receive order emails. */
  TEST_EMAILS?: string;
  /** Secret: the Apps Script web app URL (ends in /exec). */
  MAIL_RELAY_URL?: string;
  /** Secret: shared with the Apps Script as RELAY_SECRET; signs relay requests. */
  MAIL_RELAY_SECRET?: string;
  /** Secret: comma-separated addresses that get every customer email as BCC. */
  ADMIN_EMAILS?: string;
  /** Secret: comma-separated print shop addresses (at most 3). */
  PRINT_SHOP_EMAILS?: string;
  /** Secret: SUMIT CompanyID (test organization on staging, the real one in production). */
  SUMIT_COMPANY_ID?: string;
  /** Secret: SUMIT API key of the same organization. */
  SUMIT_API_KEY?: string;
  /** Local tests only: a stand-in server for https://api.sumit.co.il. */
  SUMIT_API_URL?: string;
}
