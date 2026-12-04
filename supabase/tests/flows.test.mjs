// Runs every supabase/migrations/*.sql (in order) against PGlite with a stubbed
// Supabase auth schema, then exercises registration, payment, check-in, outbox,
// reminder, nudge, credit, blast and payout flows.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";

const migrationsDir = fileURLToPath(new URL("../migrations/", import.meta.url));
const migrations = readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort();
const db = new PGlite({ extensions: { pgcrypto } });

let passed = 0;
const failures = [];
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ok   ${name}`);
  } catch (err) {
    failures.push(name);
    console.log(`  FAIL ${name}\n       ${err.message}`);
  } finally {
    await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);");
  }
}
function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}
async function one(sql, params) {
  const r = await db.query(sql, params);
  return r.rows[0];
}
async function expectError(sql, params, fragment) {
  try {
    await db.query(sql, params);
  } catch (err) {
    assert(err.message.includes(fragment), `expected error containing ${fragment}, got: ${err.message}`);
    return;
  }
  throw new Error(`expected error containing ${fragment}, but query succeeded`);
}
async function asUser(uid) {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${uid}', false);`);
}

// --- Supabase stand-ins -----------------------------------------------------
await db.exec(`
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  create schema extensions;
  create schema auth;
  create table auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb default '{}'::jsonb);
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated, service_role;
  grant execute on function auth.uid() to anon, authenticated, service_role;
`);

// Another app sharing the project, using Supabase's template names (the live project
// has one). Ariya must not replace its function or trigger.
await db.exec(`
  create table public.user_settings (user_id uuid primary key references auth.users (id) on delete cascade);
  create function public.handle_new_user() returns trigger language plpgsql as
    $$ begin insert into public.user_settings (user_id) values (new.id); return new; end $$;
  create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();
`);

for (const file of migrations) await db.exec(readFileSync(migrationsDir + file, "utf8"));

// Supabase's default grants (RLS does the real restricting)
await db.exec(`
  grant usage on schema public, extensions to anon, authenticated, service_role;
  grant all on all tables in schema public to anon, authenticated, service_role;
  grant all on all sequences in schema public to anon, authenticated, service_role;
`);
console.log(`applied ${migrations.join(", ")}\n`);

// --- Fixtures ---------------------------------------------------------------
const owner = (await one(`insert into auth.users (email, raw_user_meta_data) values ('ada@example.com', '{"full_name":"Ada"}') returning id`)).id;
const stranger = (await one(`insert into auth.users (email) values ('eve@example.com') returning id`)).id;
const org = await one(`select o.id, o.name from public.organizations o where owner_id = $1`, [owner]);

await test("an existing app's handle_new_user trigger keeps working alongside Ariya's", async () => {
  const settings = await one(`select user_id from public.user_settings where user_id = $1`, [owner]);
  assert(settings, "the other app's signup trigger stopped running");
  const fn = await one(`select prosrc from pg_proc where proname = 'handle_new_user'`);
  assert(fn.prosrc.includes("user_settings"), "the other app's handle_new_user was replaced");
});

await test("accounts that predate Ariya get a workspace on first visit, exactly once", async () => {
  await db.exec("alter table auth.users disable trigger user"); // simulate a user created before Ariya existed
  const old = (await one(`insert into auth.users (email, raw_user_meta_data) values ('old@example.com', '{"full_name":"Old Timer"}') returning id`)).id;
  await db.exec("alter table auth.users enable trigger user");
  assert((await one(`select count(*)::int n from public.organizations where owner_id = $1`, [old])).n === 0, "test setup: user already has a workspace");
  await asUser(old);
  const first = (await one(`select public.ensure_workspace() as id`)).id;
  const second = (await one(`select public.ensure_workspace() as id`)).id;
  assert(first && first === second, "ensure_workspace created a second workspace");
  const m = await one(`select role from public.organization_members where user_id = $1 and org_id = $2`, [old, first]);
  assert(m?.role === "owner", "new workspace has no owner membership");
  await db.exec("reset role");
  await db.exec("set role anon");
  await expectError(`select public.ensure_workspace()`, [], "permission denied");
});

await test("signup trigger creates a workspace and owner membership", async () => {
  assert(org?.name === "Ada's events", `org name was ${org?.name}`);
  const m = await one(`select role from public.organization_members where org_id = $1 and user_id = $2`, [org.id, owner]);
  assert(m?.role === "owner", "owner membership missing");
});

let freeEvent, freeType, paidEvent, paidType;
await test("owner can create events and ticket types through RLS", async () => {
  await asUser(owner);
  freeEvent = (await one(
    `insert into public.events (org_id, slug, title, starts_at, capacity, status) values ($1, 'ada-wedding-ab12', 'Ada Wedding', now() + interval '30 days', 2, 'draft') returning id`,
    [org.id],
  )).id;
  freeType = (await one(`insert into public.ticket_types (event_id, name) values ($1, 'Regular') returning id`, [freeEvent])).id;
  paidEvent = (await one(
    `insert into public.events (org_id, slug, title, starts_at, status) values ($1, 'tech-summit-cd34', 'Tech Summit', now() + interval '10 days', 'draft') returning id`,
    [org.id],
  )).id;
  paidType = (await one(`insert into public.ticket_types (event_id, name, price_kobo, quantity) values ($1, 'VIP', 1000000, 1) returning id`, [paidEvent])).id;
  await db.query(`update public.events set status = 'published' where id = any($1)`, [[freeEvent, paidEvent]]);
});

await test("a stranger cannot create events in someone else's workspace", async () => {
  await asUser(stranger);
  await expectError(
    `insert into public.events (org_id, slug, title, starts_at) values ($1, 'evil-0000', 'Evil', now())`,
    [org.id],
    "row-level security",
  );
});

await test("anon sees published events but not registrations", async () => {
  await db.exec("set role anon");
  const events = await db.query(`select id from public.events`);
  assert(events.rows.length === 2, `anon saw ${events.rows.length} events`);
  const regs = await db.query(`select id from public.registrations`);
  assert(regs.rows.length === 0, "anon could read registrations");
});

await test("publishing queues event.published in the outbox", async () => {
  const r = await one(`select count(*)::int n from public.automation_outbox where event_type = 'event.published'`);
  assert(r.n === 2, `expected 2 event.published rows, got ${r.n}`);
});

await test("anon and authenticated cannot call create_registration directly", async () => {
  await db.exec("set role anon");
  await expectError(
    `select public.create_registration($1, $2, 'X', '+2348031234567', '', '{}', 0, 0)`,
    [freeEvent, freeType],
    "permission denied",
  );
});

let freeToken;
await test("free RSVP is confirmed immediately with a ticket and outbox row", async () => {
  await db.exec("set role service_role");
  const r = (await one(`select public.create_registration($1, $2, 'Tunde Bakare', '+2348031234567', '', '{"Transport":"Yes"}', 0, 0) as r`, [freeEvent, freeType])).r;
  assert(r.status === "confirmed" && r.ticket_token, `unexpected result ${JSON.stringify(r)}`);
  freeToken = r.ticket_token;
  const t = await one(`select code from public.tickets where token = $1`, [freeToken]);
  assert(/^ARY-[23456789A-HJ-NP-Z]{6}$/.test(t.code), `bad ticket code ${t.code}`);
  const o = await one(`select payload from public.automation_outbox where event_type = 'registration.confirmed' order by id desc limit 1`);
  assert(o.payload.guest.phone === "+2348031234567" && o.payload.ticket.token === freeToken, "outbox payload wrong");
  assert(o.payload.organizer.email === "ada@example.com", "organizer email missing from payload");
});

await test("same phone RSVPing twice gets the same ticket back, not a duplicate", async () => {
  await db.exec("set role service_role");
  const r = (await one(`select public.create_registration($1, $2, 'Tunde B', '+2348031234567', '', '{}', 0, 0) as r`, [freeEvent, freeType])).r;
  assert(r.duplicate === true && r.ticket_token === freeToken, `got ${JSON.stringify(r)}`);
  const n = await one(`select count(*)::int n from public.registrations where event_id = $1`, [freeEvent]);
  assert(n.n === 1, `expected 1 registration, found ${n.n}`);
});

await test("event capacity is enforced", async () => {
  await db.exec("set role service_role");
  await db.query(`select public.create_registration($1, $2, 'Guest Two', '+2348091112222', '', '{}', 0, 0)`, [freeEvent, freeType]);
  await expectError(`select public.create_registration($1, $2, 'Guest Three', '+2348093334444', '', '{}', 0, 0)`, [freeEvent, freeType], "SOLD_OUT");
});

await test("draft events reject registrations", async () => {
  await db.exec("set role service_role");
  await db.query(`update public.events set status = 'draft' where id = $1`, [freeEvent]);
  await expectError(`select public.create_registration($1, $2, 'Late', '+2348095556666', '', '{}', 0, 0)`, [freeEvent, freeType], "EVENT_UNAVAILABLE");
  await db.query(`update public.events set status = 'published' where id = $1`, [freeEvent]);
});

let paidReg;
await test("paid registration stays pending and holds the seat", async () => {
  await db.exec("set role service_role");
  const r = (await one(`select public.create_registration($1, $2, 'Chioma Obi', '+2348021234567', 'chioma@example.com', '{}', 1040000, 40000) as r`, [paidEvent, paidType])).r;
  assert(r.status === "pending" && !r.ticket_token, `got ${JSON.stringify(r)}`);
  paidReg = r.registration_id;
  await db.query(`insert into public.payments (registration_id, tx_ref, amount_kobo) values ($1, 'ARY-test-1', 1040000)`, [paidReg]);
  // quantity is 1, so the pending hold blocks a second buyer
  await expectError(`select public.create_registration($1, $2, 'Second Buyer', '+2348027654321', 'b@example.com', '{}', 1040000, 40000)`, [paidEvent, paidType], "SOLD_OUT");
});

await test("underpayment is rejected", async () => {
  await db.exec("set role service_role");
  await expectError(`select public.record_successful_payment('ARY-test-1', '555', 500000, '{}')`, [], "AMOUNT_MISMATCH");
});

await test("successful payment confirms, and replays (webhook + redirect) are idempotent", async () => {
  await db.exec("set role service_role");
  const a = await one(`select (public.record_successful_payment('ARY-test-1', '555', 1040000, '{}')).token as token`);
  const b = await one(`select (public.record_successful_payment('ARY-test-1', '555', 1040000, '{}')).token as token`);
  assert(a.token && a.token === b.token, "second settlement returned a different ticket");
  const tickets = await one(`select count(*)::int n from public.tickets where registration_id = $1`, [paidReg]);
  assert(tickets.n === 1, `expected 1 ticket, got ${tickets.n}`);
  const outbox = await one(`select count(*)::int n from public.automation_outbox where event_type = 'registration.confirmed' and payload->>'registration_id' = $1`, [paidReg]);
  assert(outbox.n === 1, `expected 1 outbox row, got ${outbox.n}`);
  const p = await one(`select status from public.payments where tx_ref = 'ARY-test-1'`);
  assert(p.status === "successful", "payment not marked successful");
});

await test("unknown tx_ref is reported, not silently accepted", async () => {
  await db.exec("set role service_role");
  await expectError(`select public.record_successful_payment('nope', '1', 100, '{}')`, [], "PAYMENT_NOT_FOUND");
});

await test("owner can check in by short code; second scan is flagged", async () => {
  const code = (await one(`select code from public.tickets where token = $1`, [freeToken])).code;
  await asUser(owner);
  const first = (await one(`select public.check_in($1, $2) as r`, [freeEvent, code.toLowerCase()])).r;
  assert(first.ok && first.already_checked_in === false && first.guest.name === "Tunde Bakare", `first scan: ${JSON.stringify(first)}`);
  const second = (await one(`select public.check_in($1, $2) as r`, [freeEvent, freeToken])).r;
  assert(second.ok && second.already_checked_in === true, `second scan: ${JSON.stringify(second)}`);
});

await test("a ticket from another event is not accepted at this gate", async () => {
  await asUser(owner);
  const r = (await one(`select public.check_in($1, $2) as r`, [paidEvent, freeToken])).r;
  assert(r.ok === false && r.reason === "NOT_FOUND", `got ${JSON.stringify(r)}`);
});

await test("a stranger cannot check guests in", async () => {
  await asUser(stranger);
  await expectError(`select public.check_in($1, $2)`, [freeEvent, freeToken], "FORBIDDEN");
});

await test("members can read their guests; strangers can't", async () => {
  await asUser(owner);
  const mine = await db.query(`select id from public.registrations`);
  assert(mine.rows.length === 3, `owner saw ${mine.rows.length} registrations`);
  await db.exec("reset role");
  await asUser(stranger);
  const theirs = await db.query(`select id from public.registrations`);
  assert(theirs.rows.length === 0, `stranger saw ${theirs.rows.length} registrations`);
});

await test("authenticated users cannot read the outbox", async () => {
  await asUser(owner);
  const r = await db.query(`select id from public.automation_outbox`);
  assert(r.rows.length === 0, "outbox leaked through RLS");
});

await test("claim_outbox leases rows once and backs off", async () => {
  await db.exec("set role service_role");
  const total = (await one(`select count(*)::int n from public.automation_outbox where status = 'pending'`)).n;
  const first = await db.query(`select * from public.claim_outbox(50)`);
  assert(first.rows.length === total && total > 0, `claimed ${first.rows.length} of ${total}`);
  const again = await db.query(`select * from public.claim_outbox(50)`);
  assert(again.rows.length === 0, "rows were claimed twice inside the backoff window");
  // Simulate many failed attempts: the 9th claim marks the row failed
  await db.query(`update public.automation_outbox set attempts = 8, next_attempt_at = now() where id = $1`, [first.rows[0].id]);
  const last = (await one(`select status from public.claim_outbox(1)`)).status;
  assert(last === "failed", `expected failed after max attempts, got ${last}`);
});

// --- Phase 2: reminders and payment nudges ---------------------------------
const countOutbox = async (type, extra = "", params = []) =>
  (await one(`select count(*)::int n from public.automation_outbox where event_type = '${type}' ${extra}`, params)).n;

