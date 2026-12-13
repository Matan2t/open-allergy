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
import {
  CONTROL_CHARS,
  MAX_BODY_BYTES,
  MAX_TURNSTILE_TOKEN,
  json,
  originAllowed,
  readLimitedBody,
  sendErrorCode,
  singleLine,
  turnstileAllows,
  visitorEmail,
  visitorPhone,
} from './http';

export const INBOX = 'openallergy@gmail.com';
export const FROM_EMAIL = 'noreply@openallergy.org';
export const FROM_NAME = 'Open Allergy Cards';
const SUBJECT = 'Contact form — Open Allergy Cards';

const MAX_NAME = 80;
const MAX_MESSAGE = 4000;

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

function messageText(value: string): string | null {
  const normalized = value.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (normalized.length < 1 || normalized.length > MAX_MESSAGE) return null;
  if (MESSAGE_CONTROL_CHARS.test(normalized)) return null;
  return normalized;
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
