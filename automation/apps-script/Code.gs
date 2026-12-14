/**
 * Open Allergy Cards: order email relay (Google Apps Script web app).
 *
 * The site's Worker (worker/order/relay.ts) POSTs each paid order here, and
 * this script sends two emails from the Google account that deploys it:
 *   - the customer email: to the customer, BCC the admins, with the card PDF
 *     and the receipt attached;
 *   - the print email: to the print shop, with only the card PDF.
 * It then answers { ok: true }, or { ok: false, error: "<code>" } and the
 * Worker retries later. Each email is sent at most once per order: a retry
 * after a lost answer, or after only the print email failed, sends only what
 * is still missing.
 *
 * Request body: { payload: "<JSON string>", sig: "<hex HMAC-SHA256(RELAY_SECRET, payload)>" }.
 * doPost cannot read headers, so the signature travels in the body.
 *
 * Setup (once), signed in as the account that should send the emails:
 *   1. script.google.com > New project. Replace Code.gs with this file.
 *      Project Settings > tick "Show appsscript.json manifest file in editor",
 *      then replace appsscript.json with ./appsscript.json.
 *   2. Project Settings > Script properties > add RELAY_SECRET, the same value
 *      as the Worker secret MAIL_RELAY_SECRET (openssl rand -hex 32).
 *   3. Select checkSetup in the toolbar, click Run and allow the two
 *      permissions: send email as you, and connect to an external service.
 *   4. Deploy > New deployment > Web app: execute as Me, access Anyone.
 *      Save the web app URL (ends in /exec) as the Worker secret MAIL_RELAY_URL.
 *   After changing the code: Deploy > Manage deployments > edit (pencil) >
 *   Version: New version > Deploy. The URL stays the same.
 */

/** Order files are downloaded only from these places. */
const ALLOWED_FILE_PREFIXES = [
  'https://openallergy.org/api/files/',
  'https://staging.openallergy.org/api/files/',
];
const REPLY_TO = 'openallergy@gmail.com';
const SENDER_NAME = 'Open Allergy Cards';
const CONTACT_URL = 'https://openallergy.org/contact/';

const MAX_CLOCK_SKEW_SECONDS = 600;
/** The CacheService maximum; longer than the Worker's retry window (about 2 hours). */
const DEDUPE_SECONDS = 6 * 3600;
const MAX_PDF_BYTES = 5 * 1024 * 1024;
const MAX_CUSTOMER_RECIPIENTS = 5;
const MAX_PRINT_RECIPIENTS = 3;
const MAX_TEXT = 300;
const LOCK_WAIT_MS = 30000;

const MODES = ['live', 'test', 'simulate'];
const ORDER_ID = /^(ord|sim)_[a-z2-7]{26}$/;
const EMAIL = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;

class RelayError extends Error {}

function doPost(e) {
  let result;
  try {
    result = handleRequest(e);
  } catch (err) {
    // Other errors can quote addresses, so only our own codes leave the script.
    const code = err instanceof RelayError ? err.message : 'internal_error';
    console.warn('Relay request failed: ' + code);
    result = { ok: false, error: code };
  }
  return ContentService.createTextOutput(JSON.stringify(result)).setMimeType(ContentService.MimeType.JSON);
}

/** Run once from the editor: grants the permissions and checks the configuration. */
function checkSetup() {
  const secret = PropertiesService.getScriptProperties().getProperty('RELAY_SECRET');
  if (!secret || secret.length < 32) throw new Error('Set the script property RELAY_SECRET (at least 32 characters).');
  console.log('RELAY_SECRET is set. Emails left today: ' + MailApp.getRemainingDailyQuota());
  console.log('Setup looks good. Now deploy the web app.');
}

function handleRequest(e) {
  const secret = PropertiesService.getScriptProperties().getProperty('RELAY_SECRET');
  if (!secret) throw new RelayError('relay_not_configured');

  const body = parseJson(e && e.postData ? e.postData.contents : null);
  if (!body || typeof body.payload !== 'string' || typeof body.sig !== 'string') {
    throw new RelayError('bad_request');
  }
  if (!signatureValid(secret, body.payload, body.sig)) throw new RelayError('bad_signature');

  const order = parseJson(body.payload);
  if (!order || order.v !== 1) throw new RelayError('bad_version');
  if (typeof order.ts !== 'number' || Math.abs(Date.now() / 1000 - order.ts) > MAX_CLOCK_SKEW_SECONDS) {
    throw new RelayError('stale_request');
  }
  checkOrder(order);

  // One request at a time, so two deliveries of the same order cannot both send.
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS)) throw new RelayError('busy');
  try {
    return sendOrderEmails(order);
  } finally {
    lock.releaseLock();
  }
}