await test("1-day reminder goes to guests confirmed >2h ago, once", async () => {
  await db.exec("set role service_role");
  // Event starts in 23h: the 1d window (24h..18h before) is open
  await db.query(`update public.events set starts_at = now() + interval '23 hours' where id = $1`, [freeEvent]);
  const regs = await db.query(`select id from public.registrations where event_id = $1 and status = 'confirmed' order by created_at`, [freeEvent]);
  await db.query(`update public.registrations set confirmed_at = now() - interval '3 hours' where id = $1`, [regs.rows[0].id]);
  await db.query(`update public.registrations set confirmed_at = now() - interval '30 minutes' where id = $1`, [regs.rows[1].id]);
  const queued = (await one(`select public.queue_due_reminders() as n`)).n;
  assert(queued === 1, `expected 1 reminder, queued ${queued}`);
  const row = await one(`select payload from public.automation_outbox where event_type = 'event.reminder' order by id desc limit 1`);
  assert(row.payload.reminder === "1d" && row.payload.ticket.token, `bad reminder payload ${JSON.stringify(row.payload)}`);
  const again = (await one(`select public.queue_due_reminders() as n`)).n;
  assert(again === 0, `reminder window ran twice (${again})`);
  const run = await one(`select recipients from public.reminder_runs where event_id = $1 and kind = '1d'`, [freeEvent]);
  assert(run.recipients === 1, "reminder run not recorded");
});

await test("reminders don't fire for windows that aren't open", async () => {
  await db.exec("set role service_role");
  // Tech Summit starts in 10 days: no window is open
  const n = (await one(`select public.queue_due_reminders() as n`)).n;
  assert(n === 0, `unexpected reminders: ${n}`);
});

let nudgeReg;
await test("abandoned checkout older than 1h gets one nudge with a resume token", async () => {
  await db.exec("set role service_role");
  const t2 = (await one(`insert into public.ticket_types (event_id, name, price_kobo) values ($1, 'Regular', 500000) returning id`, [paidEvent])).id;
  nudgeReg = (await one(`select public.create_registration($1, $2, 'Bisi Ade', '+2348051112233', 'bisi@example.com', '{}', 520000, 20000) as r`, [paidEvent, t2])).r.registration_id;
  await db.query(`update public.registrations set created_at = now() - interval '2 hours' where id = $1`, [nudgeReg]);
  const n = (await one(`select public.queue_payment_nudges() as n`)).n;
  assert(n === 1, `expected 1 nudge, got ${n}`);
  const row = await one(`select payload from public.automation_outbox where event_type = 'payment.abandoned' order by id desc limit 1`);
  const token = (await one(`select resume_token from public.registrations where id = $1`, [nudgeReg])).resume_token;
  assert(row.payload.resume_token === token && /^[a-f0-9]{36}$/.test(token), "resume token missing from nudge");
  assert((await one(`select public.queue_payment_nudges() as n`)).n === 0, "guest nudged twice");
});

await test("no nudge if the guest already has a confirmed ticket for the event", async () => {
  await db.exec("set role service_role");
  // Chioma (+2348021234567) paid earlier; an extra abandoned attempt shouldn't nag her
  await db.query(
    `insert into public.registrations (event_id, ticket_type_id, full_name, phone, amount_kobo, created_at)
     values ($1, $2, 'Chioma Obi', '+2348021234567', 1040000, now() - interval '3 hours')`,
    [paidEvent, paidType],
  );
  assert((await one(`select public.queue_payment_nudges() as n`)).n === 0, "paid guest was nudged");
});

// --- Phase 2: credits and blasts --------------------------------------------
await test("credit top-up is credited once, even when settled twice", async () => {
  await db.exec("set role service_role");
  await db.query(`insert into public.payments (org_id, purpose, credits, tx_ref, amount_kobo) values ($1, 'credits', 1000, 'ARY-cr-1', 100000)`, [org.id]);
  await expectError(`select public.record_credit_topup('ARY-cr-1', '9', 50000, '{}')`, [], "AMOUNT_MISMATCH");
  const a = (await one(`select public.record_credit_topup('ARY-cr-1', '9', 100000, '{}') as b`)).b;
  const b = (await one(`select public.record_credit_topup('ARY-cr-1', '9', 100000, '{}') as b`)).b;
  assert(a === 1000 && b === 1000, `balance after replays: ${a}, ${b}`);
});

await test("ticket payments can't be redeemed as credits", async () => {
  await db.exec("set role service_role");
  await expectError(`select public.record_credit_topup('ARY-test-1', '555', 1040000, '{}')`, [], "PAYMENT_NOT_FOUND");
});

await test("SMS cost counts segments, and diacritics force unicode pricing", async () => {
  await db.exec("set role service_role");
  const plain = (await one(`select public.blast_unit_cost('sms', $1) as c`, ["Reminder: the wedding starts at 4pm. See you!"])).c;
  const long = (await one(`select public.blast_unit_cost('sms', $1) as c`, ["x".repeat(200)])).c;
  const yoruba = (await one(`select public.blast_unit_cost('sms', $1) as c`, ["Ẹ ku àbọ̀! Ìgbéyàwó wa bẹ̀rẹ̀ ní agogo mẹ́rin. A dúpẹ́ pé ẹ wá, ẹ jẹ́ ká jọ ṣe ayẹyẹ."])).c;
  const email = (await one(`select public.blast_unit_cost('email', 'anything') as c`)).c;
  assert(plain === 5 && long === 10 && yoruba === 10 && email === 1, `costs: plain ${plain}, long ${long}, yoruba ${yoruba}, email ${email}`);
});

await test("preview and blast respect segments, personalise {name}, and debit credits", async () => {
  await asUser(owner);
  const segment = { status: "confirmed", answer: { label: "Transport", value: "Yes" } };
  const preview = (await one(`select public.preview_blast($1, 'sms', 'Hi {name}, bus leaves 2pm', $2) as p`, [freeEvent, segment])).p;
  assert(preview.recipients === 1 && preview.cost === 5 && preview.balance === 1000, `preview: ${JSON.stringify(preview)}`);
  const res = (await one(`select public.queue_blast($1, 'sms', null, 'Hi {name}, bus leaves 2pm', $2) as r`, [freeEvent, segment])).r;
  assert(res.recipients === 1 && res.balance === 995, `blast: ${JSON.stringify(res)}`);
  await db.exec("reset role");
  const msg = await one(`select payload from public.automation_outbox where event_type = 'blast.message' order by id desc limit 1`);
  assert(msg.payload.text === "Hi Tunde, bus leaves 2pm" && msg.payload.to === "+2348031234567", `message: ${JSON.stringify(msg.payload)}`);
});

await test("email blasts skip guests without email and require a subject", async () => {
  await asUser(owner);
  await expectError(`select public.queue_blast($1, 'email', '', 'Body', '{}')`, [freeEvent], "SUBJECT_REQUIRED");
  // Nobody on the free event gave an email
  await expectError(`select public.queue_blast($1, 'email', 'Hello', 'Body', '{}')`, [freeEvent], "NO_RECIPIENTS");
});

await test("blasts can't overdraw credits", async () => {
  await asUser(owner);
  const big = "x".repeat(2000); // 14 segments × 5 = 70 credits per guest
  await db.exec("reset role");
  await db.query(`insert into public.credit_ledger (org_id, delta, reason) values ($1, -980, 'grant')`, [org.id]);
  await asUser(owner);
  await expectError(`select public.queue_blast($1, 'sms', null, $2, '{}')`, [freeEvent, big], "INSUFFICIENT_CREDITS");
});

await test("strangers can't preview, blast, or read credit balances", async () => {
  await asUser(stranger);
  await expectError(`select public.preview_blast($1, 'sms', 'x', '{}')`, [freeEvent], "FORBIDDEN");
  await expectError(`select public.queue_blast($1, 'sms', null, 'x', '{}')`, [freeEvent], "FORBIDDEN");
  await expectError(`select public.my_credit_balance($1)`, [org.id], "FORBIDDEN");
  await expectError(`select public.credit_balance($1)`, [org.id], "permission denied");
});

// --- Phase 2: payouts -------------------------------------------------------
await test("payout needs a saved bank account", async () => {
  await asUser(owner);
  await expectError(`select public.request_payout($1, 200000)`, [org.id], "NO_PAYOUT_ACCOUNT");
});

await test("only cleared earnings (24h+) can be withdrawn", async () => {
  await db.exec("set role service_role");
  await db.query(
    `insert into public.payout_accounts (org_id, bank_code, bank_name, account_number, account_name) values ($1, '058', 'GTBank', '0123456789', 'ADA OKAFOR')`,
    [org.id],
  );
  // Chioma's ₦10,400 payment (₦10,000 net) was just verified: still clearing
  let bal = (await one(`select public.org_balance($1) as b`, [org.id])).b;
  assert(Number(bal.clearing_kobo) === 1000000 && Number(bal.available_kobo) === 0, `fresh balance ${JSON.stringify(bal)}`);
  await asUser(owner);
  await expectError(`select public.request_payout($1, 200000)`, [org.id], "INSUFFICIENT_BALANCE");
  await db.exec("reset role");
  await db.query(`update public.payments set verified_at = now() - interval '2 days' where tx_ref = 'ARY-test-1'`);
  bal = (await one(`select public.org_balance($1) as b`, [org.id])).b;
  assert(Number(bal.available_kobo) === 1000000, `cleared balance ${JSON.stringify(bal)}`);
});

let payoutId;
await test("owner requests a payout; ops are notified; balance is held", async () => {
  await asUser(owner);
  await expectError(`select public.request_payout($1, 50000)`, [org.id], "BELOW_MINIMUM");
  payoutId = (await one(`select (public.request_payout($1, 600000)).id as id`, [org.id])).id;
  await expectError(`select public.request_payout($1, 500000)`, [org.id], "INSUFFICIENT_BALANCE");
  const bal = (await one(`select public.my_org_balance($1) as b`, [org.id])).b;
  assert(Number(bal.available_kobo) === 400000 && Number(bal.in_progress_kobo) === 600000, `held balance ${JSON.stringify(bal)}`);
  await db.exec("reset role");
  const n = await countOutbox("payout.requested", `and payload->'payout'->>'id' = $1`, [payoutId]);
  assert(n === 1, "payout.requested not queued");
});

await test("marking a payout paid notifies the organizer and stamps processed_at", async () => {
  await db.exec("set role service_role");
  await db.query(`update public.payouts set status = 'paid' where id = $1`, [payoutId]);
  const p = await one(`select processed_at from public.payouts where id = $1`, [payoutId]);
  assert(p.processed_at, "processed_at not set");
  const n = await countOutbox("payout.updated", `and payload->'payout'->>'status' = 'paid'`);
  assert(n === 1, "payout.updated not queued");
  const bal = (await one(`select public.org_balance($1) as b`, [org.id])).b;
  assert(Number(bal.paid_kobo) === 600000 && Number(bal.available_kobo) === 400000, `after paid ${JSON.stringify(bal)}`);
});

await test("strangers can't withdraw or see payout data", async () => {
  await asUser(stranger);
  await expectError(`select public.request_payout($1, 100000)`, [org.id], "FORBIDDEN");
  await expectError(`select public.my_org_balance($1)`, [org.id], "FORBIDDEN");
  const rows = await db.query(`select id from public.payouts`);
  const accts = await db.query(`select org_id from public.payout_accounts`);
  assert(rows.rows.length === 0 && accts.rows.length === 0, "payout data leaked");
});

// --- Registration window ----------------------------------------------------
await test("registration closes after the event ends but stays open for late arrivals", async () => {
  await db.exec("reset role");
  const mk = async (slug, startsAgo, endsAgo) => {
    const id = (await one(
      `insert into public.events (org_id, slug, title, starts_at, ends_at, status) values ($1, $2, $2, now() - $3::interval, ${endsAgo ? "now() - $4::interval" : "null"}, 'published') returning id`,
      endsAgo ? [org.id, slug, startsAgo, endsAgo] : [org.id, slug, startsAgo],
    )).id;
    const tt = (await one(`insert into public.ticket_types (event_id, name) values ($1, 'Regular') returning id`, [id])).id;
    return { id, tt };
  };
  const reg = (e, phone) => db.query(`select public.create_registration($1, $2, 'Late Guest', $3, '', '{}', 0, 0)`, [e.id, e.tt, phone]);
  await db.exec("set role service_role");
  const ongoing = await mk("ongoing-event-ab12", "11 hours"); // no end time: open for 12h after the start
  await reg(ongoing, "+2348060000001");
  const over = await mk("finished-event-cd34", "13 hours");
  await expectError(`select public.create_registration($1, $2, 'Too Late', '+2348060000002', '', '{}', 0, 0)`, [over.id, over.tt], "EVENT_ENDED");
  const explicitEnd = await mk("explicit-end-ef56", "5 hours", "1 hour"); // ended an hour ago
  await expectError(`select public.create_registration($1, $2, 'Too Late', '+2348060000003', '', '{}', 0, 0)`, [explicitEnd.id, explicitEnd.tt], "EVENT_ENDED");
  // A guest who registered while it was open still gets their ticket back afterwards
  await db.exec("reset role");
  const early = await mk("will-end-gh78", "1 hour"); // open now
  await db.exec("set role service_role");
  const first = (await one(`select public.create_registration($1, $2, 'Early Bird', '+2348060000004', '', '{}', 0, 0) as r`, [early.id, early.tt])).r;
  await db.exec("reset role");
  await db.query(`update public.events set starts_at = now() - interval '2 days' where id = $1`, [early.id]);
  await db.exec("set role service_role");
  const again = (await one(`select public.create_registration($1, $2, 'Early Bird', '+2348060000004', '', '{}', 0, 0) as r`, [early.id, early.tt])).r;
  assert(again.duplicate === true && again.ticket_token === first.ticket_token, JSON.stringify(again));
});

// --- Phase 3: gate links ----------------------------------------------------
let gate;
await test("owner creates a gate link that expires 24h after the event window", async () => {
  await asUser(owner);
  const row = await one(`select * from public.create_gate_link($1, 'Main gate')`, [freeEvent]);
  gate = row;
  assert(/^[a-f0-9]{36}$/.test(row.token) && row.label === "Main gate", JSON.stringify(row));
  const ev = await one(`select starts_at, ends_at from public.events where id = $1`, [freeEvent]);
  const expected = new Date(ev.ends_at ?? new Date(new Date(ev.starts_at).getTime() + 12 * 3600e3)).getTime() + 24 * 3600e3;
  assert(Math.abs(new Date(row.expires_at).getTime() - expected) < 5000, `expires_at ${row.expires_at}`);
});

