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

## Team: staff and collaborator invites

- **Team** page (owners and admins): create an invite link, pick a role (owners can invite admins or staff, admins can invite staff only), optionally lock it to one email address. Each link works once, expires in 7 days and can be revoked. Send it by copy or WhatsApp; no email service is needed.
- The invited person opens `/invite/[token]`, logs in or signs up (then opens the link again after verifying their email) and joins. People in several workspaces get a switcher in the header.
- **Roles.** Owner: everything, including payouts and the team. Admin: everything except payouts; invites and removes staff. Staff: sees events and guests, ticks off tasks, runs check-in. Staff cannot see payments, credits, message history, budgets, vendors, earnings, the guest CSV or amounts (enforced in the database for payments, credits, messages, budgets and vendors; ticket prices per guest are hidden in the screens but a staff member could still read them through the API).
- Owners change roles and remove anyone but themselves; admins remove staff; nobody removes the owner. Anyone can leave a workspace they don't own. Removal takes effect immediately.
- Access to an event is decided by the workspace that owns the event, never by the currently selected workspace; outsiders get "not found" on every event screen.

## Design and motion

- **Look:** warm luxury editorial. Ivory canvas, deep emerald, champagne gold; Fraunces (display serif) and Instrument Sans, both bundled from npm (`@fontsource-variable/*`, imported in `src/app/layout.tsx`) so there is no third-party font request. Tokens, the shared `field`/`btn-*`/`card` utilities and every keyframe live in `src/app/globals.css`; change the palette there. `h1` is the display serif everywhere.
- **Motion:** one small client component, `src/components/Motion.tsx` (mounted in the root layout), drives scroll reveals (`.scroll-reveal`, staggered per parent), cursor tilt on the landing collage (`[data-tilt-zone]` + `.tilt`), a cursor-following glow on `.spotlight` cards, and header depth on scroll. `CountUp` animates numbers. The rest is CSS: headline line masks, marquee, gold dust (`Sparkles`), Ken Burns on cover photos, the countdown tick, button glint, page fades (`template.tsx`) and dashboard loading skeletons (`dashboard/loading.tsx`).
- **Mobile:** every screen is checked at 360, 390 and 768px (`npm run test:mobile`). Rules: fields are 16px on touch screens (no iOS zoom), tap targets are at least 40px (the `tap` utility enlarges small links and text buttons without moving anything), lists of cards use `grid-cols-1` so a long title can't widen the page, and the guest list is stacked rows on phones (a table from `md` up).
- **Accessibility and safety:** with `prefers-reduced-motion` everything is simply visible (reveals, line masks, the logo arch included). Without JavaScript nothing is hidden: an inline script adds `html.js` before first paint, and reveal styles only apply under it.

## Couple's page, aso-ebi and cash gifts

