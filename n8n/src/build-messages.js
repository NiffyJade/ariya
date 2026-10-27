// n8n Code node: "Verify & build messages". Edit this file, then run `npm run build:n8n`
// to embed it into ariya-events.workflow.json.
//
// Verifies the X-Ariya-Signature, drops duplicate deliveries, and turns each app event
// into outgoing messages: one item per message, tagged with `channel` (sms | email).
//
// Needs no n8n env vars or builtin modules (works on locked-down hosts like HF Spaces):
// `npm run deploy:n8n` replaces the __PLACEHOLDERS__ below when uploading. If a value
// is left as a placeholder, it falls back to the n8n env var of the same name.
const setting = (placeholder, envName) => {
  if (!placeholder.startsWith('__')) return placeholder;
  try {
    return $env[envName] || '';
  } catch {
    return ''; // $env access is blocked on this n8n
  }
};
const secret = setting('__ARIYA_SIGNING_SECRET__', 'ARIYA_SIGNING_SECRET');
const fromEmail = setting('__ARIYA_FROM_EMAIL__', 'ARIYA_FROM_EMAIL') || 'Ariya <onboarding@resend.dev>';
const opsEmail = setting('__ARIYA_OPS_EMAIL__', 'ARIYA_OPS_EMAIL');
const smsSender = setting('__TERMII_SENDER_ID__', 'TERMII_SENDER_ID');
// Channels with credentials configured; messages for other channels are skipped,
// not failed, so a missing Termii key doesn't make every delivery retry.
const channels = (setting('__ARIYA_CHANNELS__', 'ARIYA_CHANNELS') || 'sms,email').split(',').map((c) => c.trim());
// While Resend only has its shared test sender (no verified domain), it refuses every address except
// the account owner's. List the addresses allowed to receive email; others are skipped, not failed.
// Leave empty once a domain is verified.
const emailAllow = setting('__ARIYA_EMAIL_ALLOWLIST__', 'ARIYA_EMAIL_ALLOWLIST').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
if (!secret) throw new Error('ARIYA_SIGNING_SECRET is not set');

// HMAC-SHA256 in plain JS, since require('crypto') is blocked by default in n8n
function sha256(bytes) {
  const K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
    0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
    0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
    0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  const H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const len = bytes.length;
  const padded = bytes.slice();
  padded.push(0x80);
  while (padded.length % 64 !== 56) padded.push(0);
  const bits = len * 8;
  for (let i = 7; i >= 0; i--) padded.push(i >= 4 ? 0 : (bits >>> (i * 8)) & 0xff);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));
  const w = new Array(64);
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = (padded[off + i * 4] << 24) | (padded[off + i * 4 + 1] << 16) | (padded[off + i * 4 + 2] << 8) | padded[off + i * 4 + 3];
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
    H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
  }
  const out = [];
  for (const v of H) out.push((v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff);
  return out;
}
const utf8 = (s) => Array.from(unescape(encodeURIComponent(s)), (ch) => ch.charCodeAt(0));
function hmacSha256Hex(key, message) {
  let k = utf8(key);
  if (k.length > 64) k = sha256(k);
  while (k.length < 64) k.push(0);
  const inner = sha256(k.map((b) => b ^ 0x36).concat(utf8(message)));
  const outer = sha256(k.map((b) => b ^ 0x5c).concat(inner));
  return outer.map((b) => b.toString(16).padStart(2, '0')).join('');
}
const safeEqual = (a, b) => {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
};

const fmtDate = (iso) => new Date(iso).toLocaleString('en-NG', {
  timeZone: 'Africa/Lagos', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true,
});
const naira = (kobo) => new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', maximumFractionDigits: 0 }).format(kobo / 100);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const firstName = (name) => String(name || '').trim().split(/\s+/)[0] || 'there';
const smsTo = (e164) => String(e164).replace(/^\+/, '');
const button = (href, label, color = '#0b7a4b') =>
  `<p><a href="${href}" style="display:inline-block;background:${color};color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:bold">${esc(label)}</a></p>`;
const wrap = (inner, footer) =>
  `<div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;color:#17201b">${inner}${footer ? `<p style="color:#5d6b63;font-size:13px">${footer}</p>` : ''}</div>`;
const where = (ev) => [ev.venue_name, ev.city].filter(Boolean).join(', ');
const REMINDER_WORDS = { '7d': 'next week', '1d': 'tomorrow', '2h': 'in 2 hours' };

const store = $getWorkflowStaticData('global');
store.seen = store.seen || [];
const out = [];
const sms = (to, text) => channels.includes('sms') && to && out.push({ json: { channel: 'sms', from: smsSender, to: smsTo(to), text } });
const email = (to, subject, html) =>
  channels.includes('email') && to && (!emailAllow.length || emailAllow.includes(String(to).toLowerCase())) &&
  out.push({ json: { channel: 'email', from: fromEmail, to, subject, html } });