await test("only owners/admins can create, list or revoke gate links", async () => {
  await asUser(stranger);
  await expectError(`select public.create_gate_link($1, 'Evil')`, [freeEvent], "FORBIDDEN");
  await expectError(`select public.revoke_gate_link($1)`, [gate.id], "FORBIDDEN");
  assert((await db.query(`select id from public.gate_links`)).rows.length === 0, "stranger can list gate links");
  await db.exec("reset role");
  await db.exec("set role anon");
  await expectError(`select public.create_gate_link($1, 'x')`, [freeEvent], "permission denied");
  assert((await db.query(`select id from public.gate_links`)).rows.length === 0, "anon can list gate links");
  await asUser(owner);
  assert((await db.query(`select id from public.gate_links`)).rows.length >= 1, "owner can't list their own links");
  await expectError(`select public.create_gate_link($1, '   ')`, [freeEvent], "LABEL_REQUIRED");
});

await test("gate_check_in can't be called by browsers, only by the server", async () => {
  await db.exec("set role anon");
  await expectError(`select public.gate_check_in($1, 'x')`, [gate.token], "permission denied");
  await db.exec("reset role");
  await asUser(owner);
  await expectError(`select public.gate_check_in($1, 'x')`, [gate.token], "permission denied");
  await expectError(`select * from public.gate_link_event($1)`, [gate.token], "permission denied");
});

await test("a gate link checks guests in for its own event only, and flags repeats", async () => {
  await db.exec("set role service_role");
  const ticket = await one(`select t.code, t.token, t.id from public.tickets t join public.registrations r on r.id = t.registration_id where r.phone = '+2348091112222' and t.event_id = $1`, [freeEvent]);
  const first = (await one(`select public.gate_check_in($1, $2) as r`, [gate.token, ticket.code.toLowerCase()])).r;
  assert(first.ok && !first.already_checked_in && first.guest.name === "Guest Two", JSON.stringify(first));
  const second = (await one(`select public.gate_check_in($1, $2) as r`, [gate.token, ticket.token])).r;
  assert(second.ok && second.already_checked_in === true, JSON.stringify(second));
  const via = await one(`select checked_in_via, checked_in_by from public.tickets where id = $1`, [ticket.id]);
  assert(via.checked_in_via === gate.id && via.checked_in_by === null, `provenance ${JSON.stringify(via)}`);
  const used = await one(`select last_used_at from public.gate_links where id = $1`, [gate.id]);
  assert(used.last_used_at, "last_used_at not stamped");
  // A paid-event ticket is not valid at this event's gate
  const other = await one(`select t.token from public.tickets t where t.event_id = $1 limit 1`, [paidEvent]);
  const miss = (await one(`select public.gate_check_in($1, $2) as r`, [gate.token, other.token])).r;
  assert(miss.ok === false && miss.reason === "NOT_FOUND", JSON.stringify(miss));
  await expectError(`select public.gate_check_in('not-a-real-token', $1)`, [ticket.code], "FORBIDDEN");
});

await test("revoked and expired gate links stop working", async () => {
  await asUser(owner);
  const row = await one(`select * from public.create_gate_link($1, 'Side gate')`, [freeEvent]);
  await db.query(`select public.revoke_gate_link($1)`, [row.id]);
  await db.exec("reset role");
  await db.exec("set role service_role");
  await expectError(`select public.gate_check_in($1, 'ARY-AAAAAA')`, [row.token], "FORBIDDEN");
  await db.exec("reset role");
  await asUser(owner);
  const row2 = await one(`select * from public.create_gate_link($1, 'Back gate')`, [freeEvent]);
  await db.exec("reset role");
  await db.query(`update public.gate_links set expires_at = now() - interval '1 minute' where id = $1`, [row2.id]);
  await db.exec("set role service_role");
  await expectError(`select public.gate_check_in($1, 'ARY-AAAAAA')`, [row2.token], "FORBIDDEN");
  // Cancelling the event also kills its links
  await db.exec("reset role");
  await db.query(`update public.events set status = 'cancelled' where id = $1`, [freeEvent]);
  await db.exec("set role service_role");
  await expectError(`select public.gate_check_in($1, 'ARY-AAAAAA')`, [gate.token], "FORBIDDEN");
  await db.exec("reset role");
  await db.query(`update public.events set status = 'published' where id = $1`, [freeEvent]);
});

// --- Offline check-in: roster download and sync ----------------------------
let rosterEvent, rosterGate;
const rosterGuests = [
  ["Ada Eze", "+2348061110001"],
  ["Bola Lawal", "+2348061110002"],
  ["Chidi Nwosu", "+2348061110003"],
];
await test("members can download the guest list; strangers and the public can't", async () => {
  await db.exec("reset role");
  rosterEvent = (await one(`insert into public.events (org_id, slug, title, starts_at, status) values ($1, 'roster-event-ij90', 'Roster Event', now() + interval '2 hours', 'published') returning id`, [org.id])).id;
  const tt = (await one(`insert into public.ticket_types (event_id, name) values ($1, 'Regular') returning id`, [rosterEvent])).id;
  await db.exec("set role service_role");
  for (const [name, phone] of rosterGuests) await db.query(`select public.create_registration($1, $2, $3, $4, '', '{"Transport":"Yes"}', 0, 0)`, [rosterEvent, tt, name, phone]);
  await db.exec("reset role");
  await asUser(owner);
  const roster = (await one(`select public.event_roster($1) as r`, [rosterEvent])).r;
  assert(roster.length === 3 && roster[0].name === "Ada Eze", JSON.stringify(roster).slice(0, 200));
  assert(roster.every((e) => /^ARY-/.test(e.code) && /^[a-f0-9]{36}$/.test(e.token) && e.checked_in_at === null && e.answers.Transport === "Yes"), "entry shape");
  assert(roster[0].phone === "+2348061110001", "organizers get full phone numbers");
  await asUser(stranger);
  await expectError(`select public.event_roster($1)`, [rosterEvent], "FORBIDDEN");
  await db.exec("reset role");
  await db.exec("set role anon");
  await expectError(`select public.event_roster($1)`, [rosterEvent], "permission denied");
  await expectError(`select public.gate_roster('x')`, [], "permission denied");
});

await test("a gate link downloads the same list with masked phones, and only while it's live", async () => {
  await db.exec("reset role");
  await asUser(owner);
  rosterGate = await one(`select * from public.create_gate_link($1, 'Roster gate')`, [rosterEvent]);
  await db.exec("reset role");
  await db.exec("set role service_role");
  const roster = (await one(`select public.gate_roster($1) as r`, [rosterGate.token])).r;
  assert(roster.length === 3 && roster[0].phone === "••••0001" && !JSON.stringify(roster).includes("+2348061110001"), JSON.stringify(roster).slice(0, 250));
  await expectError(`select public.gate_roster('not-a-real-token')`, [], "FORBIDDEN");
  const other = await one(`select token from public.tickets where event_id = $1 limit 1`, [freeEvent]);
  assert(!JSON.stringify(roster).includes(other.token), "another event's tickets leaked into the roster");
});

await test("synced check-ins: first one wins, repeats are reported, unknown tickets are flagged", async () => {
  await db.exec("reset role");
  await asUser(owner);
  const roster = (await one(`select public.event_roster($1) as r`, [rosterEvent])).r;
  const fiveMinAgo = new Date(Date.now() - 5 * 60e3).toISOString();
  const items = [
    { lookup: roster[0].token, at: fiveMinAgo },
    { lookup: roster[1].code.toLowerCase(), at: new Date().toISOString() },
    { lookup: "ARY-NOSUCH", at: fiveMinAgo },
  ];
  const first = (await one(`select public.sync_check_ins($1, $2) as r`, [rosterEvent, JSON.stringify(items)])).r;
  assert(first.map((x) => x.status).join() === "CHECKED_IN,CHECKED_IN,NOT_FOUND", JSON.stringify(first));
  assert(Math.abs(new Date(first[0].checked_in_at).getTime() - new Date(fiveMinAgo).getTime()) < 2000, "the scan time from the device should be kept");
  const again = (await one(`select public.sync_check_ins($1, $2) as r`, [rosterEvent, JSON.stringify(items)])).r;
  assert(again.map((x) => x.status).join() === "ALREADY,ALREADY,NOT_FOUND", JSON.stringify(again));
  assert(again[0].checked_in_at === first[0].checked_in_at, "a repeat must not move the original check-in time");
  const by = await one(`select checked_in_by, checked_in_via from public.tickets where token = $1`, [roster[0].token]);
  assert(by.checked_in_by === owner && by.checked_in_via === null, `provenance ${JSON.stringify(by)}`);
  const after = (await one(`select public.event_roster($1) as r`, [rosterEvent])).r;
  assert(after.filter((e) => e.checked_in_at).length === 2, "roster should now show 2 checked in");
});

await test("device clocks can't write the future or ancient history; bad input is rejected", async () => {
  await db.exec("reset role");
  await asUser(owner);
  const roster = (await one(`select public.event_roster($1) as r`, [rosterEvent])).r;
  const target = roster.find((e) => !e.checked_in_at);
  const future = (await one(`select public.sync_check_ins($1, $2) as r`, [rosterEvent, JSON.stringify([{ lookup: target.token, at: new Date(Date.now() + 3 * 86400e3).toISOString() }])])).r;
  assert(new Date(future[0].checked_in_at).getTime() <= Date.now() + 1000, `future clamp: ${future[0].checked_in_at}`);
  await db.exec("reset role");
  await db.query(`update public.tickets set checked_in_at = null where token = $1`, [target.token]);
  await asUser(owner);
  const ancient = (await one(`select public.sync_check_ins($1, $2) as r`, [rosterEvent, JSON.stringify([{ lookup: target.token, at: "2001-01-01T00:00:00Z" }])])).r;
  assert(Date.now() - new Date(ancient[0].checked_in_at).getTime() < 2 * 86400e3 + 5000, `ancient clamp: ${ancient[0].checked_in_at}`);
  await db.exec("reset role");
  await db.query(`update public.tickets set checked_in_at = null where token = $1`, [target.token]);
  await asUser(owner);
  const junk = (await one(`select public.sync_check_ins($1, $2) as r`, [rosterEvent, JSON.stringify([{ lookup: target.token, at: "not a date" }])])).r;
  assert(junk[0].status === "CHECKED_IN", "an unreadable timestamp falls back to now");
  await expectError(`select public.sync_check_ins($1, $2)`, [rosterEvent, JSON.stringify(Array.from({ length: 501 }, () => ({ lookup: "x", at: null })))], "TOO_MANY_ITEMS");
  await expectError(`select public.sync_check_ins($1, '{"lookup":"x"}')`, [rosterEvent], "BAD_ITEMS");
});

await test("strangers can't sync, and the sync only touches its own event's tickets", async () => {
  await db.exec("reset role");
  await asUser(stranger);
  await expectError(`select public.sync_check_ins($1, '[]')`, [rosterEvent], "FORBIDDEN");
  await db.exec("reset role");
  await asUser(owner);
  const foreign = await db.query(`select token from public.tickets where event_id = $1 and checked_in_at is null limit 1`, [paidEvent]);
  const token = foreign.rows[0]?.token ?? "no-unchecked-paid-ticket";
  const res = (await one(`select public.sync_check_ins($1, $2) as r`, [rosterEvent, JSON.stringify([{ lookup: token, at: null }])])).r;
  assert(res[0].status === "NOT_FOUND", `a ticket from another event matched: ${JSON.stringify(res)}`);
});

await test("gate syncs record the link, and a revoked or expired link can't sync", async () => {
  await db.exec("reset role");
  // the earlier tests checked everyone in; free one ticket for the gate to check in
  await db.query(`update public.tickets set checked_in_at = null, checked_in_by = null where id = (select id from public.tickets where event_id = $1 order by code limit 1)`, [rosterEvent]);
  await db.exec("set role service_role");
  const roster = (await one(`select public.gate_roster($1) as r`, [rosterGate.token])).r;
  const target = roster.find((e) => !e.checked_in_at);
  const res = (await one(`select public.gate_sync_check_ins($1, $2) as r`, [rosterGate.token, JSON.stringify([{ lookup: target.token, at: new Date().toISOString() }])])).r;
  assert(res[0].status === "CHECKED_IN", JSON.stringify(res));
  const by = await one(`select checked_in_by, checked_in_via from public.tickets where token = $1`, [target.token]);
  assert(by.checked_in_via === rosterGate.id && by.checked_in_by === null, `provenance ${JSON.stringify(by)}`);
  await db.exec("reset role");
  await asUser(owner);
  await db.query(`select public.revoke_gate_link($1)`, [rosterGate.id]);
  await db.exec("reset role");
  await db.exec("set role service_role");
  await expectError(`select public.gate_sync_check_ins($1, '[]')`, [rosterGate.token], "FORBIDDEN");
  await expectError(`select public.gate_roster($1)`, [rosterGate.token], "FORBIDDEN");
});

// --- Planning: vendors, budget, tasks ---------------------------------------
let staff, planEvent, vendorId, itemId, taskId, strangerVendor;
await test("owners manage vendors, budget items, payments and tasks", async () => {
  await db.exec("reset role");
  staff = (await one(`insert into auth.users (email) values ('staff@example.com') returning id`)).id;
  await db.query(`insert into public.organization_members (org_id, user_id, role) values ($1, $2, 'staff')`, [org.id, staff]);
  planEvent = (await one(`insert into public.events (org_id, slug, title, starts_at, status) values ($1, 'plan-event-kl12', 'Plan Event', now() + interval '30 days', 'draft') returning id`, [org.id])).id;
  await asUser(owner);
  vendorId = (await one(`insert into public.vendors (org_id, name, category, phone) values ($1, 'Mama Put Catering', 'Catering', '08031234567') returning id`, [org.id])).id;
  itemId = (await one(`insert into public.budget_items (event_id, vendor_id, name, category, estimated_kobo, actual_kobo) values ($1, $2, 'Jollof and small chops', 'Catering', 50000000, 45000000) returning id`, [planEvent, vendorId])).id;
  await db.query(`insert into public.budget_payments (item_id, amount_kobo, note) values ($1, 20000000, 'deposit'), ($1, 10000000, 'second part')`, [itemId]);
  await db.query(`update public.events set budget_kobo = 200000000 where id = $1`, [planEvent]);
  taskId = (await one(`insert into public.tasks (event_id, vendor_id, title, due_on, assignee) values ($1, $2, 'Confirm menu with caterer', current_date + 7, 'Tola') returning id`, [planEvent, vendorId])).id;
  const paid = (await one(`select sum(amount_kobo)::bigint s from public.budget_payments where item_id = $1`, [itemId])).s;
  assert(Number(paid) === 30000000, `paid ${paid}`);
});

