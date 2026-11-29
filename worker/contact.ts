/**
 * POST /api/contact
 *
 * Sends one plain-text message to the project inbox. The recipient and the
 * From address are fixed here and again on the send_email binding in
 * wrangler.jsonc, so this route cannot be used as an open relay.
 *
 * Required on the Cloudflare Workers project (never in git):
 *   TURNSTILE_SECRET_KEY   Turnstile secret used for siteverify
 * The public site key is a build variable, PUBLIC_TURNSTILE_SITE_KEY.
 * Burst limiting is the zone rule on /api/contact, not this Worker.
 */

const INBOX = 'openallergy@gmail.com';
const FROM_EMAIL = 'noreply@openallergy.org';
const FROM_NAME = 'Open Allergy Cards';
const SUBJECT = 'Contact form — Open Allergy Cards';

const MAX_BODY_BYTES = 8 * 1024;
const MAX_NAME = 80;
const MAX_EMAIL = 254;
const MAX_PHONE = 16;
const MAX_MESSAGE = 4000;
const MAX_TURNSTILE_TOKEN = 2048;

const EMAIL_PATTERN = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const PHONE_PATTERN = /^\+[1-9]\d{6,14}$/;
const CONTROL_CHARS = /[\u0000-\u001F\u007F]/;
const MESSAGE_CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

interface ContactRequest {
  name?: unknown;
  email?: unknown;
  phone?: unknown;
  message?: unknown;
  /** Honeypot. Real submissions leave this empty. */
  oa_hp?: unknown;
  turnstileToken?: unknown;
}

interface TurnstileResult {
  success?: boolean;
  hostname?: string;
}

export interface ContactEnv {
  TURNSTILE_SECRET_KEY?: string;
  EMAIL?: {
    send(message: {
      to: string;
      from: { email: string; name: string };
      replyTo: string;
      subject: string;
      text: string;
    }): Promise<{ messageId: string }>;
  };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function originAllowed(request: Request): boolean {
  const origin = request.headers.get('Origin');
  if (!origin) return false;
  try {
    return new URL(origin).host === new URL(request.url).host;
  } catch {
    return false;
  }
}

async function readLimitedBody(request: Request, maxBytes: number): Promise<string | null> {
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

function singleLine(value: string, max: number): string | null {
  const trimmed = value.trim();
  if (trimmed.length < 1 || trimmed.length > max) return null;
  if (CONTROL_CHARS.test(trimmed)) return null;
  return trimmed;
}

function messageText(value: string): string | null {
  const normalized = value.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (normalized.length < 1 || normalized.length > MAX_MESSAGE) return null;
  if (MESSAGE_CONTROL_CHARS.test(normalized)) return null;
  return normalized;
}

function visitorEmail(value: string): string | null {
  const email = singleLine(value, MAX_EMAIL);
  if (!email || !EMAIL_PATTERN.test(email)) return null;
  return email;
}

function visitorPhone(value: string): string | null {
  const phone = singleLine(value, MAX_PHONE);
  if (!phone || !PHONE_PATTERN.test(phone)) return null;
  return phone;
}

async function turnstileAllows(request: Request, token: string, secret: string): Promise<boolean> {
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
    if (!response.ok) return false;
    result = (await response.json()) as TurnstileResult;
  } catch {
    return false;
  }

  if (result.success !== true || typeof result.hostname !== 'string') return false;
  return result.hostname.toLowerCase() === new URL(request.url).hostname.toLowerCase();
}

function sendErrorCode(err: unknown): string {
  if (typeof err === 'object' && err !== null && 'code' in err) {
    const code = (err as { code: unknown }).code;
    if (typeof code === 'string' && /^[A-Z0-9_]{1,64}$/.test(code)) return code;
  }
  return 'send_failed';
}

export async function handleContact(request: Request, env: ContactEnv): Promise<Response> {
  if (!env.TURNSTILE_SECRET_KEY || !env.EMAIL) {
    return json({ error: 'contact_not_configured' }, 503);
  }

  if (!originAllowed(request)) {
    return json({ error: 'Request was rejected.' }, 403);
  }

  const contentType = request.headers.get('Content-Type') ?? '';
  if (!contentType.toLowerCase().includes('application/json')) {
    return json({ error: 'Check the form and try again.' }, 400);
  }

  const raw = await readLimitedBody(request, MAX_BODY_BYTES);
  if (raw === null) return json({ error: 'Message is too large.' }, 413);

  let payload: ContactRequest;
  try {
    payload = JSON.parse(raw) as ContactRequest;
  } catch {
    return json({ error: 'Check the form and try again.' }, 400);
  }
  if (typeof payload !== 'object' || payload === null) {
    return json({ error: 'Check the form and try again.' }, 400);
  }

  const honeypotFilled =
    typeof payload.oa_hp === 'string' ? payload.oa_hp.length > 0 : payload.oa_hp != null;
  if (honeypotFilled) return json({ ok: true });

  if (
    typeof payload.name !== 'string' ||
    typeof payload.email !== 'string' ||
    typeof payload.phone !== 'string' ||
    typeof payload.message !== 'string'
  ) {
    return json({ error: 'Check the form and try again.' }, 400);
  }

  const name = singleLine(payload.name, MAX_NAME);
  const email = visitorEmail(payload.email);
  const phone = visitorPhone(payload.phone);
  const message = messageText(payload.message);
  const token = typeof payload.turnstileToken === 'string' ? payload.turnstileToken : '';
  if (!name || !email || !phone || !message || token.length < 1 || token.length > MAX_TURNSTILE_TOKEN) {
    return json({ error: 'Check the form and try again.' }, 400);
  }
  if (CONTROL_CHARS.test(token)) {
    return json({ error: 'Check the form and try again.' }, 400);
  }

  const allowed = await turnstileAllows(request, token, env.TURNSTILE_SECRET_KEY);
  if (!allowed) {
    console.error('Contact turnstile rejected');
    return json({ error: 'Verification failed. Please try again.' }, 403);
  }

  const text = [
    'This message was submitted through the Open Allergy Cards contact form.',
    '',
    `Name: ${name}`,
    `Email: ${email}`,
    `Phone: ${phone}`,
    '',
    message,
  ].join('\n');

  try {
    await env.EMAIL.send({
      to: INBOX,
      from: { email: FROM_EMAIL, name: FROM_NAME },
      replyTo: email,
      subject: SUBJECT,
      text,
    });
  } catch (err) {
    console.error('Contact email failed:', sendErrorCode(err));
    return json({ error: 'Could not send your message. Please try again later.' }, 502);
  }

  return json({ ok: true });
}
