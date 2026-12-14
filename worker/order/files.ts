/**
 * Order PDFs in KV, served only through signed, expiring links:
 *   GET /api/files/<orderId>/<card|receipt>.pdf?exp=<unix>&sig=<hex>
 * sig = HMAC-SHA256(FILE_LINK_SECRET, "file|<orderId>|<kind>|<exp>").
 */
import type { CardChoice } from '../../src/lib/order';
import type { Env } from '../env';
import { json } from '../http';
import { nowSeconds } from './time';

export type FileKind = 'card' | 'receipt';

export const FILE_PATH_PATTERN = /^\/api\/files\/((?:ord|sim)_[a-z2-7]{26})\/(card|receipt)\.pdf$/;

/** Files outlive every link to them: the longest link (admin alerts) lasts 6 days. */
const FILE_TTL_SECONDS = 7 * 86400;
const MAX_LINK_SECONDS = 8 * 86400;
const MAX_PDF_BYTES = 5 * 1024 * 1024;
const RENDER_TIMEOUT_MS = 30_000;

const encoder = new TextEncoder();

function fileKey(orderId: string, kind: FileKind): string {
  return `files/${orderId}/${kind}.pdf`;
}

function signedMessage(orderId: string, kind: FileKind, exp: number): Uint8Array<ArrayBuffer> {
  return encoder.encode(`file|${orderId}|${kind}|${exp}`);
}

function hmacKey(secret: string, usage: 'sign' | 'verify'): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    usage,
  ]);
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[0-9a-f]{64}$/.test(hex)) return null;
  const bytes = new Uint8Array(new ArrayBuffer(32));
  for (let i = 0; i < 32; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

/** Absolute link to an order file, valid for `ttlSeconds`; null without FILE_LINK_SECRET or SITE_URL. */
export async function signedFileUrl(
  env: Env,
  orderId: string,
  kind: FileKind,
  ttlSeconds: number,
): Promise<string | null> {
  if (!env.FILE_LINK_SECRET || !env.SITE_URL) return null;
  const exp = nowSeconds() + ttlSeconds;
  const key = await hmacKey(env.FILE_LINK_SECRET, 'sign');
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, signedMessage(orderId, kind, exp)));
  const sig = [...mac].map((b) => b.toString(16).padStart(2, '0')).join('');
  const url = new URL(`/api/files/${orderId}/${kind}.pdf`, env.SITE_URL);
  url.searchParams.set('exp', String(exp));
  url.searchParams.set('sig', sig);
  return url.href;
}

export async function handleFile(
  request: Request,
  env: Env,
  orderId: string,
  kind: FileKind,
): Promise<Response> {
  const url = new URL(request.url);
  const exp = Number(url.searchParams.get('exp'));
  const sig = hexToBytes(url.searchParams.get('sig') ?? '');
  const now = nowSeconds();
  if (!env.FILE_LINK_SECRET || !sig || !Number.isInteger(exp) || exp < now || exp > now + MAX_LINK_SECONDS) {
    return json({ error: 'forbidden' }, 403);
  }
  const key = await hmacKey(env.FILE_LINK_SECRET, 'verify');
  if (!(await crypto.subtle.verify('HMAC', key, sig, signedMessage(orderId, kind, exp)))) {
    return json({ error: 'forbidden' }, 403);
  }

  const file = await env.ORDER_FILES.get(fileKey(orderId, kind), 'stream');
  if (!file) return json({ error: 'not_found' }, 404, { 'Cache-Control': 'no-store' });
  return new Response(file, {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="open-allergy-${kind}-${orderId}.pdf"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

/** The page behind the builder's "Print card" button, for this card. */
export function cardPrintUrl(siteUrl: string, card: CardChoice): string {
  const query = new URLSearchParams({ a: card.allergens.join(','), l: card.lang });
  if (card.name) query.set('n', card.name);
  return new URL(`/print/card/?${query}`, siteUrl).href;
}

/** The builder's "Print card" output for this card, rendered by Browser Run. */
async function renderCardPdf(env: Env, card: CardChoice): Promise<ArrayBuffer> {
  if (!env.SITE_URL) throw new Error('site_url_missing');
  const response = await env.BROWSER.quickAction('pdf', {
    url: cardPrintUrl(env.SITE_URL, card),
    gotoOptions: { waitUntil: 'load', timeout: RENDER_TIMEOUT_MS },
    waitForSelector: { selector: 'body[data-print-ready]', timeout: RENDER_TIMEOUT_MS },
    pdfOptions: { format: 'a4', printBackground: true },
  });
  if (!response.ok) throw new Error(`card_pdf_http_${response.status}`);
  const pdf = await response.arrayBuffer();
  const head = new TextDecoder().decode(new Uint8Array(pdf, 0, Math.min(4, pdf.byteLength)));
  if (head !== '%PDF' || pdf.byteLength > MAX_PDF_BYTES) throw new Error('card_pdf_invalid');
  return pdf;
}

export async function hasOrderFile(env: Env, orderId: string, kind: FileKind): Promise<boolean> {
  const existing = await env.ORDER_FILES.get(fileKey(orderId, kind), 'stream');
  if (!existing) return false;
  await existing.cancel();
  return true;
}

export async function putOrderFile(env: Env, orderId: string, kind: FileKind, pdf: ArrayBuffer): Promise<void> {
  await env.ORDER_FILES.put(fileKey(orderId, kind), pdf, { expirationTtl: FILE_TTL_SECONDS });
}

/** Renders and stores the card PDF unless KV already has it. */
export async function ensureCardPdf(env: Env, orderId: string, card: CardChoice): Promise<void> {
  if (await hasOrderFile(env, orderId, 'card')) return;
  await putOrderFile(env, orderId, 'card', await renderCardPdf(env, card));
}

export async function deleteOrderFiles(env: Env, orderId: string): Promise<void> {
  await Promise.all([
    env.ORDER_FILES.delete(fileKey(orderId, 'card')),
    env.ORDER_FILES.delete(fileKey(orderId, 'receipt')),
  ]);
}