await test("staff can see and progress tasks but can't create or delete them, or touch money", async () => {
  await db.exec("reset role");
  await asUser(staff);
  assert((await db.query(`select id from public.tasks`)).rows.length === 1, "staff should see the task");
  await db.query(`update public.tasks set status = 'doing' where id = $1`, [taskId]);
  assert((await one(`select status from public.tasks where id = $1`, [taskId])).status === "doing", "staff couldn't update a task");
  await expectError(`insert into public.tasks (event_id, title) values ($1, 'Sneaky')`, [planEvent], "row-level security");
  const del = await db.query(`delete from public.tasks where id = $1 returning id`, [taskId]);
  assert(del.rows.length === 0, "staff deleted a task");
  assert((await db.query(`select id from public.vendors`)).rows.length === 0, "staff can read vendors");
  assert((await db.query(`select id from public.budget_items`)).rows.length === 0, "staff can read the budget");
  assert((await db.query(`select id from public.budget_payments`)).rows.length === 0, "staff can read payments");
  await expectError(`insert into public.budget_items (event_id, name) values ($1, 'Free money')`, [planEvent], "row-level security");
  await expectError(`insert into public.vendors (org_id, name) values ($1, 'Fake')`, [org.id], "row-level security");
});

await test("strangers see and change nothing", async () => {
  await db.exec("reset role");
  await asUser(stranger);
  for (const t of ["vendors", "budget_items", "budget_payments", "tasks"]) {
    assert((await db.query(`select 1 from public.${t}`)).rows.length === 0, `stranger can read ${t}`);
  }
  await expectError(`insert into public.tasks (event_id, title) values ($1, 'Mine now')`, [planEvent], "row-level security");
  await expectError(`insert into public.budget_items (event_id, name) values ($1, 'x')`, [planEvent], "row-level security");
  const upd = await db.query(`update public.tasks set title = 'hacked' where id = $1 returning id`, [taskId]);
  assert(upd.rows.length === 0, "stranger edited a task");
  const strangerOrg = (await one(`select id from public.organizations where owner_id = $1`, [stranger])).id;
  strangerVendor = (await one(`insert into public.vendors (org_id, name) values ($1, 'Eve Events') returning id`, [strangerOrg])).id;
});

await test("a workspace can't attach another workspace's vendor", async () => {
  await db.exec("reset role");
  await asUser(owner);
  await expectError(`insert into public.budget_items (event_id, vendor_id, name) values ($1, $2, 'Stolen vendor')`, [planEvent, strangerVendor], "row-level security");
  await expectError(`insert into public.tasks (event_id, vendor_id, title) values ($1, $2, 'Stolen vendor')`, [planEvent, strangerVendor], "row-level security");
  await expectError(`update public.tasks set vendor_id = $1 where id = $2`, [strangerVendor, taskId], "row-level security");
});

await test("amounts are validated: no negative costs, no zero or negative payments", async () => {
  await db.exec("reset role");
  await asUser(owner);
  await expectError(`insert into public.budget_items (event_id, name, estimated_kobo) values ($1, 'x', -1)`, [planEvent], "check");
  await expectError(`insert into public.budget_payments (item_id, amount_kobo) values ($1, 0)`, [itemId], "check");
  await expectError(`insert into public.budget_payments (item_id, amount_kobo) values ($1, -500)`, [itemId], "check");
  await expectError(`update public.events set budget_kobo = -1 where id = $1`, [planEvent], "check");
  await expectError(`insert into public.tasks (event_id, title, status) values ($1, 'x', 'finished')`, [planEvent], "check");
});

await test("task completion time is kept by the database", async () => {
  await db.exec("reset role");
  await asUser(owner);
  const first = (await one(`update public.tasks set status = 'done' where id = $1 returning completed_at`, [taskId])).completed_at;
  assert(first, "completed_at not set when done");
  await new Promise((r) => setTimeout(r, 20));
  const again = (await one(`update public.tasks set status = 'done', notes = 'saved again' where id = $1 returning completed_at`, [taskId])).completed_at;
  assert(new Date(again).getTime() === new Date(first).getTime(), "re-saving a done task moved completed_at");
  const reopened = (await one(`update public.tasks set status = 'todo' where id = $1 returning completed_at`, [taskId])).completed_at;
  assert(reopened === null, "completed_at not cleared when reopened");
});

await test("removing a vendor keeps its costs and tasks; removing an event removes its plan", async () => {
  await db.exec("reset role");
  await asUser(owner);
  await db.query(`delete from public.vendors where id = $1`, [vendorId]);
  const item = await one(`select vendor_id from public.budget_items where id = $1`, [itemId]);
  const task = await one(`select vendor_id from public.tasks where id = $1`, [taskId]);
  assert(item.vendor_id === null && task.vendor_id === null, "cost or task disappeared with the vendor");
  await db.query(`delete from public.events where id = $1`, [planEvent]);
  const left = await one(`select (select count(*)::int from public.budget_items where event_id = $1) i, (select count(*)::int from public.budget_payments where item_id = $2) p, (select count(*)::int from public.tasks where event_id = $1) t`, [planEvent, itemId]);
  assert(left.i === 0 && left.p === 0 && left.t === 0, JSON.stringify(left));
});

// --- Team invites -----------------------------------------------------------
let adminUser, joiner, joiner2, lockedUser, staffInvite, adminInvite;
const newUser = async (email) => (await one(`insert into auth.users (email) values ($1) returning id`, [email])).id;
const roleOf = async (org_id, user_id) => (await one(`select role from public.organization_members where org_id = $1 and user_id = $2`, [org_id, user_id]))?.role ?? null;

await test("owners invite admins or staff; admins invite staff only; staff and strangers invite no one", async () => {
  await db.exec("reset role");
  adminUser = await newUser("teamadmin@example.com");
  joiner = await newUser("joiner@example.com");
  joiner2 = await newUser("joiner2@example.com");
  lockedUser = await newUser("Locked@Example.com");
  await db.query(`insert into public.organization_members (org_id, user_id, role) values ($1, $2, 'admin')`, [org.id, adminUser]);
  await asUser(owner);
  staffInvite = await one(`select * from public.create_invite($1, 'staff', 'Kemi, gate lead', null)`, [org.id]);
  adminInvite = await one(`select * from public.create_invite($1, 'admin', 'Co-organizer', null)`, [org.id]);
  assert(/^[a-f0-9]{36}$/.test(staffInvite.token) && staffInvite.role === "staff" && staffInvite.label === "Kemi, gate lead", JSON.stringify(staffInvite));
  const days = (new Date(staffInvite.expires_at) - Date.now()) / 86400e3;
  assert(days > 6.9 && days < 7.1, `expires in ${days} days`);
  await db.exec("reset role");
  await asUser(adminUser);
  await one(`select * from public.create_invite($1, 'staff', 'Admin-made', null)`, [org.id]);
  await expectError(`select public.create_invite($1, 'admin', 'x', null)`, [org.id], "FORBIDDEN");
  await expectError(`select public.create_invite($1, 'owner', 'x', null)`, [org.id], "FORBIDDEN");
  await db.exec("reset role");
  for (const uid of [staff, stranger]) {
    await asUser(uid);
    await expectError(`select public.create_invite($1, 'staff', 'x', null)`, [org.id], "FORBIDDEN");
    await db.exec("reset role");
  }
  await asUser(owner);
  await expectError(`select public.create_invite($1, 'staff', 'x', 'not-an-email')`, [org.id], "EMAIL_INVALID");
});

await test("only owners and admins can read invites and the member list", async () => {
  await db.exec("reset role");
  await asUser(adminUser);
  assert((await db.query(`select id from public.workspace_invites`)).rows.length >= 2, "admin can't see invites");
  const members = (await db.query(`select * from public.workspace_members($1)`, [org.id])).rows;
  assert(members.length >= 3 && members[0].role === "owner" && members.some((m) => m.email === "teamadmin@example.com"), JSON.stringify(members.map((m) => [m.email, m.role])));
  await db.exec("reset role");
  for (const uid of [staff, stranger]) {
    await asUser(uid);
    assert((await db.query(`select id from public.workspace_invites`)).rows.length === 0, "non-admin can read invites");
    await expectError(`select * from public.workspace_members($1)`, [org.id], "FORBIDDEN");
    await db.exec("reset role");
  }
  await db.exec("set role anon");
  await expectError(`select * from public.invite_info($1)`, [staffInvite.token], "permission denied");
  await db.exec("reset role");
  await db.exec("set role service_role");
  const info = (await one(`select * from public.invite_info($1)`, [staffInvite.token]));
  assert(info.status === "valid" && info.org_name && info.role === "staff" && info.email_locked === false, JSON.stringify(info));
  assert((await one(`select count(*)::int n from public.invite_info('nope')`)).n === 0, "unknown token returned a row");
});

await test("accepting an invite makes the person a member with the invited role, once", async () => {
  await db.exec("reset role");
  await asUser(joiner);
  const res = (await one(`select public.accept_invite($1) as r`, [staffInvite.token])).r;
  assert(res.org_id === org.id && res.role === "staff" && res.already_member === false, JSON.stringify(res));
  await db.exec("reset role");
  assert((await roleOf(org.id, joiner)) === "staff", "membership missing");
  const used = await one(`select accepted_by, accepted_at from public.workspace_invites where id = $1`, [staffInvite.id]);
  assert(used.accepted_by === joiner && used.accepted_at, "invite not marked used");
  await asUser(joiner2);
  await expectError(`select public.accept_invite($1)`, [staffInvite.token], "INVITE_INVALID");
  await expectError(`select public.accept_invite('not-a-token')`, [], "INVITE_INVALID");
  await db.exec("reset role");
  await db.exec("set role anon");
  await expectError(`select public.accept_invite($1)`, [adminInvite.token], "permission denied");
});

await test("a new member sees the workspace's tasks but nothing financial", async () => {
  await db.exec("reset role");
  const e = (await one(`insert into public.events (org_id, slug, title, starts_at, status) values ($1, 'team-event-mn34', 'Team Event', now() + interval '20 days', 'draft') returning id`, [org.id])).id;
  await db.query(`insert into public.tasks (event_id, title) values ($1, 'A shared task')`, [e]);
  await db.query(`insert into public.vendors (org_id, name) values ($1, 'Secret vendor')`, [org.id]);
  await asUser(joiner);
  assert((await db.query(`select id from public.tasks where event_id = $1`, [e])).rows.length === 1, "staff can't see tasks");
  assert((await db.query(`select id from public.vendors`)).rows.length === 0, "staff can see vendors");
  for (const t of ["payments", "credit_ledger", "blasts"]) assert((await db.query(`select 1 from public.${t}`)).rows.length === 0, `staff can read ${t}`);
  await expectError(`select public.my_credit_balance($1)`, [org.id], "FORBIDDEN");
  assert((await db.query(`select id from public.registrations`)).rows.length > 0, "staff must still see the guest list");
  await db.exec("reset role");
  await asUser(owner);
  for (const t of ["payments", "credit_ledger", "blasts"]) assert((await db.query(`select 1 from public.${t}`)).rows.length > 0, `owner lost access to ${t}`);
  await db.exec("reset role");
});

await test("an existing member opening another invite doesn't spend it", async () => {
  await db.exec("reset role");
  await asUser(owner);
  const spare = await one(`select * from public.create_invite($1, 'staff', 'Spare', null)`, [org.id]);
  await db.exec("reset role");
  await asUser(joiner);
  const res = (await one(`select public.accept_invite($1) as r`, [spare.token])).r;
  assert(res.already_member === true, JSON.stringify(res));
  await db.exec("reset role");
  assert((await one(`select accepted_at from public.workspace_invites where id = $1`, [spare.id])).accepted_at === null, "the spare invite was consumed");
  assert((await roleOf(org.id, joiner)) === "staff", "role changed");
});

await test("an invite locked to an email only works for that account (any letter case)", async () => {
  await db.exec("reset role");
  await asUser(owner);
  const locked = await one(`select * from public.create_invite($1, 'staff', 'Locked', ' LOCKED@example.com ')`, [org.id]);
  assert(locked.email === "locked@example.com", `stored as ${locked.email}`);
  await db.exec("reset role");
  await asUser(joiner2);
  await expectError(`select public.accept_invite($1)`, [locked.token], "EMAIL_MISMATCH");
  await db.exec("reset role");
  assert((await roleOf(org.id, joiner2)) === null, "wrong account got in");
  await asUser(lockedUser);
  assert((await one(`select public.accept_invite($1) as r`, [locked.token])).r.already_member === false, "right account refused");
  await db.exec("reset role");
  assert((await roleOf(org.id, lockedUser)) === "staff", "locked invite didn't add the member");
});

await test("expired and revoked invites are dead; admins can only revoke staff invites", async () => {
  await db.exec("reset role");
  await asUser(owner);
  const a = await one(`select * from public.create_invite($1, 'staff', 'Will expire', null)`, [org.id]);
  const b = await one(`select * from public.create_invite($1, 'staff', 'Will be revoked', null)`, [org.id]);
  await db.exec("reset role");
  await db.query(`update public.workspace_invites set expires_at = now() - interval '1 minute' where id = $1`, [a.id]);
  await asUser(adminUser);
  await db.query(`select public.revoke_invite($1)`, [b.id]);
  await expectError(`select public.revoke_invite($1)`, [adminInvite.id], "FORBIDDEN");
  await db.exec("reset role");
  await asUser(joiner2);
  await expectError(`select public.accept_invite($1)`, [a.token], "INVITE_INVALID");
  await expectError(`select public.accept_invite($1)`, [b.token], "INVITE_INVALID");
  await db.exec("reset role");
  await db.exec("set role service_role");
  assert((await one(`select status from public.invite_info($1)`, [a.token])).status === "expired" && (await one(`select status from public.invite_info($1)`, [b.token])).status === "revoked", "status labels");
});

