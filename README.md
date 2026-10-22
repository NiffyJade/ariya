# Ariya

Event registration, ticketing, payments and check-in for the Nigerian market.
Next.js 16 on Vercel · Supabase (Postgres, Auth) · Flutterwave · n8n (email via Resend, SMS via Termii).

## What's in Phase 1

- Organizer signup/login (email verification), one workspace per account
- Create events: type, venue, Lagos-time schedule, guest limit, multiple ticket types (free or paid), one-tap logistics questions (transport, accommodation, diet, plus-one, accessibility) and custom questions
- Public event page `/e/[slug]`: low-data, WhatsApp link previews, Google Maps and calendar links, "only N spots left"
- Phone-first registration: accepts any Nigerian number format and diaspora numbers; email optional for free RSVPs
- Paid tickets through Flutterwave hosted checkout (card, bank transfer, USSD), with a booking fee the organizer can pass on or absorb
- QR ticket page `/t/[token]` with a 6-character fallback code, WhatsApp self-share and print
- Gate check-in: camera QR scanning (Chrome on Android) or typed code, duplicate-scan warning, guest answers shown at the gate
- Organizer dashboard: guests, payment status, check-in rate, earnings, CSV export (Excel-safe)
- n8n automation through a signed, retried event outbox

## How it fits together

```
Browser ──► Next.js server actions / routes ──► Supabase (RLS on every table)
                     │                               │
                     │   create_registration, record_successful_payment,
                     │   check_in, claim_outbox  (SECURITY DEFINER, server-only)
                     │                               │
Flutterwave ◄────────┤  redirect + webhook both      ▼
                     │  settle payments (idempotent) automation_outbox
                     │                               │
                     └──── signed POST (HMAC) ───────┴──► n8n ──► Resend (email)
                           now, plus cron retry                └─► Termii (SMS)
```

Rules that keep it correct:

- Capacity, duplicate-RSVP and payment checks run inside Postgres functions that lock the event row, so two guests can't take the last seat.
- Flutterwave redirects and webhooks are never trusted; the server re-verifies every transaction with Flutterwave before issuing a ticket, and settling twice returns the same ticket.
- Messaging is a side effect. Tickets are issued even if n8n is down; the outbox retries with backoff for about 4 hours, then marks the row `failed`.

## Setup

1. **Supabase**: create a project. Run `supabase/migrations/0001_init.sql` in the SQL editor (or `supabase db push`).
   - Auth → URL configuration: set Site URL to your app URL and add `https://YOUR-APP/auth/callback` to redirect URLs.
   - Auth → SMTP: point at Resend so verification emails come from your domain.
2. **Env**: copy `.env.example` to `.env.local` and fill it in.
3. **Flutterwave**: Settings → Webhooks → URL `https://YOUR-APP/api/webhooks/flutterwave`, and set the secret hash to `FLW_WEBHOOK_HASH`. Use test keys until launch.
4. **n8n**: import `n8n/ariya-events.workflow.json`.
   - Set n8n env vars: `ARIYA_SIGNING_SECRET` (same as `N8N_SIGNING_SECRET`), `ARIYA_FROM_EMAIL`, `TERMII_API_KEY`, `TERMII_SENDER_ID`, `NODE_FUNCTION_ALLOW_BUILTIN=crypto`, `N8N_BLOCK_ENV_ACCESS_IN_NODE=false`.
   - Create a Header Auth credential "Resend API key": `Authorization: Bearer re_...`.
   - Activate the workflow and put its production webhook URL in `N8N_WEBHOOK_URL`.
5. **Run**: `npm install && npm run dev`.
6. **Deploy**: Vercel. `vercel.json` runs the outbox retry every 5 minutes; that needs a Pro plan (Hobby only allows daily crons).

## Tests

```
npm run test:db    # runs the migration on in-memory Postgres (PGlite) and tests 20 flows
npm run test:n8n   # runs the n8n Code node against signed payloads
npm run lint && npx tsc --noEmit && npm run build
```

## Event types n8n receives

| `type` | When | Key fields in `data` |
|---|---|---|
| `registration.confirmed` | Free RSVP, or paid ticket after verified payment | `guest`, `ticket` (code, token), `event`, `organizer`, `answers` |
| `event.published` | An event goes live | `event`, `organizer` |

Headers: `X-Ariya-Event`, `X-Ariya-Delivery` (outbox id, used for dedupe), `X-Ariya-Signature: sha256=HMAC(body)`.

## Not built yet (next phases)

Reminders (7 days / 1 day / 2 hours) and abandoned-payment nudges · segment email/SMS blasts · payouts and bank details · budget, vendors and tasks · collaborators and gate staff invites · offline check-in queue · wedding microsites, aso-ebi orders and cash gifts · WhatsApp Business API delivery.
