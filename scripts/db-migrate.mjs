// Applies supabase/migrations/*.sql in order to the database in SUPABASE_DB_URL,
// recording each in ariya_meta.migrations so re-runs only apply new files.
// Usage: npm run db:migrate            (apply)
//        npm run db:migrate -- --status (list applied / pending, change nothing)
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import postgres from "postgres";

const url = process.env.SUPABASE_DB_URL;
if (!url) {
  console.error("SUPABASE_DB_URL is not set in .env.local (Supabase → Connect → Session pooler URI).");
  process.exit(1);
}
const statusOnly = process.argv.includes("--status");
const dir = fileURLToPath(new URL("../supabase/migrations/", import.meta.url));
const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();

const sql = postgres(url, { ssl: "require", max: 1, onnotice: () => {} });
try {
  let applied = new Set();
  if (statusOnly) {
    // Read-only: don't create the tracking table just to report
    const [{ t }] = await sql`select to_regclass('ariya_meta.migrations') as t`;
    if (t) applied = new Set((await sql`select name from ariya_meta.migrations`).map((r) => r.name));
  } else {
    await sql`create schema if not exists ariya_meta`;
    await sql`create table if not exists ariya_meta.migrations (name text primary key, applied_at timestamptz not null default now())`;
    applied = new Set((await sql`select name from ariya_meta.migrations`).map((r) => r.name));
  }

  const pending = files.filter((f) => !applied.has(f));
  for (const f of files) console.log(`${applied.has(f) ? "applied" : "pending"}  ${f}`);
  if (statusOnly || !pending.length) {
    console.log(pending.length ? `\n${pending.length} pending (status only, nothing changed)` : "\nDatabase is up to date.");
  } else {
    for (const f of pending) {
      process.stdout.write(`\napplying ${f} … `);
      await sql.begin(async (tx) => {
        await tx.unsafe(readFileSync(dir + f, "utf8"));
        await tx`insert into ariya_meta.migrations (name) values (${f})`;
      });
      console.log("done");
    }
    console.log(`\nApplied ${pending.length} migration(s).`);
  }
} catch (err) {
  console.error(`\nMigration failed (rolled back): ${err.message}`);
  process.exitCode = 1;
} finally {
  await sql.end();
}
