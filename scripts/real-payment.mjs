// One real Flutterwave TEST-mode payment through the deployed site: a guest buys a ₦5,000 VIP
// ticket, pays with Flutterwave's sandbox card on their real hosted checkout, and we check what
// the app did. Needs FLW_SECRET_KEY (a FLWSECK_TEST- key) set on the deployment.
//
//   npm run test:real-payment                 pay and let the redirect bring the guest back
//   BLOCK_REDIRECT=1 npm run test:real-payment  block the redirect so ONLY Flutterwave's webhook
//                                              can confirm the payment (tests the webhook setup)
//   EXPLORE=1 npm run test:real-payment       stop at Flutterwave's page and dump what's on it
//
// Creates a throwaway organizer + event and deletes them afterwards.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import puppeteer from "puppeteer-core";

const APP = process.env.E2E_APP_URL ?? "https://ariya-pied.vercel.app";
const SB = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SECRET = process.env.SUPABASE_SERVICE_ROLE_KEY;
const BLOCK = !!process.env.BLOCK_REDIRECT;
const EXPLORE = !!process.env.EXPLORE;
const BROWSER = [process.env.BROWSER_PATH, "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/google-chrome", "/usr/bin/chromium"].find((p) => p && existsSync(p));
if (!BROWSER) throw new Error("No Edge/Chrome found. Set BROWSER_PATH.");
const shots = fileURLToPath(new URL("../.e2e-output/", import.meta.url));
mkdirSync(shots, { recursive: true });

const stamp = Date.now();
const email = `ariya-e2e-real-${stamp}@example.com`;
const sql = postgres(process.env.SUPABASE_DB_URL, { ssl: "require", max: 1 });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const adminHeaders = { apikey: SECRET, "Content-Type": "application/json" };
const log = (...a) => console.log("  ", ...a);