for (const item of $input.all()) {
  const headers = item.json.headers || {};
  const body = item.json.body;
  const expected = 'sha256=' + hmacSha256Hex(secret, JSON.stringify(body));
  if (!safeEqual(String(headers['x-ariya-signature'] || ''), expected)) {
    throw new Error('Invalid Ariya signature');
  }
  // Health check from `npm run deploy:n8n`: proves the signature path works end to end
  if (body.type === 'system.ping') continue;

  // Static data is only saved when the execution succeeds, so a failed send is retried
  if (store.seen.includes(body.id)) continue;
  store.seen.push(body.id);
  if (store.seen.length > 5000) store.seen = store.seen.slice(-2500);

  const d = body.data;
  const app = body.app_url;

  switch (body.type) {
    case 'registration.confirmed': {
      const ticketUrl = `${app}/t/${d.ticket.token}`;
      const place = where(d.event);
      const when = fmtDate(d.event.starts_at);
      sms(d.guest.phone, `You're in for ${d.event.title}! ${when}${place ? ' at ' + place : ''}. Code ${d.ticket.code}. Ticket: ${ticketUrl}`);
      email(d.guest.email, `Your ticket: ${d.event.title}`, wrap(
        `<h2 style="color:#0b7a4b">You're in, ${esc(firstName(d.guest.name))}!</h2>` +
        `<p><strong>${esc(d.event.title)}</strong><br>${esc(when)}${place ? '<br>' + esc(place) : ''}</p>` +
        `<p>Your ticket code is <strong style="font-family:monospace;font-size:18px">${esc(d.ticket.code)}</strong>.</p>` +
        button(ticketUrl, 'Open my ticket'),
        `Show the QR code at the gate. Sent on behalf of ${esc(d.organizer.name)}.`,
      ));
      break;
    }

    case 'event.reminder': {
      const ticketUrl = `${app}/t/${d.ticket.token}`;
      const place = where(d.event);
      const soon = REMINDER_WORDS[d.reminder] || 'soon';
      const when = fmtDate(d.event.starts_at);
      sms(d.guest.phone, `Reminder: ${d.event.title} is ${soon} - ${when}${place ? ', ' + place : ''}. Your code ${d.ticket.code}. Ticket: ${ticketUrl}`);
      email(d.guest.email, `${d.event.title} is ${soon}`, wrap(
        `<h2>See you ${esc(soon)}, ${esc(firstName(d.guest.name))}</h2>` +
        `<p><strong>${esc(d.event.title)}</strong><br>${esc(when)}${place ? '<br>' + esc(place) : ''}</p>` +
        `<p>Your ticket code: <strong style="font-family:monospace">${esc(d.ticket.code)}</strong></p>` +
        button(ticketUrl, 'Open my ticket') +
        (d.event.venue_address ? `<p><a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([d.event.venue_name, d.event.venue_address, d.event.city].filter(Boolean).join(', '))}">Directions</a></p>` : ''),
        `Sent on behalf of ${esc(d.organizer.name)}.`,
      ));
      break;
    }

    case 'payment.abandoned': {
      const payUrl = `${app}/pay/${d.resume_token}`;
      sms(d.guest.phone, `Hi ${firstName(d.guest.name)}, your ${d.ticket.type} ticket for ${d.event.title} isn't paid yet. Finish here: ${payUrl}`);
      email(d.guest.email, `Finish getting your ticket for ${d.event.title}`, wrap(
        `<h2>Your spot is waiting, ${esc(firstName(d.guest.name))}</h2>` +
        `<p>You started buying a <strong>${esc(d.ticket.type)}</strong> ticket (${esc(naira(d.ticket.amount_kobo))}) for <strong>${esc(d.event.title)}</strong> but the payment didn't complete.</p>` +
        button(payUrl, 'Complete payment'),
        'If you already paid, ignore this message - your ticket will arrive shortly.',
      ));
      break;
    }

    case 'blast.message': {
      if (d.channel === 'sms') {
        sms(d.to, d.text);
      } else {
        email(d.to, d.subject || d.event.title, wrap(
          `<div style="white-space:pre-line;line-height:1.5">${esc(d.text)}</div>`,
          `Sent by ${esc(d.organizer.name)} about ${esc(d.event.title)}.`,
        ));
      }
      break;
    }

    case 'payout.requested': {
      const p = d.payout;
      email(opsEmail, `Payout request: ${naira(p.amount_kobo)} for ${d.organizer.name}`, wrap(
        `<h2>New payout request</h2>` +
        `<p><strong>${esc(naira(p.amount_kobo))}</strong> to ${esc(p.account_name)}<br>${esc(p.bank_name)} · ${esc(p.account_number)}</p>` +
        `<p>Workspace: ${esc(d.organizer.name)} (${esc(d.organizer.email)})<br>Payout ID: <code>${esc(p.id)}</code></p>` +
        `<p>Send the transfer, then set this payout's status to <strong>paid</strong> (or <strong>rejected</strong> with a note) in the Supabase payouts table. The organizer is emailed automatically.</p>`,
      ));
      break;
    }

    case 'payout.updated': {
      const p = d.payout;
      if (p.status === 'paid') {
        email(d.organizer.email, `Payout sent: ${naira(p.amount_kobo)}`, wrap(
          `<h2>Your payout is on its way</h2><p>We've sent <strong>${esc(naira(p.amount_kobo))}</strong> to ${esc(p.account_name)} (${esc(p.bank_name)} ····${esc(String(p.account_number).slice(-4))}).</p>`,
        ));
      } else if (p.status === 'rejected') {
        email(d.organizer.email, `Payout of ${naira(p.amount_kobo)} needs attention`, wrap(
          `<h2>We couldn't complete your payout</h2><p>${esc(p.note || 'Please check your bank details and try again.')}</p><p>The amount is back in your available balance.</p>`,
        ));
      }
      break;
    }

    case 'aso_ebi.paid': {
      const o = d.order;
      const receiptUrl = `${app}/r/${o.receipt_token}`;
      const net = o.amount_kobo - (o.fee_kobo || 0);
      sms(d.buyer.phone, `Thank you ${firstName(d.buyer.name)}! We got your ${naira(o.amount_kobo)} for ${o.option_name} x ${o.quantity} (${d.couple}). Receipt: ${receiptUrl}`);
      email(d.buyer.email, `Your aso-ebi order for ${d.couple}`, wrap(
        `<h2 style="color:#0b7a4b">Order confirmed, ${esc(firstName(d.buyer.name))}</h2>` +
        `<p><strong>${esc(o.option_name)}</strong> x ${esc(o.quantity)}<br>Paid: ${esc(naira(o.amount_kobo))}</p>` +
        (o.note ? `<p>Your note: ${esc(o.note)}</p>` : '') +
        `<p>${esc(d.couple)} will contact you about collecting your aso-ebi.</p>` +
        button(receiptUrl, 'View receipt'),
        `Sent on behalf of ${esc(d.organizer.name)}.`,
      ));
      email(d.organizer.email, `New aso-ebi order: ${o.option_name} x ${o.quantity}`, wrap(
        `<h2>New aso-ebi order</h2>` +
        `<p><strong>${esc(d.buyer.name)}</strong> ordered <strong>${esc(o.option_name)}</strong> x ${esc(o.quantity)} for ${esc(d.couple)}.</p>` +
        `<p>You receive ${esc(naira(net))} after the service fee.<br>Phone: ${esc(d.buyer.phone)}</p>` +
        (o.note ? `<p>Note: ${esc(o.note)}</p>` : '') +
        button(`${app}/dashboard/events/${d.event.id}/wedding/aso-ebi`, 'Open aso-ebi orders'),
      ));
      break;
    }

    case 'gift.received': {
      const g = d.gift;
      const receiptUrl = `${app}/r/${g.receipt_token}`;
      const net = g.amount_kobo - (g.fee_kobo || 0);
      sms(d.giver.phone, `Thank you ${firstName(d.giver.name)}! Your gift to ${d.couple} has been received. Receipt: ${receiptUrl}`);
      email(d.giver.email, `Your gift to ${d.couple}`, wrap(
        `<h2 style="color:#0b7a4b">Thank you, ${esc(firstName(d.giver.name))}!</h2>` +
        `<p>Your gift of <strong>${esc(naira(g.amount_kobo))}</strong> to ${esc(d.couple)} has been received.</p>` +
        button(receiptUrl, 'View receipt'),
        `Sent on behalf of ${esc(d.organizer.name)}.`,
      ));
      email(d.organizer.email, `${d.giver.name} sent you ${naira(net)}`, wrap(
        `<h2>You received a gift</h2>` +
        `<p><strong>${esc(d.giver.name)}</strong> sent <strong>${esc(naira(net))}</strong> (${esc(naira(g.amount_kobo))} paid, less the service fee).</p>` +
        (g.message ? `<p style="white-space:pre-line;border-left:3px solid #0b7a4b;padding-left:10px">${esc(g.message)}</p>` : '') +
        (g.anonymous ? '<p>They chose to hide their name on your page.</p>' : '') +
        button(`${app}/dashboard/events/${d.event.id}/wedding/gifts`, 'Open gifts'),
      ));
      break;
    }

    case 'event.published': {
      const eventUrl = `${app}/e/${d.event.slug}`;
      const wa = 'https://wa.me/?text=' + encodeURIComponent(`You're invited to ${d.event.title}! RSVP here: ${eventUrl}`);
      email(d.organizer.email, `${d.event.title} is live`, wrap(
        `<h2>Your event is live</h2><p><strong>${esc(d.event.title)}</strong> is ready for RSVPs.</p>` +
        `<p>Registration link: <a href="${eventUrl}">${eventUrl}</a></p>` +
        button(wa, 'Share on WhatsApp', '#25d366'),
      ));
      break;
    }
  }
}

// Always return something so the webhook responds 200 for ignored/duplicate events
return out.length ? out : [{ json: { channel: 'none' } }];