await test("who can remove or re-role whom", async () => {
  await db.exec("reset role");
  const strangerOrg = (await one(`select id from public.organizations where owner_id = $1`, [stranger])).id;
  // admins can't remove admins or the owner, and can't remove themselves; owners can't be removed by anyone
  await asUser(adminUser);
  await expectError(`select public.remove_member($1, $2)`, [org.id, owner], "FORBIDDEN");
  await expectError(`select public.remove_member($1, $2)`, [org.id, adminUser], "FORBIDDEN");
  await expectError(`select public.set_member_role($1, $2, 'admin')`, [org.id, joiner], "FORBIDDEN");
  await expectError(`select public.remove_member($1, $2)`, [strangerOrg, stranger], "FORBIDDEN");
  await db.exec("reset role");
  await asUser(owner);
  await expectError(`select public.remove_member($1, $2)`, [org.id, owner], "FORBIDDEN");
  await expectError(`select public.set_member_role($1, $2, 'staff')`, [org.id, owner], "FORBIDDEN");
  await expectError(`select public.set_member_role($1, $2, 'owner')`, [org.id, joiner], "FORBIDDEN");
  await db.exec("reset role");
  // staff and strangers can't remove anyone
  for (const uid of [joiner, stranger]) {
    await asUser(uid);
    await expectError(`select public.remove_member($1, $2)`, [org.id, lockedUser], "FORBIDDEN");
    await db.exec("reset role");
  }
  // an admin removes a staff member; the owner promotes and removes
  await asUser(adminUser);
  await db.query(`select public.remove_member($1, $2)`, [org.id, lockedUser]);
  await db.exec("reset role");
  assert((await roleOf(org.id, lockedUser)) === null, "admin couldn't remove staff");
  await asUser(owner);
  await db.query(`select public.set_member_role($1, $2, 'admin')`, [org.id, joiner]);
  await db.exec("reset role");
  assert((await roleOf(org.id, joiner)) === "admin", "owner couldn't promote");
  await asUser(owner);
  await db.query(`select public.set_member_role($1, $2, 'staff')`, [org.id, joiner]);
  await db.query(`select public.remove_member($1, $2)`, [org.id, adminUser]);
  await db.exec("reset role");
  assert((await roleOf(org.id, adminUser)) === null, "owner couldn't remove an admin");
});

await test("a removed member loses access immediately; members can leave but owners can't", async () => {
  await db.exec("reset role");
  await asUser(adminUser);
  assert((await db.query(`select id from public.tasks`)).rows.length === 0, "removed admin still sees tasks");
  await expectError(`select * from public.workspace_members($1)`, [org.id], "FORBIDDEN");
  await db.exec("reset role");
  await asUser(joiner);
  await db.query(`select public.leave_workspace($1)`, [org.id]);
  await db.exec("reset role");
  assert((await roleOf(org.id, joiner)) === null, "leaving didn't remove the membership");
  await asUser(owner);
  await expectError(`select public.leave_workspace($1)`, [org.id], "OWNER_CANNOT_LEAVE");
  await db.exec("reset role");
  await asUser(stranger);
  await expectError(`select public.leave_workspace($1)`, [org.id], "NOT_A_MEMBER");
});

await test("a workspace can have at most 20 open invites", async () => {
  await db.exec("reset role");
  await asUser(owner);
  const open = (await one(`select count(*)::int n from public.workspace_invites where org_id = $1 and accepted_at is null and revoked_at is null and expires_at > now()`, [org.id])).n;
  for (let i = open; i < 20; i++) await db.query(`select public.create_invite($1, 'staff', 'filler', null)`, [org.id]);
  await expectError(`select public.create_invite($1, 'staff', 'one too many', null)`, [org.id], "TOO_MANY_INVITES");
});

// --- Couple's page, aso-ebi orders, gifts ------------------------------------
let wedEvent, ladiesOpt, capsOpt;
const asService = async () => { await db.exec("reset role"); await db.exec("set role service_role"); };
const payRow = (cols, vals) => db.query(`insert into public.payments (${cols}) values (${vals.map((_, i) => `$${i + 1}`).join(", ")})`, vals);

await test("owners manage the couple's page, programme, photos and aso-ebi options; staff and strangers can't", async () => {
  await db.exec("reset role");
  wedEvent = (await one(`insert into public.events (org_id, slug, title, starts_at, status, fee_mode) values ($1, 'wed-event-op56', 'Tunde & Amaka', now() + interval '40 days', 'published', 'pass') returning id`, [org.id])).id;
  await asUser(owner);
  await db.query(`insert into public.wedding_pages (event_id, couple_names, story, published, aso_ebi_enabled, gifts_enabled) values ($1, 'Tunde & Amaka', 'We met at UNILAG.', true, true, true)`, [wedEvent]);
  await db.query(`insert into public.wedding_schedule (event_id, starts_at, title, place) values ($1, now() + interval '40 days', 'Church service', 'RCCG')`, [wedEvent]);
  await db.query(`insert into public.wedding_photos (event_id, path) values ($1, 'x/y.jpg')`, [wedEvent]);
  ladiesOpt = (await one(`insert into public.aso_ebi_options (event_id, name, price_kobo, quantity) values ($1, 'Ladies lace + gele', 1500000, 2) returning id`, [wedEvent])).id;
  capsOpt = (await one(`insert into public.aso_ebi_options (event_id, name, price_kobo) values ($1, 'Mens cap', 500000) returning id`, [wedEvent])).id;
  await db.exec("reset role");
  for (const uid of [staff, stranger]) {
    await asUser(uid);
    for (const t of ["wedding_pages", "wedding_schedule", "wedding_photos", "aso_ebi_options"]) assert((await db.query(`select 1 from public.${t}`)).rows.length === 0, `${t} readable`);
    await expectError(`insert into public.wedding_schedule (event_id, starts_at, title) values ($1, now(), 'x')`, [wedEvent], "row-level security");
    await expectError(`insert into public.aso_ebi_options (event_id, name, price_kobo) values ($1, 'x', 20000)`, [wedEvent], "row-level security");
    await db.exec("reset role");
  }
  await db.exec("set role anon");
  assert((await db.query(`select 1 from public.wedding_pages`)).rows.length === 0, "anon can read pages through the API");
});

await test("small caps stop pages growing without limit; prices have a floor", async () => {
  await db.exec("reset role");
  await asUser(owner);
  for (let i = 1; i < 12; i++) await db.query(`insert into public.wedding_photos (event_id, path) values ($1, $2)`, [wedEvent, `x/${i}.jpg`]);
  await expectError(`insert into public.wedding_photos (event_id, path) values ($1, 'x/13.jpg')`, [wedEvent], "LIMIT_REACHED");
  await expectError(`insert into public.aso_ebi_options (event_id, name, price_kobo) values ($1, 'cheap', 5000)`, [wedEvent], "check");
  await expectError(`insert into public.wedding_pages (event_id, couple_names) values ($1, 'dup')`, [wedEvent], "duplicate key");
});

await test("aso-ebi orders: the total must match price x quantity (+fee), and stock can't be oversold", async () => {
  await asService();
  const ok = (await one(`select public.create_aso_ebi_order($1, $2, 'Ngozi Eze', '+2348060000001', 'Ngozi@Example.com', 1, 'size 14', 1537500, 37500) as r`, [wedEvent, ladiesOpt])).r;
  assert(/^[a-f0-9]{36}$/.test(ok.receipt_token), JSON.stringify(ok));
  const row = await one(`select email, status, quantity, fee_kobo, option_name from public.aso_ebi_orders where id = $1`, [ok.order_id]);
  assert(row.email === "ngozi@example.com" && row.status === "pending" && Number(row.fee_kobo) === 37500 && row.option_name === "Ladies lace + gele", JSON.stringify(row));
  await expectError(`select public.create_aso_ebi_order($1, $2, 'Tamper', '+2348060000002', 'a@b.co', 1, '', 1500000, 37500)`, [wedEvent, ladiesOpt], "AMOUNT_INVALID"); // fee left out
  await expectError(`select public.create_aso_ebi_order($1, $2, 'Tamper', '+2348060000002', 'a@b.co', 1, '', 100, 0)`, [wedEvent, ladiesOpt], "AMOUNT_INVALID");
  await expectError(`select public.create_aso_ebi_order($1, $2, 'Qty', '+2348060000002', 'a@b.co', 0, '', 0, 0)`, [wedEvent, ladiesOpt], "QUANTITY_INVALID");
  await expectError(`select public.create_aso_ebi_order($1, $2, 'Qty', '+2348060000002', 'a@b.co', 21, '', 0, 0)`, [wedEvent, ladiesOpt], "QUANTITY_INVALID");
  // stock is 2: the first order holds 1, a second of 1 fills it, a third is refused
  await db.query(`select public.create_aso_ebi_order($1, $2, 'Second', '+2348060000003', 'b@b.co', 1, '', 1537500, 37500)`, [wedEvent, ladiesOpt]);
  await expectError(`select public.create_aso_ebi_order($1, $2, 'Third', '+2348060000004', 'c@b.co', 1, '', 1537500, 37500)`, [wedEvent, ladiesOpt], "SOLD_OUT");
  await db.exec("reset role");
  await db.query(`update public.aso_ebi_orders set created_at = now() - interval '2 hours' where option_id = $1`, [ladiesOpt]); // checkout holds expire
  await asService();
  await db.query(`select public.create_aso_ebi_order($1, $2, 'Fourth', '+2348060000005', 'd@b.co', 2, '', 3075000, 75000)`, [wedEvent, ladiesOpt]);
  // unlimited option, quantity 3
  await db.query(`select public.create_aso_ebi_order($1, $2, 'Caps', '+2348060000006', 'e@b.co', 3, '', 1537500, 37500)`, [wedEvent, capsOpt]);
});

await test("aso-ebi and gift buying shuts when the page is unpublished, a feature is off, the option is inactive or the event is over", async () => {
  await db.exec("reset role");
  await asUser(owner);
  const tryOrder = async () => { await asService(); try { await db.query(`select public.create_aso_ebi_order($1, $2, 'Late', '+2348060000009', 'l@b.co', 1, '', 537500, 37500)`, [wedEvent, capsOpt]); return "ok"; } catch (e) { return e.message.replace(/^.*?(ORDERS_CLOSED|OPTION_UNAVAILABLE|EVENT_ENDED).*$/s, "$1"); } finally { await db.exec("reset role"); await asUser(owner); } };
  const tryGift = async () => { await asService(); try { await db.query(`select public.create_gift($1, 'Late', null, 'l@b.co', 1037500, 37500, '', false, false)`, [wedEvent]); return "ok"; } catch (e) { return e.message.includes("GIFTS_CLOSED") ? "GIFTS_CLOSED" : e.message; } finally { await db.exec("reset role"); await asUser(owner); } };
  assert((await tryOrder()) === "ok" && (await tryGift()) === "ok", "baseline should be open");
  await db.query(`update public.wedding_pages set aso_ebi_enabled = false where event_id = $1`, [wedEvent]);
  assert((await tryOrder()) === "ORDERS_CLOSED" && (await tryGift()) === "ok", "aso-ebi switch");
  await db.query(`update public.wedding_pages set aso_ebi_enabled = true, gifts_enabled = false where event_id = $1`, [wedEvent]);
  assert((await tryOrder()) === "ok" && (await tryGift()) === "GIFTS_CLOSED", "gifts switch");
  await db.query(`update public.wedding_pages set gifts_enabled = true, published = false where event_id = $1`, [wedEvent]);
  assert((await tryOrder()) === "ORDERS_CLOSED" && (await tryGift()) === "GIFTS_CLOSED", "unpublished page");
  await db.query(`update public.wedding_pages set published = true where event_id = $1`, [wedEvent]);
  await db.query(`update public.aso_ebi_options set active = false where id = $1`, [capsOpt]);
  assert((await tryOrder()) === "OPTION_UNAVAILABLE", "inactive option");
  await db.query(`update public.aso_ebi_options set active = true where id = $1`, [capsOpt]);
  await db.exec("reset role");
  await db.query(`update public.events set starts_at = now() - interval '13 hours' where id = $1`, [wedEvent]);
  assert((await tryOrder()) === "EVENT_ENDED", "ended event");
  await db.query(`update public.events set starts_at = now() + interval '40 days' where id = $1`, [wedEvent]);
});

await test("gifts: amount limits (₦100 to ₦5,000,000), and who pays the fee decides the arithmetic", async () => {
  await asService();
  const gift = (amount, fee) => db.query(`select public.create_gift($1, 'Uncle Emeka', '+2348070001111', 'emeka@example.com', $2, $3, 'God bless your home', true, false)`, [wedEvent, amount, fee]);
  await gift(5037500 - 37500 + 37500, 37500); // ₦50,375 charged: ₦50,000 gift + ₦375... fee on top ("pass")
  await expectError(`select public.create_gift($1, 'Tiny', null, 'a@b.co', 9999, 0, '', false, false)`, [wedEvent], "AMOUNT_INVALID");
  await expectError(`select public.create_gift($1, 'Huge', null, 'a@b.co', 500000001, 0, '', false, false)`, [wedEvent], "AMOUNT_INVALID");
  await expectError(`select public.create_gift($1, 'Tiny', null, 'a@b.co', 10000, 37500, '', false, false)`, [wedEvent], "AMOUNT_INVALID"); // base would be negative
  await db.query(`select public.create_gift($1, 'Exactly ₦100', null, 'a@b.co', 10000, 0, '', false, false)`, [wedEvent]);
});

let asoTx, giftTx, asoOrder, giftRow;
await test("aso-ebi payments confirm the order once, notify n8n once, and refuse underpayment or the wrong kind of payment", async () => {
  await asService();
  const o = (await one(`select public.create_aso_ebi_order($1, $2, 'Bisi Ade', '+2348060001234', 'bisi@example.com', 2, 'one size 12, one size 14', 1075000, 75000) as r`, [wedEvent, capsOpt])).r;
  asoOrder = o.order_id;
  asoTx = "ARY-ASO-test-1";
  await payRow(["purpose", "aso_ebi_order_id", "tx_ref", "amount_kobo"], ["aso_ebi", asoOrder, asoTx, 1075000]);
  await expectError(`select public.record_aso_ebi_payment($1, '77', 1000, '{}')`, [asoTx], "AMOUNT_MISMATCH");
  await expectError(`select public.record_gift_payment($1, '77', 1075000, '{}')`, [asoTx], "PAYMENT_NOT_FOUND");
  await expectError(`select public.record_successful_payment($1, '77', 1075000, '{}')`, [asoTx], "PAYMENT_NOT_FOUND");
  await expectError(`select public.record_credit_topup($1, '77', 1075000, '{}')`, [asoTx], "PAYMENT_NOT_FOUND");
  const a = (await one(`select public.record_aso_ebi_payment($1, '77', 1075000, '{}') as r`, [asoTx])).r;
  const b = (await one(`select public.record_aso_ebi_payment($1, '77', 1075000, '{}') as r`, [asoTx])).r;
  assert(a.receipt_token === o.receipt_token && b.receipt_token === a.receipt_token && a.slug === "wed-event-op56", JSON.stringify([a, b]));
  const st = await one(`select status, paid_at from public.aso_ebi_orders where id = $1`, [asoOrder]);
  assert(st.status === "paid" && st.paid_at, "order not marked paid");
  const msgs = await db.query(`select payload from public.automation_outbox where event_type = 'aso_ebi.paid' and payload->'order'->>'id' = $1`, [asoOrder]);
  assert(msgs.rows.length === 1, `expected 1 aso_ebi.paid message, got ${msgs.rows.length}`);
  const p = msgs.rows[0].payload;
  assert(p.buyer.email === "bisi@example.com" && p.order.quantity === 2 && p.order.option_name === "Mens cap" && p.order.fee_kobo === 75000 && p.couple === "Tunde & Amaka" && p.organizer.email === "ada@example.com", JSON.stringify(p));
});