- **Couple's page** (Event → Couple's page, wedding events; owners and admins): names, tagline, story, dress code, programme, up to 12 photos with a cover, and optional bank details. It lives at `/w/<event slug>`, shows a RSVP button to the normal event page, has WhatsApp-friendly preview tags, and only appears once you switch it on and the event itself is published. Photos are shrunk to a JPEG of at most 1600px in the browser before upload (server body limit 4 MB), then stored in the public `wedding-photos` bucket.
- **Aso-ebi**: options with a price and optional stock (held for 30 minutes during checkout, so it can't oversell). Guests order and pay through Flutterwave and get a receipt at `/r/<token>`; the couple sees who paid, their sizes and notes, ticks off "collected", and exports a CSV.
- **Cash gifts**: guests pick an amount (₦100 to ₦5,000,000), may leave a message and choose whether it, and their name, show on the page. The public guestbook never shows amounts, unpaid gifts, private messages or hidden names; the couple sees everything.
- **Fees and money**: 2.5% capped at ₦2,000 (`WEDDING_FEE_PERCENT` in `src/lib/config.ts`), paid by the guest on top by default (the event's fee mode). The server computes the fee and the database re-checks the arithmetic. The money joins the same balance as tickets (24-hour clearing, same payout flow).
- n8n gets `aso_ebi.paid` and `gift.received` (receipt to the buyer, a notice with the net amount to the organizer).
- Not covered: gifts sent by direct bank transfer aren't tracked; photos stay in storage if an account is deleted; there are no refunds yet.

## Invite-only events

- **Invitations** (Event → Invitations; owners and admins): switch the event to invite only, then paste the guest list, one per line: `Name, phone, number of people` (phone and number optional; the number counts the guest, 1 to 10). Each guest gets a personal link `/e/<slug>?invite=<token>` to copy or send on WhatsApp (straight to their number when one was given). Links can be turned off; anyone who already registered keeps their ticket.
- **Rules, enforced in `create_registration`** (migration `0012_invitations.sql`): an invite-only event needs a valid, unrevoked link for that event (`INVITE_REQUIRED` / `INVITE_INVALID`); when the host gave a phone, the first person to register on the link must use it (`INVITE_PHONE`), and the remaining places are plus-ones with any number; a link never registers more people than it covers (`INVITE_FULL`; an unpaid checkout holds its place for 30 minutes, like `seats_taken`). A guest who already has a ticket always gets it back, even on a full link.
- **What uninvited visitors see:** the public event page shows the title, date and "By invitation only"; venue, address, description and the form stay hidden, link previews leave out the venue, and the page asks search engines not to index it. The public API no longer returns invite-only events (`public reads published events` excludes them). On a couple's page the city shows but not the venue, and the RSVP buttons give way to "RSVP with the personal link the couple sent you"; aso-ebi and gifts stay open.
- Staff can't see invitations (database policy: owners and admins only).

## Ceremonies (multi-part events)

- **Ceremonies** (Event → Ceremonies; owners and admins): split an event into parts, such as a traditional wedding, the church service and the reception, each with its own time, optional end, venue and address (up to 8; migration `0013_ceremonies.sql`). The event's own start and end then follow its ceremonies (first start to last end; a ceremony without an end counts as 12 hours), so the registration window, reminders and the dashboard keep using one date.
- **Guests choose** which they'll attend on the event page (all ticked by default; at least one). One ticket covers their choices, and the ticket page lists each with its time and venue. Callers that don't name ceremonies (older code, the SQL scripts) get all of them. Guests already registered when a ceremony is added are counted in for it.
- **The gate checks in per ceremony.** The check-in page and gate links ask which ceremony you're scanning for (`?ceremony=<id>`; "Switch" goes back). A guest gets in once per ceremony they chose; a guest who didn't choose this one is shown as "Not for this ceremony" with the ones they did choose. The ticket's own check-in time records the first ceremony reached, so the event-wide "checked in" figures keep working.
- **Offline:** each ceremony has its own guest list on the device (`event:<id>:<ceremony>` / `gate:<token>:<ceremony>`), with the same first-scan-wins sync. Turning a gate link off wipes every ceremony's list it saved on that device.
- The event page shows "N of M checked in" per ceremony and, for guests who chose only some, which ones; the guest CSV gains a Ceremonies column.
- **Invitations for some ceremonies** (migration `0014_ceremony_followups.sql`): when adding guests to an invite-only event with two or more ceremonies, tick which ceremonies the batch is invited to; each invitation's ceremonies can be changed later ("Change ceremonies"). The guest's personal link then shows and offers only those, the WhatsApp message names them and gives the first one's date, and a ceremony added later isn't extended to them. Removing a ceremony drops it from every invitation; an invitation left with none refuses new RSVPs (`INVITE_NO_CEREMONIES`).
- **Blasts by ceremony:** Messages → Ceremony narrows the audience to guests coming to one ceremony; "checked in" and "not checked in" then mean at that ceremony.
- **Let in anyway:** the "Not for this ceremony" card has a button that checks the guest in regardless. It works offline too: a ceremony's device list now carries every guest, marked with whether they chose it, and the override is queued with `force`. The guest is added to the ceremony and the check-in is recorded as an override (shown as "N let in anyway" on the event page).

## Seating

- **Seating** (Event → Seating; migration `0015_seating.sql`): owners and admins add tables (one with its own name, or "Table" × N, up to 300 tables of up to 50 seats) and seat confirmed guests by ticking them and choosing a table, or with **Seat everyone automatically**, which keeps an invited guest and their plus-ones together (their current table first, then the first that fits the whole party; split only when none can). Each guest's seat number can be changed (picking a taken seat swaps the two). Staff can view the plan.
- Multi-part events plan **each ceremony separately**; only guests attending it can be seated, one seat each per ceremony. A plan made before the event had ceremonies keeps showing wherever a ceremony has none, until moved to one.
- Guests see **table and seat on their ticket**; the gate shows it on every scan, online and offline (it travels with the device's guest list). **Print seating chart** gives every table plus an A to Z "find your seat" list; the guest CSV gains a Seating column.
- Seats are only ever written by `seat_guests`, `set_seat`, `unseat_guest` and `auto_seat`; the database refuses double-booked seats, unpaid or non-attending guests, and shrinking a table under someone's seat.

## Privacy

- `/privacy` sets out what Ariya holds for hosts and guests, why, which providers handle it, cookies, retention and rights under the Nigeria Data Protection Act 2023. Set `NEXT_PUBLIC_PRIVACY_EMAIL` to the address that takes privacy requests; until then the page says the address is coming.
- Every form that collects personal data (RSVP, aso-ebi, gifts, signup) has one line saying who receives it, linked to the policy. The homepage and couple's page footers link to it too.

## Planning: tasks, budget, vendors

- **Tasks** (Event → Plan): a checklist per event with due date, assignee and optional vendor, plus a starter checklist by event type (wedding, birthday, conference/workshop, church, general) counted back from the event date; steps whose date has passed are due today. Every team member sees tasks and can tick them; only owners and admins add or delete.
- **Budget** (owners and admins only): an overall budget, then costs with an estimate and an optional agreed price, and each payment recorded against them. Totals show committed (agreed price, else estimate), paid and still to pay, flag when you're over budget, and for ticketed events show ticket income after booking fees and what's left after committed costs.
- **Vendors** (owners and admins only): saved once per workspace and reused on costs and tasks; removing a vendor keeps the costs and payments that used it.

## Offline check-in

Venues often have weak signal, so the scanner (organizer login or gate link) keeps working without it:
- While online it downloads the event's guest list (names, ticket codes, answers; phones masked on gate links) and refreshes it every minute.
- Offline, guests are checked in against that list on the device and the scans are queued. Reloading the page offline works too (a small service worker caches the scanner page; production only).
- When signal returns the queue syncs in batches. **The first check-in of a ticket wins**: if another gate checked a guest in meanwhile, the device reports it by name and keeps the earlier time. Scan times are the device's own clock, clamped to the last two days and never the future.
- A ticket that isn't on the device's list (someone who registered after the last download) is checked with the server when there's signal; offline it says "Not on this device's list".
- A gate link holder can download the guest list (names, masked phones, answers) for that event. Turning the link off wipes the list from the device the next time it connects, but anything already saved on a phone stays until then: only hand links to people you trust.

## Registration window

Registration closes when an event ends (or 12 hours after it starts, if no end time was set), so late arrivals at a running event can still sign up. The public page then says the event has ended; anyone who already registered can still open their ticket.

## Gate links (Phase 3, started)

Organizers create a revocable link per gate or volunteer team (Event → Gate links). Whoever opens `/gate/[token]` can scan tickets for that one event with no account; guests' phone numbers are masked to the last 4 digits server-side. Links expire a day after the event, die immediately when turned off, and die if the event is cancelled. Check-ins made this way are recorded against the link.

## What's in Phase 2

- Automatic reminders 1 week, 1 day and 2 hours before each event (SMS, plus email when the guest gave one); each window runs once per event
- Abandoned-checkout nudges after 1 hour, with a private resume-payment link (`/pay/[token]`); guests who already have a ticket are skipped
- Messaging credits (1 credit = ₦1) bought through Flutterwave; SMS is 5 credits per segment, email 1 credit. Diacritics (ẹ, ọ, ṣ…) switch SMS to unicode pricing
- Message blasts per event: SMS or email to all confirmed guests, checked-in / not-checked-in, payment pending, a ticket type, or guests who gave a specific answer (e.g. "Transport = Yes"); `{name}` personalisation; live cost preview
- Payouts: bank account verified by Flutterwave (the account name comes from the bank), earnings clear 24 hours after payment, owner-only withdrawals checked against the cleared balance in the database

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

Vercel Cron → /api/cron/tick → queue_due_reminders(), queue_payment_nudges(), flush outbox
```

Rules that keep it correct:

- Capacity, duplicate-RSVP and payment checks run inside Postgres functions that lock the event row, so two guests can't take the last seat.
- Flutterwave redirects and webhooks are never trusted; the server re-verifies every transaction with Flutterwave before issuing a ticket, and settling twice returns the same ticket.
- Messaging is a side effect. Tickets are issued even if n8n is down; the outbox retries with backoff for about 4 hours, then marks the row `failed`.

## Setup

1. **Supabase**: put the project URL, publishable/anon key, secret/service-role key and the session-pooler connection string in `.env.local`, then run `npm run db:migrate` (tracks applied files in `ariya_meta.migrations`) and `npm run db:smoke` (runs a signup → RSVP → check-in flow in a transaction that's rolled back). No database password? Run `npm run db:bundle`, then paste `supabase/ariya-setup.sql` into Supabase → SQL Editor → Run. It runs as one transaction, so a failure changes nothing.
   - Auth → URL configuration: set Site URL to your app URL and add `https://YOUR-APP/auth/callback` to redirect URLs.
   - Auth → SMTP: point at Resend so verification emails come from your domain.
2. **Env**: copy `.env.example` to `.env.local` and fill it in.
3. **Flutterwave** (try one real test-mode payment before launch; `test:e2e:paid` proves our side against a fake, not that the fake matches the real API): Settings → Webhooks → URL `https://YOUR-APP/api/webhooks/flutterwave`, and set the secret hash to `FLW_WEBHOOK_HASH`. Use test keys until launch.
4. **n8n**: fill the n8n, Resend and Termii lines in `.env.local`, then run `npm run deploy:n8n`. It creates the credentials, injects the signing secret and sender settings, creates/updates and activates the **Ariya events** workflow, and pings it (signed → 200, forged → rejected). No n8n env vars or builtin modules are needed, so it works on locked-down hosts like Hugging Face Spaces. Channels without keys are skipped, not failed.
   - **No verified domain yet?** Resend's shared sender (`onboarding@resend.dev`) only delivers to your own Resend email and rejects everyone else. Set `ARIYA_EMAIL_ALLOWLIST=you@example.com` in `.env.local` before `deploy:n8n`: other addresses are skipped quietly instead of failing and being retried for hours. Verify a domain in Resend, set `ARIYA_FROM_EMAIL` to an address on it, and clear the allowlist to email everyone.
   - Manual alternative: import `n8n/ariya-events.workflow.json`, create the Header Auth credential "Resend API key" (`Authorization: Bearer re_...`) and the Custom Auth credential "Termii API key" (`{"body":{"api_key":"..."}}`), and set `ARIYA_SIGNING_SECRET`, `ARIYA_FROM_EMAIL`, `ARIYA_OPS_EMAIL`, `TERMII_SENDER_ID` as n8n env vars.
5. **Run**: `npm install && npm run dev`.
6. **Deploy to Vercel**: `vercel link`, add the env vars (everything in `.env.example` except `SUPABASE_DB_URL`, which the deployed app never needs; mark secrets sensitive), set `NEXT_PUBLIC_APP_URL` to the production address, then `vercel deploy --prod`. A project's first deployment becomes production automatically. Live: https://ariya-pied.vercel.app
7. **Scheduled job on the free Hobby plan**: Vercel Hobby only allows daily crons, so `vercel.json` runs `/api/cron/tick` once a day as a safety net, and `npm run deploy:n8n-cron -- https://your-app.vercel.app` creates an n8n workflow that calls it every 5 minutes (reminders, payment nudges, message retries). If the n8n host sleeps (free Hugging Face Spaces do), also point a free pinger such as cron-job.org at `/api/cron/tick` with the header `Authorization: Bearer <CRON_SECRET>`. On Vercel Pro, set the cron back to `*/5 * * * *` and drop the n8n workflow.
   Check the scheduler is alive: `select * from system_heartbeat` in Supabase. `cron-tick.last_at` should be under ~6 minutes old (the tick records it on every run).
   **Alerts:** `GET /api/health` returns 200 when the database is reachable and the scheduler ticked in the last 15 minutes, and 503 otherwise. Point a free uptime monitor (UptimeRobot, Better Stack, cron-job.org) at `https://<app>/api/health` with email alerts on, so an outage reaches you before a guest does. The Messages page also warns organizers when reminders are running late.
8. **Supabase Auth → URL Configuration**: set Site URL to the production address and add `<address>/auth/callback` to the redirect URLs, or verification emails will point at localhost.
9. **Flutterwave webhook**: `<address>/api/webhooks/flutterwave`, secret hash = `FLW_WEBHOOK_HASH`.

## Processing payouts (ops)

1. n8n emails `ARIYA_OPS_EMAIL` on every `payout.requested`, with the amount and verified account.
2. Send the transfer from the Flutterwave dashboard (or your bank).
3. In Supabase → Table editor → `payouts`, set `status` to `paid` (or `rejected` with a `note`). A trigger stamps `processed_at` and n8n emails the organizer.

## Tests

```
npm run test:db    # runs all migrations on in-memory Postgres (PGlite) and tests 79 flows
npm run test:offline  # device-side logic: local lookup, queue, merge, conflicts (no browser)
npm run test:n8n   # runs the n8n Code node against signed payloads for every event type
npm run build:n8n  # after editing n8n/src/build-messages.js, embeds it into the workflow JSON
npm run lint && npx tsc --noEmit && npm run build
npm run test:motion  # the motion layer in a real browser (13 checks): reveals, tilt, spotlight, marquee, count-up, reduced motion. Needs the app running (npm start)
npm run test:mobile  # 25 screens at 360, 390 and 768px with seeded data: overflow, tap targets, input sizes, tiny text. Needs the app running (npm start)
npm run test:e2e:paid  # money flows against a local fake Flutterwave (69 checks, including the couple's page): start the app with
                       #   FLW_API_BASE=http://localhost:4010 FLW_SECRET_KEY=test-key npm run dev
npm run test:real-payment  # ONE real Flutterwave TEST-mode payment through the deployed site (sandbox bank transfer); BLOCK_REDIRECT=1 makes only the webhook able to confirm it
npm run test:e2e   # with `npm run dev` running: real browser, organizer + guest, against the Supabase in .env.local; deletes its own test data
```

## Event types n8n receives

| `type` | When | Key fields in `data` |
|---|---|---|
| `registration.confirmed` | Free RSVP, or paid ticket after verified payment | `guest`, `ticket` (code, token), `event`, `organizer`, `answers` |
| `event.published` | An event goes live | `event`, `organizer` |
| `event.reminder` | 7d / 1d / 2h before start, per confirmed guest | same as `registration.confirmed`, plus `reminder` |
| `payment.abandoned` | Checkout unpaid for 1h (once) | `guest`, `ticket` (type, amount), `event`, `resume_token` |
| `blast.message` | Organizer sends a blast, per recipient | `channel`, `to`, `subject`, `text`, `event`, `organizer` |
| `payout.requested` | Owner requests a payout | `payout` (amount, verified account), `organizer` |
| `payout.updated` | Ops changes a payout's status | `payout` (status, note), `organizer` |
| `aso_ebi.paid` | Aso-ebi order paid (verified) | `order` (option, quantity, amount, fee, receipt_token), `buyer`, `couple`, `event`, `organizer` |
| `gift.received` | Cash gift paid (verified) | `gift` (amount, fee, message, show_message, anonymous, receipt_token), `giver`, `couple`, `event`, `organizer` |

Headers: `X-Ariya-Event`, `X-Ariya-Delivery` (outbox id, used for dedupe), `X-Ariya-Signature: sha256=HMAC(body)`.

## Not built yet (next phases)

Automated payouts via Flutterwave Transfers · credit refunds for undeliverable messages · refunds for aso-ebi and gifts · WhatsApp Business API delivery.
