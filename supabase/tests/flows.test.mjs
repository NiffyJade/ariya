// Runs ariya/supabase/migrations/0001_init.sql against PGlite with a stubbed Supabase
// auth schema, then exercises the registration, payment, check-in and outbox flows.
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";

const migrationPath = process.argv[2] ?? new URL("../migrations/0001_init.sql", import.meta.url);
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

await db.exec(readFileSync(migrationPath, "utf8"));

// Supabase's default grants (RLS does the real restricting)
await db.exec(`
  grant usage on schema public, extensions to anon, authenticated, service_role;
  grant all on all tables in schema public to anon, authenticated, service_role;
  grant all on all sequences in schema public to anon, authenticated, service_role;
`);
console.log("migration applied\n");

// --- Fixtures ---------------------------------------------------------------
const owner = (await one(`insert into auth.users (email, raw_user_meta_data) values ('ada@example.com', '{"full_name":"Ada"}') returning id`)).id;
const stranger = (await one(`insert into auth.users (email) values ('eve@example.com') returning id`)).id;
const org = await one(`select o.id, o.name from public.organizations o where owner_id = $1`, [owner]);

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

console.log(`\n${passed} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