await test("gift payments: same guarantees, and the message and anonymity choices travel with the notification", async () => {
  await asService();
  const g = (await one(`select public.create_gift($1, 'Aunty Funmi', '+2348051112222', 'funmi@example.com', 2075000, 75000, 'Congratulations!', true, true) as r`, [wedEvent])).r;
  giftRow = g.gift_id;
  giftTx = "ARY-GIFT-test-1";
  await payRow(["purpose", "gift_id", "tx_ref", "amount_kobo"], ["gift", giftRow, giftTx, 2075000]);
  await expectError(`select public.record_gift_payment($1, '88', 5, '{}')`, [giftTx], "AMOUNT_MISMATCH");
  await expectError(`select public.record_aso_ebi_payment($1, '88', 2075000, '{}')`, [giftTx], "PAYMENT_NOT_FOUND");
  await db.query(`select public.record_gift_payment($1, '88', 2075000, '{}')`, [giftTx]);
  await db.query(`select public.record_gift_payment($1, '88', 2075000, '{}')`, [giftTx]);
  const msgs = await db.query(`select payload from public.automation_outbox where event_type = 'gift.received' and payload->'gift'->>'id' = $1`, [giftRow]);
  assert(msgs.rows.length === 1, `expected 1 gift.received message, got ${msgs.rows.length}`);
  const p = msgs.rows[0].payload;
  assert(p.giver.name === "Aunty Funmi" && p.gift.message === "Congratulations!" && p.gift.anonymous === true && p.gift.fee_kobo === 75000 && p.gift.show_message === true && p.gift.amount_kobo === 2075000 && /^[a-f0-9]{36}$/.test(p.gift.receipt_token), JSON.stringify(p));
});

await test("gift and aso-ebi money joins the workspace balance, net of fees, and clears after 24 hours", async () => {
  await db.exec("reset role");
  const before = (await one(`select public.org_balance($1) as b`, [org.id])).b;
  // Bisi's order: ₦10,750 paid with ₦750 fee; Funmi's gift: ₦20,750 paid with ₦750 fee => ₦10,000 + ₦20,000 net
  assert(Number(before.clearing_kobo) >= 3000000, `clearing should already include 3,000,000: ${JSON.stringify(before)}`);
  const clearingFromThese = (await one(`select coalesce(sum(o.amount_kobo - o.fee_kobo), 0)::bigint s from public.aso_ebi_orders o where o.id = $1`, [asoOrder])).s;
  assert(Number(clearingFromThese) === 1000000, `order net ${clearingFromThese}`);
  await db.query(`update public.payments set verified_at = now() - interval '2 days' where tx_ref in ($1, $2)`, [asoTx, giftTx]);
  const after = (await one(`select public.org_balance($1) as b`, [org.id])).b;
  assert(Number(after.cleared_kobo) - Number(before.cleared_kobo) === 3000000 && Number(before.clearing_kobo) - Number(after.clearing_kobo) === 3000000, `cleared ${before.cleared_kobo} -> ${after.cleared_kobo}`);
});

await test("owners can mark paid fabric as collected; staff and strangers can't; unpaid orders can't be collected", async () => {
  await db.exec("reset role");
  await asUser(owner);
  await db.query(`select public.set_order_collected($1, true)`, [asoOrder]);
  assert((await one(`select collected from public.aso_ebi_orders where id = $1`, [asoOrder])).collected === true, "not collected");
  const unpaid = (await one(`select id from public.aso_ebi_orders where status = 'pending' limit 1`)).id;
  await db.query(`select public.set_order_collected($1, true)`, [unpaid]);
  assert((await one(`select collected from public.aso_ebi_orders where id = $1`, [unpaid])).collected === false, "an unpaid order was marked collected");
  await db.exec("reset role");
  for (const uid of [staff, stranger]) {
    await asUser(uid);
    await expectError(`select public.set_order_collected($1, false)`, [asoOrder], "FORBIDDEN");
    await db.exec("reset role");
  }
});

await test("orders, gifts and their payments are visible to owners and admins only, and can't be edited from the browser", async () => {
  await db.exec("reset role");
  await asUser(owner);
  assert((await db.query(`select id from public.aso_ebi_orders`)).rows.length >= 4 && (await db.query(`select id from public.gifts`)).rows.length >= 3, "owner can't read");
  assert((await db.query(`select id from public.payments where purpose in ('aso_ebi', 'gift')`)).rows.length >= 2, "owner can't read their payments");
  await expectError(`update public.gifts set amount_kobo = 1 where id = $1`, [giftRow], "row-level security").catch(async () => {
    // an UPDATE with no matching policy simply affects 0 rows
    const r = await db.query(`update public.gifts set amount_kobo = 1 where id = $1 returning id`, [giftRow]);
    assert(r.rows.length === 0, "an owner edited a gift amount");
  });
  await expectError(`insert into public.gifts (event_id, giver_name, email, amount_kobo) values ($1, 'Fake', 'f@b.co', 100000)`, [wedEvent], "row-level security");
  await db.exec("reset role");
  for (const uid of [staff, stranger]) {
    await asUser(uid);
    for (const t of ["aso_ebi_orders", "gifts"]) assert((await db.query(`select 1 from public.${t}`)).rows.length === 0, `${t} readable`);
    assert((await db.query(`select 1 from public.payments where purpose in ('aso_ebi', 'gift')`)).rows.length === 0, "wedding payments readable");
    await db.exec("reset role");
  }
  await db.exec("set role anon");
  await expectError(`select public.create_gift($1, 'x', null, 'a@b.co', 100000, 0, '', false, false)`, [wedEvent], "permission denied");
  await expectError(`select public.record_gift_payment('x', 'y', 1, '{}')`, [], "permission denied");
});

await test("deleting the event deletes its page, orders, gifts and their payments", async () => {
  await db.exec("reset role");
  await asUser(owner);
  await db.query(`delete from public.events where id = $1`, [wedEvent]);
  await db.exec("reset role");
  const left = await one(`select (select count(*)::int from public.wedding_pages where event_id = $1) p, (select count(*)::int from public.aso_ebi_orders where event_id = $1) o, (select count(*)::int from public.gifts where event_id = $1) g, (select count(*)::int from public.payments where tx_ref in ($2, $3)) pay`, [wedEvent, asoTx, giftTx]);
  assert(left.p === 0 && left.o === 0 && left.g === 0 && left.pay === 0, JSON.stringify(left));
});

// --- Invite-only events -------------------------------------------------------
let invEvent, invType, invPaidType, invBisi, invFemi, invOther;
const inviteReg = (type, name, phone, token) =>
  db.query(`select public.create_registration($1, $2, $3, $4, 'guest@example.com', '{}', 0, 0, $5) as r`, [invEvent, type, name, phone, token]).then((x) => x.rows[0].r);

await test("invite-only: registering needs a live personal link for this event", async () => {
  await db.exec("reset role");
  invEvent = (await one(`insert into public.events (org_id, slug, title, starts_at, status, invite_only) values ($1, 'private-wedding-zz99', 'Private Wedding', now() + interval '20 days', 'published', true) returning id`, [org.id])).id;
  invType = (await one(`insert into public.ticket_types (event_id, name) values ($1, 'Guest') returning id`, [invEvent])).id;
  invPaidType = (await one(`insert into public.ticket_types (event_id, name, price_kobo) values ($1, 'Table', 500000) returning id`, [invEvent])).id;
  invBisi = await one(`insert into public.invitations (event_id, name, phone, seats) values ($1, 'Aunty Bisi', '+2348030001111', 2) returning id, token`, [invEvent]);
  invFemi = await one(`insert into public.invitations (event_id, name, seats) values ($1, 'Uncle Femi', 1) returning id, token`, [invEvent]);
  invOther = await one(`insert into public.invitations (event_id, name) values ($1, 'Someone else') returning id, token`, [freeEvent]);
  assert(/^[0-9a-f]{24}$/.test(invBisi.token), `token looks guessable: ${invBisi.token}`);
  await expectError(`select public.create_registration($1, $2, 'Crasher', '+2348039999999', '', '{}', 0, 0)`, [invEvent, invType], "INVITE_REQUIRED");
  await expectError(`select public.create_registration($1, $2, 'Crasher', '+2348039999999', '', '{}', 0, 0, 'not-a-token')`, [invEvent, invType], "INVITE_INVALID");
  await expectError(`select public.create_registration($1, $2, 'Crasher', '+2348039999999', '', '{}', 0, 0, $3)`, [invEvent, invType, invOther.token], "INVITE_INVALID");
});

await test("invite-only: the invited phone registers first, plus-ones fill the rest, and a link never goes over", async () => {
  await db.exec("reset role");
  await expectError(`select public.create_registration($1, $2, 'Forwarded', '+2348039999999', '', '{}', 0, 0, $3)`, [invEvent, invType, invBisi.token], "INVITE_PHONE");
  const bisi = await inviteReg(invType, "Bisi Adeyemi", "+2348030001111", invBisi.token);
  assert(bisi.status === "confirmed" && !bisi.duplicate, JSON.stringify(bisi));
  const plusOne = await inviteReg(invType, "Kunle Adeyemi", "+2348030002222", invBisi.token);
  assert(plusOne.status === "confirmed", "plus-one was refused");
  await expectError(`select public.create_registration($1, $2, 'Third', '+2348030003333', '', '{}', 0, 0, $3)`, [invEvent, invType, invBisi.token], "INVITE_FULL");
  const again = await inviteReg(invType, "Bisi Adeyemi", "+2348030001111", invBisi.token);
  assert(again.duplicate === true && again.ticket_token === bisi.ticket_token, "a full link stopped the guest getting their own ticket back");
  const linked = await one(`select count(*)::int n from public.registrations where invitation_id = $1`, [invBisi.id]);
  assert(linked.n === 2, `registrations linked to the invitation: ${linked.n}`);
  assert((await one(`select public.invitation_seats_taken($1) as n`, [invBisi.id])).n === 2, "seat count");
});

await test("invite-only: a link without a phone works for anyone once; an unpaid checkout holds its place; revoking stops new RSVPs only", async () => {
  await db.exec("reset role");
  const pending = await inviteReg(invPaidType, "Femi Ojo", "+2348030004444", invFemi.token);
  assert(pending.status === "pending", JSON.stringify(pending));
  await expectError(`select public.create_registration($1, $2, 'Femi again', '+2348030005555', '', '{}', 0, 0, $3)`, [invEvent, invType, invFemi.token], "INVITE_FULL");
  await db.query(`update public.registrations set created_at = now() - interval '31 minutes' where id = $1`, [pending.registration_id]);
  const femi = await inviteReg(invType, "Femi Ojo", "+2348030004444", invFemi.token);
  assert(femi.status === "confirmed", "an abandoned checkout kept holding the place");
  await db.query(`update public.invitations set revoked_at = now() where id = $1`, [invBisi.id]);
  await expectError(`select public.create_registration($1, $2, 'Bisi', '+2348030001111', '', '{}', 0, 0, $3)`, [invEvent, invType, invBisi.token], "INVITE_INVALID");
  const kept = await one(`select count(*)::int n from public.tickets t join public.registrations r on r.id = t.registration_id where r.invitation_id = $1`, [invBisi.id]);
  assert(kept.n === 2, "revoking an invitation cancelled tickets already issued");
});

await test("invite-only: the event and its invitations stay out of the public API; only owners and admins manage invitations", async () => {
  await db.exec("set role anon");
  assert((await db.query(`select id from public.events where id = $1`, [invEvent])).rows.length === 0, "anon can read an invite-only event (venue, address)");
  assert((await db.query(`select id from public.events where id = $1`, [freeEvent])).rows.length === 1, "anon lost access to a normal published event");
  assert((await db.query(`select id from public.invitations`)).rows.length === 0, "anon can read invitations");
  await expectError(`select public.invitation_seats_taken($1)`, [invBisi.id], "permission denied");
  await db.exec("reset role");
  await asUser(staff);
  assert((await db.query(`select id from public.invitations`)).rows.length === 0, "staff can read invitations");
  assert((await db.query(`select id from public.events where id = $1`, [invEvent])).rows.length === 1, "staff lost access to their own invite-only event");
  await expectError(`insert into public.invitations (event_id, name) values ($1, 'Staff pick')`, [invEvent], "row-level security");
  await db.exec("reset role");
  await asUser(stranger);
  await expectError(`insert into public.invitations (event_id, name) values ($1, 'Gatecrasher')`, [invEvent], "row-level security");
  await db.exec("reset role");
  await asUser(owner);
  assert((await db.query(`select id from public.invitations where event_id = $1`, [invEvent])).rows.length === 2, "owner can't see their invitations");
  await db.query(`insert into public.invitations (event_id, name, seats) values ($1, 'Cousin Tayo', 3)`, [invEvent]);
  await expectError(`insert into public.invitations (event_id, name, seats) values ($1, 'Whole village', 11)`, [invEvent], "check constraint");
  await expectError(`insert into public.invitations (event_id, name, phone) values ($1, 'Bad phone', '0803')`, [invEvent], "check constraint");
});

