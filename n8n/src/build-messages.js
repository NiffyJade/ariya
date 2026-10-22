// n8n Code node: "Verify & build messages". Edit this file, then run `npm run build:n8n`
// to embed it into ariya-events.workflow.json.
//
// Verifies the X-Ariya-Signature, drops duplicate deliveries, and turns each app event
// into outgoing messages: one item per message, tagged with `channel` (sms | email).
// Needs NODE_FUNCTION_ALLOW_BUILTIN=crypto and N8N_BLOCK_ENV_ACCESS_IN_NODE=false.
const crypto = require('crypto');
const secret = $env.ARIYA_SIGNING_SECRET;
const fromEmail = $env.ARIYA_FROM_EMAIL || 'Ariya <tickets@example.com>';
const opsEmail = $env.ARIYA_OPS_EMAIL || '';
if (!secret) throw new Error('ARIYA_SIGNING_SECRET is not set');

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
const sms = (to, text) => out.push({ json: { channel: 'sms', to: smsTo(to), text } });
const email = (to, subject, html) => to && out.push({ json: { channel: 'email', from: fromEmail, to, subject, html } });

for (const item of $input.all()) {
  const headers = item.json.headers || {};
  const body = item.json.body;
  const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(JSON.stringify(body)).digest('hex');
  const got = String(headers['x-ariya-signature'] || '');
  if (got.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(got), Buffer.from(expected))) {
    throw new Error('Invalid Ariya signature');
  }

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
