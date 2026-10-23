// Exercises the real Supabase database end to end inside one transaction that is
// always rolled back, so nothing is left behind. Also checks the API keys work.
// Usage: npm run db:smoke
import postgres from "postgres";

const { SUPABASE_DB_URL, NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY } = process.env;
let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`  ${ok ? "ok  " : "FAIL"} ${name}${!ok && detail ? `\n       ${detail}` : ""}`);
  if (!ok) failed++;
};

// 1. API keys (read-only requests)
if (NEXT_PUBLIC_SUPABASE_URL && NEXT_PUBLIC_SUPABASE_ANON_KEY) {
  const anon = await fetch(`${NEXT_PUBLIC_SUPABASE_URL}/rest/v1/events?select=id&limit=1`, { headers: { apikey: NEXT_PUBLIC_SUPABASE_ANON_KEY } });
  check("anon key can read published events", anon.ok, `${anon.status} ${await anon.text()}`);
  const outbox = await fetch(`${NEXT_PUBLIC_SUPABASE_URL}/rest/v1/automation_outbox?select=id&limit=1`, { headers: { apikey: NEXT_PUBLIC_SUPABASE_ANON_KEY } });
  const rows = outbox.ok ? await outbox.json() : [];
  check("anon key cannot read the outbox", !outbox.ok || rows.length === 0);
} else {
  check("NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY set", false);
}
if (NEXT_PUBLIC_SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY) {
  const svc = await fetch(`${NEXT_PUBLIC_SUPABASE_URL}/rest/v1/rpc/credit_balance`, {
    method: "POST",
    // New-style sb_secret_ keys go in apikey only; legacy service_role JWTs also as Bearer
    headers: {
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      ...(SUPABASE_SERVICE_ROLE_KEY.startsWith("sb_") ? {} : { Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}` }),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ p_org: "00000000-0000-0000-0000-000000000000" }),
  });
  check("service role key can call server-only functions", svc.ok, `${svc.status} ${await svc.text()}`);
} else {
  check("SUPABASE_SERVICE_ROLE_KEY set", false);
}

// 2. Flows, rolled back
if (!SUPABASE_DB_URL || !/^postgres(ql)?:\/\//.test(SUPABASE_DB_URL)) {
  console.log("  skip transactional flow test: SUPABASE_DB_URL isn't a postgresql:// connection string");
} else {
  const sql = postgres(SUPABASE_DB_URL, { ssl: "require", max: 1, onnotice: () => {} });
  const ROLLBACK = new Error("rollback");
  try {
    await sql.begin(async (tx) => {
      const [user] = await tx`insert into auth.users (id, email, raw_user_meta_data, aud, role)
        values (gen_random_uuid(), ${`smoke-${Date.now()}@example.com`}, '{"full_name":"Smoke Test"}', 'authenticated', 'authenticated') returning id`;
      const [org] = await tx`select id from public.organizations where owner_id = ${user.id}`;
      check("signup trigger created a workspace", !!org);

      const [ev] = await tx`insert into public.events (org_id, slug, title, starts_at, capacity, status)
        values (${org.id}, ${`smoke-${Date.now()}`}, 'Smoke test', now() + interval '3 days', 10, 'published') returning id`;
      const [tt] = await tx`insert into public.ticket_types (event_id, name) values (${ev.id}, 'Regular') returning id`;
      const [{ r }] = await tx`select public.create_registration(${ev.id}, ${tt.id}, 'Smoke Guest', '+2348030000000', '', '{}', 0, 0) as r`;
      check("free RSVP issues a ticket", r.status === "confirmed" && !!r.ticket_token, JSON.stringify(r));
      const [{ n }] = await tx`select count(*)::int n from public.automation_outbox where event_type = 'registration.confirmed' and payload->>'registration_id' = ${r.registration_id}`;
      check("registration queued for n8n", n === 1);

      await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: user.id, role: "authenticated" })}, true)`;
      await tx`set local role authenticated`;
      const [{ c }] = await tx`select public.check_in(${ev.id}, ${r.ticket_token}) as c`;
      check("organizer can check the guest in", c.ok && c.already_checked_in === false, JSON.stringify(c));
      const [{ b }] = await tx`select public.my_credit_balance(${org.id}) as b`;
      check("organizer can read their credit balance", b === 0);
      throw ROLLBACK;
    });
  } catch (err) {
    if (err !== ROLLBACK) check("database flow", false, err.message);
  } finally {
    await sql.end();
  }
}

console.log(failed ? `\n${failed} check(s) failed` : "\nAll checks passed. Nothing was left in the database.");
process.exitCode = failed ? 1 : 0;