// --- Ceremonies -----------------------------------------------------------------
let cerEvent, cerType, trad, church, recep, cerAda, cerObi, cerCode;
await test("ceremonies: owners add them, the event's start and end follow them, staff read, strangers see nothing", async () => {
  await db.exec("reset role");
  cerEvent = (await one(`insert into public.events (org_id, slug, title, kind, starts_at, status) values ($1, 'three-part-wedding-ce11', 'Three-part Wedding', 'wedding', now() + interval '40 days', 'published') returning id`, [org.id])).id;
  cerType = (await one(`insert into public.ticket_types (event_id, name) values ($1, 'Guest') returning id`, [cerEvent])).id;
  await asUser(owner);
  trad = (await one(`insert into public.event_ceremonies (event_id, name, starts_at, venue_name) values ($1, 'Traditional', now() + interval '10 days', 'Family compound') returning id`, [cerEvent])).id;
  church = (await one(`insert into public.event_ceremonies (event_id, name, starts_at, ends_at) values ($1, 'Church', now() + interval '11 days', now() + interval '11 days 2 hours') returning id`, [cerEvent])).id;
  recep = (await one(`insert into public.event_ceremonies (event_id, name, starts_at, ends_at, venue_name) values ($1, 'Reception', now() + interval '11 days 4 hours', now() + interval '11 days 9 hours', 'Eko Hotel') returning id`, [cerEvent])).id;
  await db.exec("reset role");
  const t = await one(`select e.starts_at = (select starts_at from public.event_ceremonies where id = $2) as s, e.ends_at = (select ends_at from public.event_ceremonies where id = $3) as e from public.events e where e.id = $1`, [cerEvent, trad, recep]);
  assert(t.s && t.e, `event times didn't follow the ceremonies: ${JSON.stringify(t)}`);
  await asUser(staff);
  assert((await db.query(`select id from public.event_ceremonies where event_id = $1`, [cerEvent])).rows.length === 3, "staff can't see ceremonies (they need them at the gate)");
  await expectError(`insert into public.event_ceremonies (event_id, name, starts_at) values ($1, 'Staff party', now())`, [cerEvent], "row-level security");
  await db.exec("reset role");
  await asUser(stranger);
  assert((await db.query(`select id from public.event_ceremonies where event_id = $1`, [cerEvent])).rows.length === 0, "a stranger can read ceremonies");
  await db.exec("reset role");
  await db.exec("set role anon");
  assert((await db.query(`select 1 from public.event_ceremonies`)).rows.length === 0, "anon can read ceremonies");
});

await test("ceremonies: guests choose which they attend; none named means all; another event's ceremony is refused", async () => {
  await db.exec("reset role");
  const ada = (await one(`select public.create_registration($1, $2, 'Ada Obi', '+2348031110001', '', '{}', 0, 0, null, $3) as r`, [cerEvent, cerType, [trad]])).r;
  cerAda = ada.registration_id;
  cerCode = (await one(`select code from public.tickets where registration_id = $1`, [cerAda])).code;
  const obi = (await one(`select public.create_registration($1, $2, 'Obi Ada', '+2348031110002', '', '{}', 0, 0) as r`, [cerEvent, cerType])).r;
  cerObi = obi.registration_id;
  const chose = async (reg) => (await db.query(`select ceremony_id from public.registration_ceremonies where registration_id = $1`, [reg])).rows.map((r) => r.ceremony_id).sort();
  assert(JSON.stringify(await chose(cerAda)) === JSON.stringify([trad]), "Ada's single choice wasn't kept");
  assert((await chose(cerObi)).length === 3, "no choice should mean every ceremony");
  const otherEvent = (await one(`insert into public.events (org_id, slug, title, starts_at) values ($1, 'other-wedding-ce22', 'Other Wedding', now() + interval '5 days') returning id`, [org.id])).id;
  const otherCer = (await one(`insert into public.event_ceremonies (event_id, name, starts_at) values ($1, 'Elsewhere', now() + interval '5 days') returning id`, [otherEvent])).id;
  await expectError(`select public.create_registration($1, $2, 'Mix', '+2348031110003', '', '{}', 0, 0, null, $3)`, [cerEvent, cerType, [trad, otherCer]], "CEREMONY_INVALID");
  await expectError(`select public.create_registration($1, $2, 'Plain', '+2348031110004', '', '{}', 0, 0, null, $3)`, [freeEvent, freeType, [trad]], "CEREMONY_INVALID");
  await db.query(`delete from public.events where id = $1`, [otherEvent]);
});

await test("ceremonies: the gate checks in per ceremony, refuses guests who didn't choose it, and the ticket records the first", async () => {
  await db.exec("reset role");
  await asUser(staff);
  await expectError(`select public.check_in($1, $2)`, [cerEvent, cerCode], "CEREMONY_REQUIRED");
  const first = (await one(`select public.check_in($1, $2, $3) as r`, [cerEvent, cerCode, trad])).r;
  assert(first.ok && !first.already_checked_in && first.guest.name === "Ada Obi", JSON.stringify(first));
  const again = (await one(`select public.check_in($1, $2, $3) as r`, [cerEvent, cerCode, trad])).r;
  assert(again.ok && again.already_checked_in, "second scan at the same ceremony wasn't reported as already in");
  const wrong = (await one(`select public.check_in($1, $2, $3) as r`, [cerEvent, cerCode, recep])).r;
  assert(!wrong.ok && wrong.reason === "WRONG_CEREMONY" && JSON.stringify(wrong.ceremonies) === '["Traditional"]' && wrong.guest.name === "Ada Obi", JSON.stringify(wrong));
  await db.exec("reset role");
  const tk = await one(`select checked_in_at is not null as yes from public.tickets where registration_id = $1`, [cerAda]);
  assert(tk.yes, "the ticket didn't record the guest's first check-in");
  await asUser(staff);
  await expectError(`select public.check_in($1, $2, $3)`, [cerEvent, cerCode, planEvent], "CEREMONY_INVALID"); // not one of this event's ceremonies
});

await test("ceremonies: offline lists are per ceremony, and queued scans sync per ceremony", async () => {
  await db.exec("reset role");
  await asUser(owner);
  const tradList = (await one(`select public.event_roster($1, $2) as r`, [cerEvent, trad])).r;
  const recepList = (await one(`select public.event_roster($1, $2) as r`, [cerEvent, recep])).r;
  // Every guest is on each ceremony's list, marked with whether they chose it, so an offline gate can still decide
  const allowed = (list) => list.filter((g) => g.allowed).map((g) => g.name);
  assert(tradList.length === 2 && recepList.length === 2 && JSON.stringify(allowed(recepList)) === '["Obi Ada"]', `trad ${tradList.length}, reception allowed ${JSON.stringify(allowed(recepList))}`);
  assert(JSON.stringify(recepList.find((g) => g.name === "Ada Obi").ceremonies) === '["Traditional"]', "list doesn't say which ceremonies a guest chose");
  assert(tradList.find((g) => g.name === "Ada Obi").checked_in_at && !recepList.find((g) => g.name === "Obi Ada").checked_in_at, "check-in times aren't per ceremony");
  await expectError(`select public.event_roster($1)`, [cerEvent], "CEREMONY_REQUIRED");
  const obiToken = (await one(`select token from public.tickets where registration_id = $1`, [cerObi])).token;
  const adaToken = (await one(`select token from public.tickets where registration_id = $1`, [cerAda])).token;
  const items = JSON.stringify([{ lookup: obiToken, at: new Date().toISOString() }, { lookup: adaToken, at: new Date().toISOString() }]);
  const res = (await one(`select public.sync_check_ins($1, $2::jsonb, $3) as r`, [cerEvent, items, recep])).r;
  assert(res[0].status === "CHECKED_IN" && res[1].status === "NOT_FOUND", JSON.stringify(res.map((r) => r.status)));
  const res2 = (await one(`select public.sync_check_ins($1, $2::jsonb, $3) as r`, [cerEvent, items, recep])).r;
  assert(res2[0].status === "ALREADY", "a repeated sync wasn't reported as already");
  // A gate link, created the way the app does (as the owner), scanning for the church service
  await db.exec("reset role");
  await asUser(owner);
  const link = (await one(`select (public.create_gate_link($1, 'Church door')).token as token`, [cerEvent])).token;
  await db.exec("reset role");
  const gate = (await one(`select public.gate_check_in($1, $2, $3) as r`, [link, cerCode, church])).r;
  assert(!gate.ok && gate.reason === "WRONG_CEREMONY", "gate link let a trad-only guest into church");
  const gateRoster = (await one(`select public.gate_roster($1, $2) as r`, [link, church])).r;
  assert(gateRoster.length === 2 && JSON.stringify(gateRoster.filter((g) => g.allowed).map((g) => g.name)) === '["Obi Ada"]' && gateRoster.every((g) => g.phone.startsWith("••••")), "gate roster for church is wrong or unmasked");
});

await test("ceremonies: guests who registered before a ceremony was added count as attending it", async () => {
  await db.exec("reset role");
  await asUser(owner);
  const late = (await one(`insert into public.event_ceremonies (event_id, name, starts_at) values ($1, 'Thanksgiving', now() + interval '12 days') returning id`, [cerEvent])).id;
  await db.exec("reset role");
  const n = (await one(`select count(*)::int n from public.registration_ceremonies where ceremony_id = $1`, [late])).n;
  assert(n === 2, `existing guests enrolled in the new ceremony: ${n}`);
  await db.query(`delete from public.event_ceremonies where id = $1`, [late]);
});

await test("ceremonies: removing one removes its choices and check-ins; the event keeps working", async () => {
  await db.exec("reset role");
  await asUser(owner);
  await db.query(`delete from public.event_ceremonies where id = $1`, [recep]);
  await db.exec("reset role");
  const left = await one(`select (select count(*)::int from public.registration_ceremonies where ceremony_id = $1) c, (select count(*)::int from public.ceremony_check_ins where ceremony_id = $1) k`, [recep]);
  assert(left.c === 0 && left.k === 0, JSON.stringify(left));
  const ev = await one(`select ends_at = (select ends_at from public.event_ceremonies where id = $2) as e from public.events where id = $1`, [cerEvent, church]);
  assert(ev.e, "event end didn't move back to the last remaining ceremony");
});

// --- Ceremony follow-ups ----------------------------------------------------------
let fuEvent, fuType, fuA, fuB, fuOnlyB, fuAll;
await test("invitations can cover only some ceremonies; guests on them can't choose others", async () => {
  await db.exec("reset role");
  fuEvent = (await one(`insert into public.events (org_id, slug, title, kind, starts_at, status, invite_only) values ($1, 'private-two-part-fu33', 'Private Two-part', 'wedding', now() + interval '25 days', 'published', true) returning id`, [org.id])).id;
  fuType = (await one(`insert into public.ticket_types (event_id, name) values ($1, 'Guest') returning id`, [fuEvent])).id;
  fuA = (await one(`insert into public.event_ceremonies (event_id, name, starts_at) values ($1, 'Trad', now() + interval '20 days') returning id`, [fuEvent])).id;
  fuB = (await one(`insert into public.event_ceremonies (event_id, name, starts_at) values ($1, 'Reception', now() + interval '21 days') returning id`, [fuEvent])).id;
  fuOnlyB = await one(`insert into public.invitations (event_id, name, seats, ceremony_ids) values ($1, 'Reception friend', 3, $2) returning id, token`, [fuEvent, [fuB]]);
  fuAll = await one(`insert into public.invitations (event_id, name) values ($1, 'Family') returning id, token`, [fuEvent]);
  const reg = (name, phone, token, cers) => one(`select public.create_registration($1, $2, $3, $4, '', '{}', 0, 0, $5, $6) as r`, [fuEvent, fuType, name, phone, token, cers]).then((x) => x.r);
  const chose = async (r) => (await db.query(`select ceremony_id from public.registration_ceremonies where registration_id = $1`, [r.registration_id])).rows.map((x) => x.ceremony_id);
  const friend = await reg("Friend One", "+2348032220001", fuOnlyB.token, null);
  assert(JSON.stringify(await chose(friend)) === JSON.stringify([fuB]), "a reception-only invitation defaulted to more than the reception");
  await expectError(`select public.create_registration($1, $2, 'Friend Two', '+2348032220002', '', '{}', 0, 0, $3, $4)`, [fuEvent, fuType, fuOnlyB.token, [fuA]], "CEREMONY_INVALID");
  await expectError(`select public.create_registration($1, $2, 'Friend Two', '+2348032220002', '', '{}', 0, 0, $3, $4)`, [fuEvent, fuType, fuOnlyB.token, [fuA, fuB]], "CEREMONY_INVALID");
  const fam = await reg("Family One", "+2348032220003", fuAll.token, null);
  assert((await chose(fam)).length === 2, "an unrestricted invitation should cover every ceremony");
});

await test("a ceremony added later skips guests whose invitation names its ceremonies; removing one updates invitations", async () => {
  await db.exec("reset role");
  const extra = (await one(`insert into public.event_ceremonies (event_id, name, starts_at) values ($1, 'Thanksgiving', now() + interval '22 days') returning id`, [fuEvent])).id;
  const enrolled = (await db.query(`select r.full_name from public.registration_ceremonies rc join public.registrations r on r.id = rc.registration_id where rc.ceremony_id = $1`, [extra])).rows.map((x) => x.full_name);
  assert(JSON.stringify(enrolled) === '["Family One"]', `enrolled in the new ceremony: ${JSON.stringify(enrolled)}`);
  await db.query(`delete from public.event_ceremonies where id = $1`, [fuB]);
  const left = (await one(`select ceremony_ids from public.invitations where id = $1`, [fuOnlyB.id])).ceremony_ids;
  assert(Array.isArray(left) && left.length === 0, `invitation still names a removed ceremony: ${JSON.stringify(left)}`);
  await expectError(`select public.create_registration($1, $2, 'Friend Three', '+2348032220004', '', '{}', 0, 0, $3)`, [fuEvent, fuType, fuOnlyB.token], "INVITE_NO_CEREMONIES");
});