class Done extends Error {} // normal early exit (explore mode)
let userId, eventId, browser;
try {
  const created = await fetch(`${SB}/auth/v1/admin/users`, { method: "POST", headers: adminHeaders, body: JSON.stringify({ email, password: `E2e-${stamp}-Pw!`, email_confirm: true, user_metadata: { full_name: "Real Payment Tester" } }) });
  userId = (await created.json()).id;
  const [org] = await sql`select id from public.organizations where owner_id = ${userId}`;
  const slug = `real-pay-${stamp}`;
  [{ id: eventId }] = await sql`insert into public.events (org_id, slug, title, starts_at, status, fee_mode) values (${org.id}, ${slug}, 'Real Payment Test', now() + interval '10 days', 'published', 'pass') returning id`;
  await sql`insert into public.ticket_types (event_id, name, price_kobo, sort) values (${eventId}, 'VIP', 500000, 0)`;

  const port = 9950 + Math.floor(Math.random() * 40);
  spawn(BROWSER, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${tmpdir()}/ariya-real-pay-${stamp}`, "--no-first-run", "--disable-gpu", "--disable-extensions", "about:blank"], { stdio: "ignore", detached: true }).unref();
  for (let i = 0; i < 40 && !browser; i++) {
    await sleep(500);
    browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${port}` }).catch(() => undefined);
  }
  if (!browser) throw new Error("could not attach to the browser");

  const page = await (await browser.createBrowserContext()).newPage();
  await page.setViewport({ width: 1100, height: 900 });
  if (BLOCK) {
    await page.setRequestInterception(true);
    page.on("request", (req) => {
      if (req.url().includes("/api/payments/flutterwave/callback")) {
        log("blocked the redirect back to the app:", req.url().slice(0, 120));
        req.abort();
      } else req.continue();
    });
  }

  await page.goto(`${APP}/e/${slug}`, { waitUntil: "networkidle2" });
  await page.type("#fullName", "Real Payer");
  await page.type("#phone", "0803 555 0001");
  await page.type("#email", "real.payer@example.com");
  log("button says:", await page.$eval('form button[type="submit"]', (b) => b.innerText));
  await page.evaluate(() => document.querySelector('form button[type="submit"]').click());
  await page.waitForFunction(() => location.hostname.includes("flutterwave"), { timeout: 60000 });
  log("reached Flutterwave's hosted checkout:", page.url());
  await sleep(6000);
  await page.screenshot({ path: shots + "flw-1-checkout.png", fullPage: true });
  const checkoutFrame = () => page.frames().find((f) => f.url().includes("checkout-v3-ui"));
  const dump = async (label) => {
    const target = checkoutFrame() ?? page;
    const info = await target.evaluate(() => ({
      text: document.body.innerText.replace(/\n+/g, " | ").slice(0, 700),
      inputs: [...document.querySelectorAll("input,select,button")].map((e) => `${e.tagName.toLowerCase()}[${e.type ?? ""}] id=${e.id} name=${e.name} ph=${e.placeholder ?? ""} text=${(e.innerText ?? "").slice(0, 30)}`).slice(0, 25),
      iframes: [...document.querySelectorAll("iframe")].map((f) => f.src.slice(0, 100)),
    }));
    console.log(`\n--- ${label}\ntext: ${info.text}\nfields:\n  ${info.inputs.join("\n  ")}\niframes: ${info.iframes.join(", ") || "none"}`);
  };
  if (EXPLORE) await dump("Flutterwave page");

  const clickText = async (text) => {
    const target = checkoutFrame() ?? page;
    return target.evaluate((t) => {
      const b = [...document.querySelectorAll("button")].find((x) => x.innerText.trim().startsWith(t));
      if (b) b.click();
      return !!b;
    }, text);
  };
  if (EXPLORE) {
    log("clicked 'Pay NGN':", await clickText("Pay NGN"));
    await sleep(3000);
    await dump("after Pay");
    throw new Done();
  }

  // ---- Pay with the sandbox's simulated bank transfer ----
  const results = [];
  const check = (name, ok, detail = "") => {
    results.push(ok);
    console.log(`  ${ok ? "ok  " : "FAIL"} ${name}${!ok && detail ? `
       ${String(detail).slice(0, 400)}` : ""}`);
  };
  const frameText = () => (checkoutFrame() ?? page).evaluate(() => document.body.innerText);
  check("Flutterwave's checkout shows NGN 5,200 (₦5,000 ticket + ₦200 booking fee)", /NGN\s*5,200/.test(await frameText()), (await frameText()).slice(0, 200));
  await clickText("Pay NGN");
  await sleep(3000);
  const transferText = await frameText();
  check("sandbox offers a mock bank account for the transfer", /ACCOUNT NUMBER/i.test(transferText) && /Mock Bank/.test(transferText), transferText.slice(0, 300));
  await page.screenshot({ path: shots + "flw-2-transfer.png", fullPage: true });
  await clickText("I have made this bank transfer");
  log(BLOCK ? "paid; the redirect back to the app is blocked, so only the webhook can confirm it" : "paid; waiting to be sent back to the app…");

  const regs = () => sql`select r.id, r.status, r.amount_kobo, r.fee_kobo, (select token from public.tickets t where t.registration_id = r.id) token from public.registrations r where r.event_id = ${eventId}`;
  const pay = () => sql`select tx_ref, status, amount_kobo, provider_tx_id from public.payments p where p.registration_id in (select id from public.registrations where event_id = ${eventId})`;

  if (!BLOCK) {
    const back = await page.waitForFunction(() => location.hostname !== "" && !location.hostname.includes("flutterwave") && (location.pathname.startsWith("/t/") || location.search.includes("payment=")), { timeout: 120000 }).then(() => true, () => false);
    await sleep(1500);
    const landed = new URL(page.url());
    check("Flutterwave sent the guest back to the live site's ticket page", back && landed.pathname.startsWith("/t/"), page.url());
    const t = back ? await page.evaluate(() => document.body.innerText) : "";
    check("ticket page shows the guest, ₦5,200 and a code", /Real Payer/.test(t) && /₦5,200/.test(t) && /ARY-/.test(t), t.slice(0, 200));
    await page.screenshot({ path: shots + "flw-3-ticket.png", fullPage: true });
  } else {
    let done = false;
    for (let i = 0; i < 40 && !done; i++) {
      await sleep(3000);
      done = (await regs())[0]?.status === "confirmed";
    }
    check("the WEBHOOK alone confirmed the payment (redirect was blocked)", done, "no confirmation within 2 minutes: check the webhook URL and secret hash in Flutterwave's dashboard (Settings → Webhooks)");
  }

  const [reg] = await regs();
  const [payment] = await pay();
  check("registration is confirmed with the right amounts", reg?.status === "confirmed" && Number(reg.amount_kobo) === 520000 && Number(reg.fee_kobo) === 20000 && !!reg.token, JSON.stringify(reg));
  check("payment recorded as successful with Flutterwave's transaction id", payment?.status === "successful" && /^\d+$/.test(payment.provider_tx_id ?? ""), JSON.stringify(payment));
  let rows = [];
  for (let i = 0; i < 15; i++) {
    rows = await sql`select status from public.automation_outbox where event_type = 'registration.confirmed' and payload->>'registration_id' = ${reg.id}`;
    if (rows.length === 1 && rows[0].status === "sent") break;
    await sleep(2000);
  }
  check("exactly one ticket message was queued and delivered to n8n", rows.length === 1 && rows[0].status === "sent", JSON.stringify(rows));
  console.log(`
${results.filter(Boolean).length} passed, ${results.filter((r) => !r).length} failed`);
  process.exitCode = results.every(Boolean) ? 0 : 1;
} catch (err) {
  if (!(err instanceof Done)) {
    console.log("\nstopped:", err.message);
    process.exitCode = 1;
    const open = await browser?.pages().catch(() => []);
    for (const [i, p] of (open ?? []).entries()) if (p.url() !== "about:blank") await p.screenshot({ path: shots + `real-failure-${i}.png`, fullPage: true }).catch(() => {});
  }
} finally {
  await browser?.close().catch(() => {});
  if (eventId) await sql`delete from public.automation_outbox where payload->'event'->>'id' = ${eventId} or payload->'organizer'->>'email' = ${email}`;
  if (userId) {
    await fetch(`${SB}/auth/v1/admin/users/${userId}`, { method: "DELETE", headers: adminHeaders });
    const [left] = await sql`select (select count(*)::int from auth.users where id = ${userId}) users, (select count(*)::int from public.events where id = ${eventId ?? "00000000-0000-0000-0000-000000000000"}) events`;
    console.log("cleanup:", JSON.stringify(left));
  }
  await sql.end();
}
