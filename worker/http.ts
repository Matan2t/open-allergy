/** Request helpers and validators shared by the /api/* handlers. */

export const MAX_BODY_BYTES = 8 * 1024;
export const MAX_EMAIL = 254;
export const MAX_PHONE = 16;
export const MAX_TURNSTILE_TOKEN = 2048;

export const EMAIL_PATTERN = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
export const PHONE_PATTERN = /^\+[1-9]\d{6,14}$/;
export const CONTROL_CHARS = /[\u0000-\u001F\u007F]/;

interface TurnstileResult {
  success?: boolean;
  hostname?: string;
  'error-codes'?: string[];
}

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

export function methodNotAllowed(allow: string): Response {
  return json({ error: 'Method not allowed.' }, 405, { Allow: allow });
}

export function originAllowed(request: Request): boolean {
  const origin = request.headers.get('Origin');
  if (!origin) return false;
  try {
    return new URL(origin).host === new URL(request.url).host;
  } catch {
    return false;
  }
}

export function isJsonRequest(request: Request): boolean {
  return (request.headers.get('Content-Type') ?? '').toLowerCase().includes('application/json');
}

export async function readLimitedBody(request: Request, maxBytes: number): Promise<string | null> {
  const declared = request.headers.get('Content-Length');
  if (declared !== null) {
    const size = Number(declared);
    if (!Number.isInteger(size) || size < 0 || size > maxBytes) return null;
  }
  if (!request.body) return '';

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

/** Parses a JSON object body of at most `maxBytes`; null for anything else. */
export async function readJsonObject(
  request: Request,
  maxBytes: number,
): Promise<Record<string, unknown> | 'too_large' | null> {
  const raw = await readLimitedBody(request, maxBytes);
  if (raw === null) return 'too_large';
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function honeypotFilled(value: unknown): boolean {
  return typeof value === 'string' ? value.length > 0 : value != null;
}

export function singleLine(value: string, max: number): string | null {
  const trimmed = value.trim();
  if (trimmed.length < 1 || trimmed.length > max) return null;
  if (CONTROL_CHARS.test(trimmed)) return null;
  return trimmed;
}

export function visitorEmail(value: string): string | null {
  const email = singleLine(value, MAX_EMAIL);
  if (!email || !EMAIL_PATTERN.test(email)) return null;
  return email;
}

export function visitorPhone(value: string): string | null {
  const phone = singleLine(value, MAX_PHONE);
  if (!phone || !PHONE_PATTERN.test(phone)) return null;
  return phone;
}

export function turnstileToken(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  if (value.length < 1 || value.length > MAX_TURNSTILE_TOKEN) return null;
  if (CONTROL_CHARS.test(value)) return null;
  return value;
}

export async function turnstileAllows(request: Request, token: string, secret: string): Promise<boolean> {
  const body = new URLSearchParams();
  body.set('secret', secret);
  body.set('response', token);

  let result: TurnstileResult;
  try {
    const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
    result = (await response.json()) as TurnstileResult;
    if (!response.ok) {
      console.warn(`Turnstile siteverify returned HTTP ${response.status}`, result['error-codes'] ?? []);
      return false;
    }
  } catch (err) {
    console.warn('Turnstile siteverify failed', err);
    return false;
  }

  if (result.success !== true || typeof result.hostname !== 'string') {
    console.warn('Turnstile rejected the token', result['error-codes'] ?? []);
    return false;
  }
  const expected = new URL(request.url).hostname.toLowerCase();
  if (result.hostname.toLowerCase() !== expected) {
    console.warn(`Turnstile token is for ${result.hostname}, not ${expected}`);
    return false;
  }
  return true;
}

export function sendErrorCode(err: unknown): string {
  if (typeof err === 'object' && err !== null && 'code' in err) {
    const code = (err as { code: unknown }).code;
    if (typeof code === 'string' && /^[A-Z0-9_]{1,64}$/.test(code)) return code;
  }
  return 'send_failed';
}

export function clientIp(request: Request): string {
  return request.headers.get('CF-Connecting-IP') ?? 'unknown';
}