await test("let in anyway: the gate can admit a guest to a ceremony they didn't choose, online or from an offline queue", async () => {
  await db.exec("reset role");
  await asUser(staff);
  const forced = (await one(`select public.check_in($1, $2, $3, true) as r`, [cerEvent, cerCode, church])).r;
  assert(forced.ok && !forced.already_checked_in, JSON.stringify(forced));
  await db.exec("reset role");
  const k = await one(`select override from public.ceremony_check_ins k join public.tickets t on t.id = k.ticket_id where t.code = $1 and k.ceremony_id = $2`, [cerCode, church]);
  assert(k?.override === true, "an override wasn't recorded as one");
  assert((await one(`select count(*)::int n from public.registration_ceremonies where registration_id = $1 and ceremony_id = $2`, [cerAda, church])).n === 1, "a guest let in anyway wasn't added to the ceremony");
  // Offline: a forced scan arriving in a queued batch
  const late = (await one(`insert into public.event_ceremonies (event_id, name, starts_at) values ($1, 'Afterparty', now() + interval '12 days') returning id`, [cerEvent])).id;
  await db.query(`delete from public.registration_ceremonies where ceremony_id = $1 and registration_id = $2`, [late, cerAda]);
  const adaToken = (await one(`select token from public.tickets where registration_id = $1`, [cerAda])).token;
  await asUser(owner);
  const plain = (await one(`select public.sync_check_ins($1, $2::jsonb, $3) as r`, [cerEvent, JSON.stringify([{ lookup: adaToken, at: new Date().toISOString() }]), late])).r;
  const force = (await one(`select public.sync_check_ins($1, $2::jsonb, $3) as r`, [cerEvent, JSON.stringify([{ lookup: adaToken, at: new Date().toISOString(), force: true }]), late])).r;
  assert(plain[0].status === "NOT_FOUND" && force[0].status === "CHECKED_IN", `${plain[0].status} / ${force[0].status}`);
  await db.exec("reset role");
  await db.query(`delete from public.event_ceremonies where id = $1`, [late]);
});

await test("message blasts can target one ceremony's guests, and who has or hasn't arrived there", async () => {
  await db.exec("reset role");
  const count = async (seg) => (await one(`select count(*)::int n from public.blast_recipients($1, 'sms', $2::jsonb)`, [cerEvent, JSON.stringify(seg)])).n;
  assert((await count({})) === 2, "whole event");
  assert((await count({ ceremony_id: trad })) === 2, "trad: both chose it");
  assert((await count({ ceremony_id: church })) === 2, "church: Obi chose it, Ada was let in anyway");
  assert((await count({ ceremony_id: trad, status: "checked_in" })) === 1, "trad: only Ada arrived");
  assert((await count({ ceremony_id: trad, status: "not_checked_in" })) === 1, "trad: Obi hasn't arrived");
});

// --- Seating ----------------------------------------------------------------------
let stEvent, stType, stT1, stT2, stRegs = {}, stCodes = {};
const seatPlan = async (table) => (await db.query(`select a.seat_no, r.full_name from public.seat_assignments a join public.registrations r on r.id = a.registration_id where a.table_id = $1 order by a.seat_no`, [table])).rows.map((x) => `${x.seat_no}:${x.full_name}`).join(",");

await test("seating: owners add tables and seat confirmed guests; seats fill from the lowest; staff read only", async () => {
  await db.exec("reset role");
  stEvent = (await one(`insert into public.events (org_id, slug, title, starts_at, status) values ($1, 'seated-dinner-st44', 'Seated Dinner', now() + interval '15 days', 'published') returning id`, [org.id])).id;
  stType = (await one(`insert into public.ticket_types (event_id, name) values ($1, 'Guest') returning id`, [stEvent])).id;
  let n = 0;
  for (const name of ["Ann", "Ben", "Cal", "Dee", "Eve"]) {
    const r = (await one(`select public.create_registration($1, $2, $3, $4, '', '{}', 0, 0) as r`, [stEvent, stType, name, `+23480444000${n++}0`])).r;
    stRegs[name] = r.registration_id;
    stCodes[name] = (await one(`select code from public.tickets where registration_id = $1`, [r.registration_id])).code;
  }
  await asUser(owner);
  stT1 = (await one(`insert into public.seating_tables (event_id, name, seats, sort) values ($1, 'Table 1', 3, 1) returning id`, [stEvent])).id;
  stT2 = (await one(`insert into public.seating_tables (event_id, name, seats, sort) values ($1, 'Table 2', 2, 2) returning id`, [stEvent])).id;
  await expectError(`insert into public.seating_tables (event_id, name, seats) values ($1, 'table 1', 4)`, [stEvent], "duplicate key");
  await expectError(`insert into public.seating_tables (event_id, name, seats) values ($1, 'Huge', 51)`, [stEvent], "check constraint");
  const seated = (await one(`select public.seat_guests($1, $2) as n`, [stT1, [stRegs.Ann, stRegs.Ben]])).n;
  assert(seated === 2 && (await seatPlan(stT1)) === "1:Ann,2:Ben", await seatPlan(stT1));
  await asUser(staff);
  assert((await db.query(`select 1 from public.seating_tables where event_id = $1`, [stEvent])).rows.length === 2, "staff can't see tables");
  assert((await db.query(`select 1 from public.seat_assignments where table_id = $1`, [stT1])).rows.length === 2, "staff can't see seats");
  await expectError(`select public.seat_guests($1, $2)`, [stT1, [stRegs.Cal]], "FORBIDDEN");
  await expectError(`insert into public.seating_tables (event_id, name, seats) values ($1, 'Staff table', 4)`, [stEvent], "row-level security");
  await db.exec("reset role");
  await asUser(owner);
  await expectError(`insert into public.seat_assignments (table_id, seat_no, registration_id) values ($1, 3, $2)`, [stT1, stRegs.Cal], "row-level security");
  await db.exec("reset role");
  await asUser(stranger);
  await expectError(`select public.seat_guests($1, $2)`, [stT1, [stRegs.Cal]], "FORBIDDEN");
  assert((await db.query(`select 1 from public.seating_tables where event_id = $1`, [stEvent])).rows.length === 0, "a stranger can read tables");
  await db.exec("reset role");
  await db.exec("set role anon");
  assert((await db.query(`select 1 from public.seating_tables`)).rows.length === 0, "anon can read tables");
  await expectError(`select public.auto_seat($1)`, [stEvent], "permission denied");
});

await test("seating: a full table is all-or-nothing; moving and swapping seats work; other events' guests are refused", async () => {
  await db.exec("reset role");
  await asUser(owner);
  await expectError(`select public.seat_guests($1, $2)`, [stT1, [stRegs.Cal, stRegs.Dee]], "TABLE_FULL");
  assert((await seatPlan(stT1)) === "1:Ann,2:Ben", `a failed batch left someone seated: ${await seatPlan(stT1)}`);
  await db.query(`select public.seat_guests($1, $2)`, [stT2, [stRegs.Ben]]);
  assert((await seatPlan(stT1)) === "1:Ann" && (await seatPlan(stT2)) === "1:Ben", "moving a guest left their old seat");
  await db.query(`select public.seat_guests($1, $2)`, [stT2, [stRegs.Cal]]);
  await db.query(`select public.set_seat($1, $2, 2)`, [stT2, stRegs.Ben]);
  assert((await seatPlan(stT2)) === "1:Cal,2:Ben", `swap: ${await seatPlan(stT2)}`);
  await expectError(`select public.set_seat($1, $2, 3)`, [stT2, stRegs.Ben], "SEAT_INVALID");
  await expectError(`select public.set_seat($1, $2, 1)`, [stT2, stRegs.Ann], "GUEST_INVALID");
  await expectError(`update public.seating_tables set seats = 1 where id = $1`, [stT2], "SEATS_IN_USE");
  await expectError(`select public.seat_guests($1, $2)`, [stT1, [cerAda]], "GUEST_INVALID");
  await db.query(`select public.unseat_guest($1, $2)`, [stT2, stRegs.Cal]);
  assert((await seatPlan(stT2)) === "2:Ben", "unseat");
});

await test("seating: the gate and the offline list show the table and seat", async () => {
  await db.exec("reset role");
  await asUser(staff);
  const scan = (await one(`select public.check_in($1, $2) as r`, [stEvent, stCodes.Ben])).r;
  assert(scan.ok && scan.seat?.table === "Table 2" && scan.seat?.seat === 2, JSON.stringify(scan.seat));
  const list = (await one(`select public.event_roster($1) as r`, [stEvent])).r;
  const ann = list.find((g) => g.name === "Ann"), dee = list.find((g) => g.name === "Dee");
  assert(ann.seat?.table === "Table 1" && ann.seat?.seat === 1 && dee.seat === null, JSON.stringify([ann.seat, dee.seat]));
});

await test("seating: auto-seat keeps parties together, splits only when it must, and reports who is left", async () => {
  await db.exec("reset role");
  const ev = (await one(`insert into public.events (org_id, slug, title, starts_at, status, invite_only) values ($1, 'party-seating-ps55', 'Party Seating', now() + interval '15 days', 'published', true) returning id`, [org.id])).id;
  const tt = (await one(`insert into public.ticket_types (event_id, name) values ($1, 'Guest') returning id`, [ev])).id;
  let n = 0;
  const party = async (label, size) => {
    const inv = await one(`insert into public.invitations (event_id, name, seats) values ($1, $2, $3) returning id, token`, [ev, label, size]);
    for (let i = 1; i <= size; i++) await db.query(`select public.create_registration($1, $2, $3, $4, '', '{}', 0, 0, $5)`, [ev, tt, `${label}${i}`, `+23480555${String(1000 + n++)}`, inv.token]);
  };
  await party("Solo", 1);
  await party("Duo", 2);
  await party("Trio", 3);
  await asUser(owner);
  const a = (await one(`insert into public.seating_tables (event_id, name, seats, sort) values ($1, 'A', 3, 1) returning id`, [ev])).id;
  const b = (await one(`insert into public.seating_tables (event_id, name, seats, sort) values ($1, 'B', 2, 2) returning id`, [ev])).id;
  const first = (await one(`select public.auto_seat($1) as r`, [ev])).r;
  assert(first.seated === 5 && first.left === 1, JSON.stringify(first));
  assert((await seatPlan(a)) === "1:Trio1,2:Trio2,3:Trio3", `A: ${await seatPlan(a)}`);
  assert((await seatPlan(b)) === "1:Duo1,2:Duo2", `B: ${await seatPlan(b)}`);
  await db.query(`insert into public.seating_tables (event_id, name, seats, sort) values ($1, 'C', 4, 3)`, [ev]);
  const second = (await one(`select public.auto_seat($1) as r`, [ev])).r;
  assert(second.seated === 1 && second.left === 0, JSON.stringify(second));
  await db.exec("reset role");
  await party("Big", 5);
  await asUser(owner);
  const third = (await one(`select public.auto_seat($1) as r`, [ev])).r;
  assert(third.seated === 3 && third.left === 2, `a party too big for any table should be split: ${JSON.stringify(third)}`);
});

await test("seating per ceremony: only guests attending it, one seat each per ceremony, and tables follow their ceremony", async () => {
  await db.exec("reset role");
  const ev = (await one(`insert into public.events (org_id, slug, title, starts_at, status) values ($1, 'two-hall-wedding-th66', 'Two Halls', now() + interval '15 days', 'published') returning id`, [org.id])).id;
  const tt = (await one(`insert into public.ticket_types (event_id, name) values ($1, 'Guest') returning id`, [ev])).id;
  const reg = (await one(`select public.create_registration($1, $2, 'Gina', '+2348066600001', '', '{}', 0, 0) as r`, [ev, tt])).r.registration_id;
  await asUser(owner);
  // A plan made before the event had ceremonies
  const old = (await one(`insert into public.seating_tables (event_id, name, seats) values ($1, 'Family', 4) returning id`, [ev])).id;
  await db.query(`select public.seat_guests($1, $2)`, [old, [reg]]);
  const x = (await one(`insert into public.event_ceremonies (event_id, name, starts_at) values ($1, 'Trad', now() + interval '14 days') returning id`, [ev])).id;
  const y = (await one(`insert into public.event_ceremonies (event_id, name, starts_at) values ($1, 'Reception', now() + interval '15 days') returning id`, [ev])).id;
  const code = (await one(`select code from public.tickets where registration_id = $1`, [reg])).code;
  const before = (await one(`select public.check_in($1, $2, $3) as r`, [ev, code, x])).r;
  assert(before.seat?.table === "Family", `the whole-event plan should still show: ${JSON.stringify(before.seat)}`);
  const hall = (await one(`insert into public.seating_tables (event_id, ceremony_id, name, seats) values ($1, $2, 'Gold 1', 8) returning id`, [ev, y])).id;
  await db.query(`select public.seat_guests($1, $2)`, [hall, [reg]]);
  assert((await one(`select count(*)::int n from public.seat_assignments where registration_id = $1`, [reg])).n === 2, "one seat per ceremony");
  const atRecep = (await one(`select public.check_in($1, $2, $3) as r`, [ev, code, y])).r;
  assert(atRecep.seat?.table === "Gold 1", `reception seat: ${JSON.stringify(atRecep.seat)}`);
  await db.query(`update public.seating_tables set ceremony_id = $2 where id = $1`, [old, x]);
  assert((await one(`select ceremony_id from public.seat_assignments where table_id = $1`, [old])).ceremony_id === x, "seats didn't follow the moved table");
  const solo = (await one(`insert into public.event_ceremonies (event_id, name, starts_at) values ($1, 'Afterparty', now() + interval '16 days') returning id`, [ev])).id;
  await db.exec("reset role");
  await db.query(`delete from public.registration_ceremonies where registration_id = $1 and ceremony_id = $2`, [reg, solo]);
  await asUser(owner);
  const ap = (await one(`insert into public.seating_tables (event_id, ceremony_id, name, seats) values ($1, $2, 'Lounge', 4) returning id`, [ev, solo])).id;
  await expectError(`select public.seat_guests($1, $2)`, [ap, [reg]], "GUEST_INVALID");
  await expectError(`insert into public.seating_tables (event_id, ceremony_id, name, seats) values ($1, $2, 'Wrong', 4)`, [stEvent, y], "CEREMONY_INVALID");
  await db.query(`delete from public.event_ceremonies where id = $1`, [y]);
  await db.exec("reset role");
  assert((await one(`select count(*)::int n from public.seating_tables where id = $1`, [hall])).n === 0, "removing a ceremony should remove its tables");
});

await test("an organizer who checked in guests, sent a blast and requested a payout can be deleted", async () => {
  await db.exec("reset role");
  // owner has checked a guest in, created a blast, and requested a payout in the tests above
  const refs = await one(`select (select count(*)::int from public.tickets where checked_in_by = $1) c, (select count(*)::int from public.blasts where created_by = $1) b, (select count(*)::int from public.payouts where requested_by = $1) p`, [owner]);
  assert(refs.c > 0 && refs.b > 0 && refs.p > 0, `test setup: ${JSON.stringify(refs)}`);
  await db.query(`delete from auth.users where id = $1`, [owner]);
  assert((await one(`select count(*)::int n from public.organizations where owner_id = $1`, [owner])).n === 0, "workspace survived user deletion");
  assert((await one(`select count(*)::int n from public.events where org_id = $1`, [org.id])).n === 0, "events survived workspace deletion");
});

console.log(`\n${passed} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