function sendOrderEmails(order) {
  const cache = CacheService.getScriptCache();
  const customerKey = 'sent:customer:' + order.orderId;
  const printKey = 'sent:print:' + order.orderId;
  const customerDone = cache.get(customerKey) !== null;
  const printDone = order.printShop.length === 0 || cache.get(printKey) !== null;
  if (customerDone && printDone) return { ok: true, duplicate: true };

  const needed = (customerDone ? 0 : 1 + order.admins.length) + (printDone ? 0 : order.printShop.length);
  if (MailApp.getRemainingDailyQuota() < needed) throw new RelayError('mail_quota_exhausted');

  const card = fetchPdf(order.files.card, 'allergy-card-' + order.orderId + '.pdf');
  const receipt =
    customerDone || order.mode === 'simulate'
      ? null
      : fetchPdf(order.files.receipt, 'receipt-' + order.orderId + '.pdf');

  if (!customerDone) {
    const message = customerEmail(order);
    const email = {
      to: order.customer.email,
      replyTo: REPLY_TO,
      name: SENDER_NAME,
      subject: subjectPrefix(order.mode) + 'Your Open Allergy Cards order ' + order.orderId,
      body: message.text,
      htmlBody: message.html,
      attachments: receipt ? [card, receipt] : [card],
    };
    if (order.admins.length) email.bcc = order.admins.join(',');
    try {
      MailApp.sendEmail(email);
    } catch (err) {
      throw new RelayError('customer_send_failed');
    }
    cache.put(customerKey, '1', DEDUPE_SECONDS);
  }

  if (!printDone) {
    const message = printEmail(order);
    try {
      MailApp.sendEmail({
        to: order.printShop.join(','),
        replyTo: REPLY_TO,
        name: SENDER_NAME,
        subject: subjectPrefix(order.mode) + 'Print and ship order ' + order.orderId,
        body: message.text,
        htmlBody: message.html,
        attachments: [card],
      });
    } catch (err) {
      throw new RelayError('print_send_failed');
    }
    cache.put(printKey, '1', DEDUPE_SECONDS);
  }

  console.log('Order emails sent: ' + order.orderId);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Email templates. Fixed English text; every value from the payload is
// escaped when the HTML is built.

function customerEmail(order) {
  const s = order.summary;
  const paragraphs = [];
  if (order.mode === 'simulate') {
    paragraphs.push({ strong: true, lines: ['This is a simulated order: nothing was paid and nothing will be shipped.'] });
  } else if (order.mode === 'test') {
    paragraphs.push({ strong: true, lines: ['This is a test order: it was paid with a test card and will not be shipped.'] });
  }
  paragraphs.push(
    { lines: ['Hello ' + order.customer.name + ','] },
    {
      lines: [
        'Thank you for your order. We have received your payment, and your card is on its way to the print shop.',
      ],
    },
    { lines: ['Order reference: ' + order.orderId] },
    { lines: [s.packageName].concat(s.contents.map((item) => '- ' + item)) },
    { lines: cardLines(s) },
    { lines: ['Total paid: ' + s.totalIls + ' ILS (including shipping)'] },
    { lines: ['Shipping to:'].concat(addressLines(order.shipTo)) },
    {
      lines: [
        order.mode === 'simulate'
          ? 'The card file is attached, so you can check it.'
          : 'The card file and your receipt are attached. Please check the card and the address.',
      ],
    },
    {
      lines: [
        'We dispatch within ' + s.dispatchDays + ' days by tracked mail and will email you the tracking number.',
      ],
    },
    { lines: ['Questions or corrections: ' + CONTACT_URL + ' (please include your order reference).'] },
    { lines: [SENDER_NAME] },
  );
  return render(paragraphs);
}

function printEmail(order) {
  const s = order.summary;
  const paragraphs = [];
  if (order.mode !== 'live') {
    paragraphs.push({
      strong: true,
      lines: [
        order.mode === 'simulate'
          ? 'SIMULATION: this order was not paid. Do not print or ship it.'
          : 'TEST ORDER: do not print or ship it.',
      ],
    });
  }
  paragraphs.push(
    { lines: ['Order reference: ' + order.orderId] },
    {
      strong: true,
      lines: [
        'Please print ' + s.copies + ' copies of the attached card on plastic CR80 cards (85.6 x 54 mm), double-sided.',
      ],
    },
    {
      lines: [
        'The PDF shows one card at actual size: the front on top, the back (English) below it.',
        'Ignore the cut and fold note and the web address at the bottom; they are for home printing.',
      ],
    },
    { lines: ['The parcel contains:'].concat(s.contents.map((item) => '- ' + item)) },
    { lines: ['Ship by tracked mail within ' + s.dispatchDays + ' days to:'].concat(addressLines(order.shipTo)) },
    { lines: ['Please reply to this email with the tracking number.'] },
    {
      lines: [
        'Please delete this file and the address once the parcel has shipped; they contain health and personal information.',
      ],
    },
    { lines: ['Thank you,', SENDER_NAME] },
  );
  return render(paragraphs);
}

function cardLines(s) {
  const lines = [
    'Allergens on the card: ' + s.allergens.join(', '),
    'Card language: ' + s.language + ' (English on the back)',
  ];
  if (s.personalName) lines.push('Name on the card: ' + s.personalName);
  return lines;
}

function addressLines(to) {
  return [to.name, to.street, [to.zip, to.city].filter(Boolean).join(' '), to.country, 'Phone: ' + to.phone];
}

/** Paragraphs of lines as a plain-text body and an escaped HTML body. */
function render(paragraphs) {
  const text = paragraphs.map((p) => p.lines.join('\n')).join('\n\n');
  const html =
    '<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#111">' +
    paragraphs
      .map((p) => {
        const inner = p.lines.map(escapeHtml).join('<br>');
        return '<p>' + (p.strong ? '<strong>' + inner + '</strong>' : inner) + '</p>';
      })
      .join('') +
    '</div>';
  return { text: text, html: html };
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function subjectPrefix(mode) {
  if (mode === 'simulate') return '[SIMULATION] NOT PAID - DO NOT SHIP: ';
  if (mode === 'test') return '[TEST] ';
  return '';
}

// ---------------------------------------------------------------------------
// Checks.

function signatureValid(secret, payload, sig) {
  if (!/^[0-9a-f]{64}$/.test(sig)) return false;
  const mac = Utilities.computeHmacSha256Signature(payload, secret, Utilities.Charset.UTF_8);
  const expected = mac.map((b) => ((b + 256) % 256).toString(16).padStart(2, '0')).join('');
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ sig.charCodeAt(i);
  return diff === 0;
}

function checkOrder(order) {
  if (typeof order.orderId !== 'string' || !ORDER_ID.test(order.orderId)) throw new RelayError('bad_order_id');
  if (MODES.indexOf(order.mode) < 0) throw new RelayError('bad_mode');

  const customer = order.customer || {};
  const shipTo = order.shipTo || {};
  const s = order.summary || {};
  const texts = [customer.name, shipTo.name, shipTo.street, shipTo.city, shipTo.zip, shipTo.country, shipTo.phone];
  texts.push(s.packageName, s.language, s.personalName);
  if (!texts.every(isText)) throw new RelayError('bad_order_text');
  if (!isTextList(s.contents) || !isTextList(s.allergens)) throw new RelayError('bad_order_text');
  if (!isCount(s.copies) || !isCount(s.dispatchDays) || typeof s.totalIls !== 'number' || !(s.totalIls >= 0)) {
    throw new RelayError('bad_order_summary');
  }

  if (!isEmail(customer.email) || !isEmailList(order.admins) || !isEmailList(order.printShop)) {
    throw new RelayError('bad_recipients');
  }
  if (1 + order.admins.length > MAX_CUSTOMER_RECIPIENTS || order.printShop.length > MAX_PRINT_RECIPIENTS) {
    throw new RelayError('too_many_recipients');
  }
  if (order.mode === 'live' && order.printShop.length === 0) throw new RelayError('no_print_shop');

  const files = order.files || {};
  if (typeof files.card !== 'string') throw new RelayError('card_missing');
  if (order.mode !== 'simulate' && typeof files.receipt !== 'string') throw new RelayError('receipt_missing');
}

function isText(value) {
  return typeof value === 'string' && value.length <= MAX_TEXT && !/[\u0000-\u001f\u007f]/.test(value);
}

function isTextList(value) {
  return Array.isArray(value) && value.length <= 20 && value.every(isText);
}

function isCount(value) {
  return typeof value === 'number' && value === Math.floor(value) && value > 0 && value < 1000;
}

function isEmail(value) {
  return typeof value === 'string' && value.length <= 254 && EMAIL.test(value);
}

function isEmailList(value) {
  return Array.isArray(value) && value.every(isEmail);
}

function fetchPdf(url, fileName) {
  if (!ALLOWED_FILE_PREFIXES.some((prefix) => url.indexOf(prefix) === 0)) throw new RelayError('file_not_allowed');
  let response;
  try {
    response = UrlFetchApp.fetch(url, { followRedirects: false, muteHttpExceptions: true });
  } catch (err) {
    throw new RelayError('file_unreachable');
  }
  const status = response.getResponseCode();
  if (status !== 200) throw new RelayError('file_http_' + status);
  const bytes = response.getContent();
  // "%PDF"
  const isPdf = bytes.length >= 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;
  if (!isPdf || bytes.length > MAX_PDF_BYTES) throw new RelayError('file_not_pdf');
  return Utilities.newBlob(bytes, 'application/pdf', fileName);
}

function parseJson(text) {
  if (typeof text !== 'string') return null;
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' ? value : null;
  } catch (err) {
    return null;
  }
}
