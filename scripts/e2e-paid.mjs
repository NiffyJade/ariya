// End-to-end test of everything that touches money, using a local fake Flutterwave
// (scripts/flw-mock.mjs) and the Supabase project in .env.local.
//
//   1. Start the app pointed at the fake:
//        FLW_API_BASE=http://localhost:4010 FLW_SECRET_KEY=test-key npm run dev
//   2. npm run test:e2e:paid
//
// It starts the fake itself, creates a throwaway organizer and event, and deletes them at the end.
// This proves Ariya's side of the integration. It can't prove the real Flutterwave API matches
// the fake, so run one real test-mode payment before launch.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import puppeteer from "puppeteer-core";
import { startMock } from "./flw-mock.mjs";

const APP = process.env.E2E_APP_URL ?? "http://localhost:3000";
const MOCK_PORT = 4010;
const SB = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SECRET = process.env.SUPABASE_SERVICE_ROLE_KEY;
const BROWSER = [process.env.BROWSER_PATH, "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/google-chrome", "/usr/bin/chromium", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find((p) => p && existsSync(p));
if (!BROWSER) throw new Error("No Edge/Chrome found. Set BROWSER_PATH.");
const shots = fileURLToPath(new URL("../.e2e-output/", import.meta.url));
mkdirSync(shots, { recursive: true });

const stamp = Date.now();
const email = `ariya-e2e-paid-${stamp}@example.com`;
const password = `E2e-${stamp}-Pw!`;
const sql = postgres(process.env.SUPABASE_DB_URL, { ssl: "require", max: 1 });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const adminHeaders = { apikey: SECRET, "Content-Type": "application/json" };
const text = (page) => page.evaluate(() => document.body.innerText);

let passed = 0;
const failures = [];
function step(name, ok, detail = "") {
  console.log(`  ${ok ? "ok  " : "FAIL"} ${name}${!ok && detail ? `\n       ${String(detail).slice(0, 400)}` : ""}`);
  if (ok) passed++;
  else failures.push(name);
}

const mock = await startMock(MOCK_PORT);
let userId, eventId, browser, mockUsed = false;
try {
  // ---------- Setup: organizer, published event (inserted directly), browser ----------
  const created = await fetch(`${SB}/auth/v1/admin/users`, { method: "POST", headers: adminHeaders, body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { full_name: "Paid Tester" } }) });
  userId = (await created.json()).id;
  const [org] = await sql`select id from public.organizations where owner_id = ${userId}`;
  const slug = `paid-e2e-${stamp}`;
  [{ id: eventId }] = await sql`insert into public.events (org_id, slug, title, starts_at, status, fee_mode) values (${org.id}, ${slug}, 'Paid E2E Gala', now() + interval '10 days', 'published', 'pass') returning id`;
  await sql`insert into public.ticket_types (event_id, name, price_kobo, sort) values (${eventId}, 'Regular', 0, 0), (${eventId}, 'VIP', 500000, 1)`;
  step("setup: organizer and published event with a ₦5,000 VIP ticket", !!org && !!eventId);

  const port = 9800 + Math.floor(Math.random() * 150);
  spawn(BROWSER, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${tmpdir()}/ariya-e2e-paid-${stamp}`, "--no-first-run", "--disable-gpu", "--disable-extensions", "about:blank"], { stdio: "ignore", detached: true }).unref();
  for (let i = 0; i < 40 && !browser; i++) {
    await sleep(500);
    browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${port}` }).catch(() => undefined);
  }
  if (!browser) throw new Error("could not attach to the browser");

  const newGuest = async () => {
    const ctx = await browser.createBrowserContext();
    const page = await ctx.newPage();
    await page.setViewport({ width: 390, height: 844, isMobile: true });
    return page;
  };
  const settled = (page) =>
    page.waitForFunction(
      (appOrigin) => (location.origin === appOrigin && (location.pathname.startsWith("/t/") || location.search.includes("payment="))) || document.body?.innerText.includes("guest never came back"),
      { timeout: 60000 },
      new URL(APP).origin,
    );
  // Fill the registration form for VIP and submit; resolves once the browser has landed somewhere final
  async function buyVip(page, { name, phone, mail, wait = true }) {
    await page.goto(`${APP}/e/${slug}`, { waitUntil: "networkidle2" });
    const radios = await page.$$('input[name="ticketTypeId"]');
    const labels = await page.$$eval('input[name="ticketTypeId"]', (els) => els.map((e) => e.closest("label").innerText));
    await radios[labels.findIndex((l) => l.includes("VIP"))].click();
    await page.type("#fullName", name);
    await page.type("#phone", phone);
    await page.type("#email", mail);
    const preview = await text(page);
    await page.evaluate(() => document.querySelector('form button[type="submit"]').click());
    if (wait) await settled(page);
    return preview;
  }
  const regBy = async (phone) => (await sql`select r.id, r.status, r.amount_kobo, r.fee_kobo, r.created_at, (select count(*)::int from public.tickets t where t.registration_id = r.id) tickets, (select token from public.tickets t where t.registration_id = r.id) token from public.registrations r where r.event_id = ${eventId} and r.phone = ${phone} order by r.created_at desc limit 1`)[0];
  const payFor = async (regId) => (await sql`select tx_ref, status, amount_kobo, provider_tx_id from public.payments where registration_id = ${regId} order by created_at desc limit 1`)[0];
  const outboxCount = async (type, regId) => (await sql`select count(*)::int n from public.automation_outbox where event_type = ${type} and payload->>'registration_id' = ${regId}`)[0].n;
  const hook = (body, hash) => fetch(`${APP}/api/webhooks/flutterwave`, { method: "POST", headers: { "Content-Type": "application/json", ...(hash ? { "verif-hash": hash } : {}) }, body: JSON.stringify(body) });

  // ---------- 1. Successful payment ----------
  mock.setMode("success");
  const g1 = await newGuest();
  const preview = await buyVip(g1, { name: "Chinedu Okeke", phone: "0803 111 0001", mail: "chinedu@example.com" });
  mockUsed = mock.payments.size > 0;
  if (!mockUsed) throw new Error("the app never called the fake Flutterwave. Start the dev server with FLW_API_BASE=http://localhost:" + MOCK_PORT + " FLW_SECRET_KEY=test-key");
  step("guest sees the fee and total before paying (₦5,000 + ₦200 = ₦5,200)", /Booking fee[\s\S]*₦200/.test(preview) && /Total[\s\S]*₦5,200/.test(preview) && /Pay ₦5,200/.test(preview), preview.slice(-300));
  const t1 = await text(g1);
  const reg1 = await regBy("+2348031110001");
  const pay1 = await payFor(reg1.id);
  step("paid checkout lands on the ticket page showing ₦5,200", g1.url().includes("/t/") && /₦5,200/.test(t1) && /ARY-/.test(t1), `${g1.url()} ${t1.slice(0, 200)}`);
  step("registration confirmed with fee recorded; payment successful", reg1.status === "confirmed" && Number(reg1.amount_kobo) === 520000 && Number(reg1.fee_kobo) === 20000 && pay1.status === "successful" && reg1.tickets === 1, JSON.stringify({ reg1, pay1 }));
  step("fake Flutterwave was asked to charge exactly 5200.00 NGN", [...mock.payments.values()].some((p) => p.amount === 5200 && p.currency === "NGN"), JSON.stringify([...mock.payments.values()].map((p) => [p.amount, p.currency])));

  // ---------- 2. Replays ----------
  const tx1 = [...mock.payments.values()].find((p) => p.tx_ref === pay1.tx_ref);
  const replay = await g1.goto(`${APP}/api/payments/flutterwave/callback?status=successful&tx_ref=${tx1.tx_ref}&transaction_id=${tx1.id}`, { waitUntil: "networkidle2" });
  step("replaying the payment redirect returns the same ticket", g1.url().split("?")[0].endsWith(reg1.token) && replay.status() === 200, g1.url());
  const wrongHash = await hook({ event: "charge.completed", data: { id: tx1.id, tx_ref: tx1.tx_ref } }, "not-the-hash");
  const noHash = await hook({ event: "charge.completed", data: { id: tx1.id, tx_ref: tx1.tx_ref } });
  const goodHook = await hook({ event: "charge.completed", data: { id: tx1.id, tx_ref: tx1.tx_ref } }, process.env.FLW_WEBHOOK_HASH);
  const otherEvent = await hook({ event: "transfer.completed", data: { id: 1, tx_ref: "x" } }, process.env.FLW_WEBHOOK_HASH);
  step("webhook rejects a wrong or missing signature (401)", wrongHash.status === 401 && noHash.status === 401, `${wrongHash.status} ${noHash.status}`);
  step("a replayed webhook is accepted but changes nothing", goodHook.status === 200 && otherEvent.status === 200, `${goodHook.status} ${otherEvent.status}`);
  const after1 = await regBy("+2348031110001");
  step("after redirect + webhook replays: still exactly 1 ticket and 1 n8n message", after1.tickets === 1 && (await outboxCount("registration.confirmed", reg1.id)) === 1, JSON.stringify(after1));

  // ---------- 3. Guest closes the tab; only the webhook arrives ----------
  mock.setMode("abandon");
  const g2 = await newGuest();
  await buyVip(g2, { name: "Bisi Adeyemi", phone: "0813 111 0002", mail: "bisi@example.com" });
  let reg2 = await regBy("+2348131110002");
  step("guest who never returns stays pending with no ticket", reg2.status === "pending" && reg2.tickets === 0, JSON.stringify(reg2));
  const pay2 = await payFor(reg2.id);
  const settled2 = await (await fetch(`http://localhost:${MOCK_PORT}/__complete`, { method: "POST", body: JSON.stringify({ tx_ref: pay2.tx_ref, mode: "success" }) })).json();
  const hook2 = await hook({ event: "charge.completed", data: { id: settled2.id, tx_ref: pay2.tx_ref } }, process.env.FLW_WEBHOOK_HASH);
  reg2 = await regBy("+2348131110002");
  step("webhook alone confirms the payment and issues the ticket", hook2.status === 200 && reg2.status === "confirmed" && reg2.tickets === 1, `${hook2.status} ${JSON.stringify(reg2)}`);
  await g2.goto(`${APP}/t/${reg2.token}`, { waitUntil: "networkidle2" });
  step("the late guest can open their ticket", /Bisi Adeyemi/.test(await text(g2)) && /ARY-/.test(await text(g2)));

  // ---------- 4. Underpayment ----------
  mock.setMode("underpay");
  const g3 = await newGuest();
  await buyVip(g3, { name: "Under Payer", phone: "0705 111 0003", mail: "under@example.com" });
  const reg3 = await regBy("+2347051110003");
  step("a payment for less than the price is NOT accepted", reg3.status === "pending" && reg3.tickets === 0 && (await payFor(reg3.id)).status !== "successful" && /confirming your payment/i.test(await text(g3)), `${JSON.stringify(reg3)} ${(await text(g3)).slice(0, 200)}`);

  // ---------- 5. Cancelled and failed ----------
  mock.setMode("cancel");
  const g4 = await newGuest();
  await buyVip(g4, { name: "Cancelled Carl", phone: "0803 111 0004", mail: "carl@example.com" });
  step("cancelled checkout returns to the event with a notice", /payment cancelled/i.test(await text(g4)) && (await regBy("+2348031110004")).tickets === 0, (await text(g4)).slice(0, 200));
  mock.setMode("failed");
  const g5 = await newGuest();
  await buyVip(g5, { name: "Failed Fola", phone: "0803 111 0005", mail: "fola@example.com" });
  const reg5 = await regBy("+2348031110005");
  step("failed payment shows an error and is recorded as failed", /didn.t go through/i.test(await text(g5)) && (await payFor(reg5.id)).status === "failed" && reg5.tickets === 0, (await text(g5)).slice(0, 200));

  // ---------- 6. Nudge and resume ----------
  await sql`update public.registrations set created_at = now() - interval '2 hours' where id = ${(await regBy("+2348031110004")).id}`;
  const tick = async () => (await fetch(`${APP}/api/cron/tick`, { headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` } })).json();
  const tick1 = await tick();
  const regCarl = await regBy("+2348031110004");
  const nudge = (await sql`select payload, status from public.automation_outbox where event_type = 'payment.abandoned' and payload->>'registration_id' = ${regCarl.id}`)[0];
  step("cron queues exactly one nudge for the 2-hour-old abandoned checkout", tick1.nudges === 1 && !!nudge?.payload?.resume_token, JSON.stringify(tick1));
  step("a second cron run doesn't nudge the same guest again", (await tick()).nudges === 0);
  mock.setMode("success");
  await g4.goto(`${APP}/pay/${nudge.payload.resume_token}`, { waitUntil: "networkidle2" });
  const resumeText = await text(g4);
  step("the resume link shows the guest's ticket and amount", /Cancelled/.test(resumeText) && /₦5,200/.test(resumeText) && /Paid E2E Gala/.test(resumeText), resumeText.slice(0, 200));
  await g4.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent.includes("Pay ₦")).click());
  await settled(g4);
  const regCarl2 = await regBy("+2348031110004");
  step("paying through the resume link issues the ticket", g4.url().includes("/t/") && regCarl2.status === "confirmed" && regCarl2.tickets === 1, `${g4.url()} ${JSON.stringify(regCarl2)}`);
  await g4.goto(`${APP}/pay/${nudge.payload.resume_token}`, { waitUntil: "networkidle2" });
  step("opening the resume link after paying goes straight to the ticket", g4.url().includes(`/t/${regCarl2.token}`), g4.url());

  // ---------- Organizer: log in ----------
  const orgPage = await (await browser.createBrowserContext()).newPage();
  await orgPage.setViewport({ width: 1100, height: 900 });
  orgPage.on("dialog", (d) => d.accept());
  const jsErrors = [];
  orgPage.on("pageerror", (e) => jsErrors.push(e.message));
  await orgPage.goto(`${APP}/login`, { waitUntil: "networkidle2" });
  await orgPage.type("#email", email);
  await orgPage.type("#password", password);
  await Promise.all([orgPage.waitForFunction(() => location.pathname === "/dashboard", { timeout: 60000 }), orgPage.click("button[type=submit]")]);

  // Confirmed paid guests so far: Chinedu, Bisi (webhook), Carl (resume) = 3 x ₦5,000 net
  await orgPage.goto(`${APP}/dashboard/events/${eventId}`, { waitUntil: "networkidle2" });
  const evText = await text(orgPage);
  step("organizer's earnings = 3 tickets x ₦5,000 after fees (₦15,000)", /Your earnings\s*₦15,000/i.test(evText) && /Confirmed guests\s*3/i.test(evText), evText.replace(/\n+/g, " | ").slice(0, 400));
  await orgPage.screenshot({ path: shots + "paid-1-event.png", fullPage: true });

  // ---------- 7. Credits top-up and a blast ----------
  mock.setMode("success");
  await orgPage.goto(`${APP}/dashboard/credits`, { waitUntil: "networkidle2" });
  await orgPage.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent.includes("Buy for")).click());
  await orgPage.waitForFunction(() => location.pathname === "/dashboard/credits" && location.search.includes("topup="), { timeout: 60000 });
  const credits1 = await text(orgPage);
  step("buying the ₦1,000 pack adds 1,000 credits", /Payment received/i.test(credits1) && /1,000 credits/.test(credits1), credits1.slice(0, 300));
  const topup = [...mock.payments.values()].find((p) => p.meta?.purpose === "credits");
  await orgPage.goto(`${APP}/api/payments/flutterwave/callback?status=successful&tx_ref=${topup.tx_ref}&transaction_id=${topup.id}`, { waitUntil: "networkidle2" });
  step("replaying the top-up redirect doesn't add credits twice", /1,000 credits/.test(await text(orgPage)), (await text(orgPage)).slice(0, 200));

  await orgPage.goto(`${APP}/dashboard/events/${eventId}/messages`, { waitUntil: "networkidle2" });
  await orgPage.type("#body", "Hi {name}, parking is at Gate B");
  await orgPage.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent.includes("Preview audience")).click());
  await orgPage.waitForFunction(() => /costs\s*15\s*credits/i.test(document.body.innerText), { timeout: 30000 });
  step("blast preview: 3 confirmed guests x 5 credits = 15", /3 guests/.test(await text(orgPage)));
  await orgPage.screenshot({ path: shots + "paid-2-blast.png", fullPage: true });
  await orgPage.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Send").click());
  await orgPage.waitForFunction(() => /Sending to 3 guests/.test(document.body.innerText), { timeout: 30000 });
  const [{ bal }] = await sql`select coalesce(sum(delta), 0)::int bal from public.credit_ledger where org_id = ${org.id}`;
  step("sending debits exactly 15 credits (balance 985)", bal === 985, String(bal));
  let blastRows = [];
  for (let i = 0; i < 20; i++) {
    blastRows = await sql`select status, payload->>'text' as t, payload->>'to' as "to" from public.automation_outbox where event_type = 'blast.message' and payload->'event'->>'id' = ${eventId}`;
    if (blastRows.length === 3 && blastRows.every((r) => r.status === "sent")) break;
    await sleep(2000);
  }
  step("3 personalised messages delivered to n8n", blastRows.length === 3 && blastRows.every((r) => r.status === "sent") && blastRows.some((r) => r.t === "Hi Chinedu, parking is at Gate B") && blastRows.some((r) => r.t === "Hi Bisi, parking is at Gate B"), JSON.stringify(blastRows));

  // ---------- 8. Payouts ----------
  await orgPage.goto(`${APP}/dashboard/payouts`, { waitUntil: "networkidle2" });
  const clearing = await text(orgPage);
  step("fresh earnings are 'clearing', so nothing is withdrawable yet", /Clearing\s*₦15,000/i.test(clearing) && /Available\s*₦0/i.test(clearing), clearing.replace(/\n+/g, " | ").slice(0, 300));
  await sql`update public.payments set verified_at = now() - interval '2 days' where registration_id in (select id from public.registrations where event_id = ${eventId}) and status = 'successful'`;
  await orgPage.goto(`${APP}/dashboard/payouts`, { waitUntil: "networkidle2" });
  step("after 24h the ₦15,000 becomes available", /Available\s*₦15,000/i.test(await text(orgPage)), (await text(orgPage)).replace(/\n+/g, " | ").slice(0, 300));
  await orgPage.select("#bankCode", "058");
  await orgPage.type("#accountNumber", "0123456789");
  await orgPage.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent.includes("Verify & save")).click());
  await orgPage.waitForFunction(() => /Saved: ADA OKAFOR/.test(document.body.innerText), { timeout: 30000 });
  step("bank account is verified and saved under the bank's registered name", true);
  const withdraw = async (amount) => {
    await orgPage.$eval("#amount", (el) => { el.value = ""; });
    await orgPage.type("#amount", String(amount));
    await orgPage.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent.includes("Request payout")).click());
    await orgPage.waitForFunction(() => /Payout requested|more than your available|minimum payout/i.test(document.body.innerText), { timeout: 30000 });
    return text(orgPage);
  };
  step("withdrawing more than available is refused", /more than your available/i.test(await withdraw(20000)));
  await orgPage.reload({ waitUntil: "networkidle2" });
  step("withdrawing under ₦1,000 is refused", /minimum payout/i.test(await withdraw(500)));
  await orgPage.reload({ waitUntil: "networkidle2" });
  step("a valid withdrawal of ₦5,000 is accepted", /Payout requested/i.test(await withdraw(5000)));
  await orgPage.reload({ waitUntil: "networkidle2" });
  const afterPayout = await text(orgPage);
  step("balance now shows ₦10,000 available and ₦5,000 in progress", /Available\s*₦10,000/i.test(afterPayout) && /In progress\s*₦5,000/i.test(afterPayout), afterPayout.replace(/\n+/g, " | ").slice(0, 300));
  await orgPage.screenshot({ path: shots + "paid-3-payouts.png", fullPage: true });
  const payout = (await sql`select id, amount_kobo, status, account_name from public.payouts where org_id = ${org.id}`)[0];
  await sql`update public.payouts set status = 'paid' where id = ${payout.id}`;
  await tick();
  let payoutMsgs = [];
  for (let i = 0; i < 15; i++) {
    payoutMsgs = await sql`select event_type, status from public.automation_outbox where payload->'payout'->>'id' = ${payout.id} order by id`;
    if (payoutMsgs.length === 2 && payoutMsgs.every((r) => r.status === "sent")) break;
    await sleep(2000);
  }
  step("payout.requested and payout.updated(paid) both reached n8n", payoutMsgs.map((r) => `${r.event_type}:${r.status}`).join(",") === "payout.requested:sent,payout.updated:sent" && Number(payout.amount_kobo) === 500000 && payout.account_name === "ADA OKAFOR", JSON.stringify({ payout, payoutMsgs }));
  step("no JavaScript errors in the organizer's browser", jsErrors.length === 0, jsErrors.join(" | "));
} catch (err) {
  step("test run completed without an exception", false, err.stack?.split("\n").slice(0, 4).join(" | ") ?? err);
} finally {
  await browser?.close().catch(() => {});
  await mock.close();
  if (eventId) await sql`delete from public.automation_outbox where payload->'event'->>'id' = ${eventId} or payload->'organizer'->>'email' = ${email}`;
  if (userId) {
    await fetch(`${SB}/auth/v1/admin/users/${userId}`, { method: "DELETE", headers: adminHeaders });
    const [left] = await sql`select (select count(*)::int from auth.users where id = ${userId}) users, (select count(*)::int from public.events where id = ${eventId ?? "00000000-0000-0000-0000-000000000000"}) events`;
    step("cleanup left nothing behind", left.users === 0 && left.events === 0, JSON.stringify(left));
  }
  await sql.end();
  console.log(`\n${passed} passed, ${failures.length} failed${failures.length ? ": " + failures.join("; ") : ""}`);
  process.exitCode = failures.length ? 1 : 0;
}
