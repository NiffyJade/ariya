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
import { makePng } from "./make-png.mjs";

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
let userId, eventId, wedEventId, browser, mockUsed = false;
const weddingPaths = [];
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
  await Promise.all([orgPage.waitForFunction(() => location.pathname === "/dashboard", { timeout: 60000 }), orgPage.click("form:has(#password) button[type=submit]")]);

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
  await orgPage.waitForFunction(() => /Payment received/i.test(document.body.innerText), { timeout: 30000 }); // the page streams in behind a skeleton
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
  // ---------- 9. The couple's page: setup, photos, aso-ebi, cash gifts ----------
  const wedSlug = `wed-e2e-${stamp}`;
  [{ id: wedEventId }] = await sql`insert into public.events (org_id, slug, title, kind, starts_at, status, fee_mode) values (${org.id}, ${wedSlug}, 'Tunde and Amaka', 'wedding', now() + interval '30 days', 'published', 'pass') returning id`;
  const pngPath = tmpdir() + `/ariya-e2e-photo-${stamp}.png`;
  makePng(2400, 1800, pngPath);
  const guest = await newGuest();
  const missing = await guest.goto(`${APP}/w/${wedSlug}`, { waitUntil: "networkidle2" });
  step("the couple's page doesn't exist for guests until it is switched on", missing.status() === 404, String(missing.status()));
  await orgPage.goto(`${APP}/dashboard/events/${wedEventId}`, { waitUntil: "networkidle2" });
  step("wedding events get a Couple's page button", /Couple.s page/.test(await text(orgPage)));

  await orgPage.goto(`${APP}/dashboard/events/${wedEventId}/wedding`, { waitUntil: "networkidle2" });
  await orgPage.type("#coupleNames", "Tunde & Amaka");
  await orgPage.type("#tagline", "#TundeWedsAmaka");
  await orgPage.type("#story", "We met at UNILAG. <b>Not bold</b>");
  await orgPage.type("#dressCode", "Gold and emerald green");
  await orgPage.type("#transferDetails", "GTBank 0123456789 Tunde Adeyemi");
  for (const name of ["published", "asoEbiEnabled", "giftsEnabled"]) await orgPage.click(`input[name="${name}"]`);
  await orgPage.evaluate(() => document.querySelector("#coupleNames").form.requestSubmit());
  await orgPage.waitForFunction(() => /Saved\./.test(document.body.innerText), { timeout: 30000 });
  const savedPage = (await sql`select couple_names, published, aso_ebi_enabled, gifts_enabled from public.wedding_pages where event_id = ${wedEventId}`)[0];
  step("organizer saves the page and switches everything on", savedPage?.couple_names === "Tunde & Amaka" && savedPage.published && savedPage.aso_ebi_enabled && savedPage.gifts_enabled, JSON.stringify(savedPage));

  await orgPage.type('input[name="title"]', "Church service");
  await orgPage.type('input[name="place"]', "RCCG, Yaba");
  await orgPage.evaluate(() => document.querySelector('input[name="title"]').form.requestSubmit());
  await orgPage.waitForFunction(() => /RCCG, Yaba/.test(document.body.innerText), { timeout: 30000 });
  step("programme item is added and listed", /Church service/.test(await text(orgPage)));

  await (await orgPage.$('[data-testid="photo-input"]')).uploadFile(pngPath);
  await orgPage.waitForFunction(() => document.querySelectorAll('[data-testid="photos"] img').length === 1, { timeout: 90000 });
  const photo = (await sql`select path from public.wedding_photos where event_id = ${wedEventId}`)[0];
  weddingPaths.push(photo?.path);
  const stored = await fetch(`${SB}/storage/v1/object/public/wedding-photos/${photo.path}`);
  const storedBytes = Buffer.from(await stored.arrayBuffer());
  const dims = await orgPage.evaluate(() => {
    const i = document.querySelector('[data-testid="photos"] img');
    return [i.naturalWidth, i.naturalHeight];
  });
  step(
    "a 2400x1800 PNG is shrunk in the browser and stored as a JPEG of at most 1600px",
    /\.jpg$/.test(photo.path) && stored.headers.get("content-type") === "image/jpeg" && storedBytes[0] === 0xff && storedBytes[1] === 0xd8 && Math.max(...dims) <= 1600 && Math.max(...dims) > 1000 && storedBytes.length < 3 * 1024 * 1024,
    `${photo.path} ${stored.headers.get("content-type")} ${dims} ${storedBytes.length}`,
  );
  await orgPage.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent.includes("Make cover")).click());
  await orgPage.waitForFunction(() => /\bCover\b/.test(document.body.innerText), { timeout: 30000 });
  step("organizer picks the cover photo", (await sql`select cover_path from public.wedding_pages where event_id = ${wedEventId}`)[0].cover_path === photo.path);
  await orgPage.screenshot({ path: shots + "wedding-1-admin.png", fullPage: true });

  await guest.goto(`${APP}/w/${wedSlug}`, { waitUntil: "networkidle2" });
  const pub1 = await text(guest);
  // Gallery photos load lazily, so bring them into view first
  await guest.evaluate(() => document.querySelectorAll("img").forEach((i) => i.scrollIntoView()));
  await sleep(2500);
  const imgs = await guest.evaluate(() => [...document.images].map((i) => [i.naturalWidth > 0, i.naturalWidth]));
  step("guests see the couple, story, programme and dress code; HTML in the story stays text", /Tunde & Amaka/.test(pub1) && /TundeWedsAmaka/.test(pub1) && /We met at UNILAG\. <b>Not bold<\/b>/.test(pub1) && /Church service/.test(pub1) && /RCCG, Yaba/.test(pub1) && /Gold and emerald green/.test(pub1), pub1.slice(0, 400));
  step("cover and gallery photos load on the public page", imgs.length >= 2 && imgs.every(([done, w]) => done && w > 0), JSON.stringify(imgs));
  step("no aso-ebi section until there are options; gift form and bank details are shown", !/Choose your aso-ebi/i.test(pub1) && /Send a cash gift/.test(pub1) && /GTBank 0123456789/.test(pub1), pub1.slice(-400));
  const og = await guest.evaluate(() => [...document.querySelectorAll('meta[property^="og:"]')].map((m) => `${m.getAttribute("property")}=${m.content}`).join(" | "));
  step("WhatsApp preview tags carry the names and the cover photo", /og:title=Tunde & Amaka/.test(og) && /og:image=.*wedding-photos/.test(og), og);

  await orgPage.goto(`${APP}/dashboard/events/${wedEventId}/wedding/aso-ebi`, { waitUntil: "networkidle2" });
  const addOpt = async (name, price, qty) => {
    await orgPage.type('input[name="name"]', name);
    await orgPage.type('input[name="price"]', price);
    if (qty) await orgPage.type('input[name="quantity"]', qty);
    await orgPage.evaluate(() => document.querySelector('input[name="price"]').form.requestSubmit());
    await orgPage.waitForFunction((n) => document.body.innerText.includes(n) && !document.querySelector('input[name="name"]').value, { timeout: 30000 }, name);
  };
  await addOpt("Ladies lace + gele", "15000", "2");
  await addOpt("Mens cap", "5000", "");
  step("organizer adds two aso-ebi options", (await sql`select count(*)::int n from public.aso_ebi_options where event_id = ${wedEventId}`)[0].n === 2);
  await orgPage.type('input[name="name"]', "Too cheap");
  await orgPage.type('input[name="price"]', "50");
  await orgPage.evaluate(() => document.querySelector('input[name="price"]').form.requestSubmit());
  await orgPage.waitForFunction(() => /at least ₦100/.test(document.body.innerText), { timeout: 30000 });
  step("a price under ₦100 is refused with a clear message", (await sql`select count(*)::int n from public.aso_ebi_options where event_id = ${wedEventId}`)[0].n === 2);

  const settledW = (page) =>
    page.waitForFunction((o) => (location.origin === o && (location.pathname.startsWith("/r/") || location.search.includes("payment="))) || document.body?.innerText.includes("guest never came back"), { timeout: 60000 }, new URL(APP).origin);
  const orderBy = async (phone) => (await sql`select id, status, amount_kobo, fee_kobo, quantity, receipt_token, collected from public.aso_ebi_orders where event_id = ${wedEventId} and phone = ${phone} order by created_at desc limit 1`)[0];
  const giftBy = async (name) => (await sql`select id, status, amount_kobo, fee_kobo, receipt_token, message, show_message, anonymous from public.gifts where event_id = ${wedEventId} and giver_name = ${name} order by created_at desc limit 1`)[0];
  const wedOutbox = async (type) => (await sql`select count(*)::int n from public.automation_outbox where event_type = ${type} and payload->'event'->>'id' = ${wedEventId}`)[0].n;
  const buyAso = async (page, { option, qty = 1, name, phone, mail }) => {
    await page.goto(`${APP}/w/${wedSlug}`, { waitUntil: "networkidle2" });
    const labels = await page.$$eval('input[name="optionId"]', (els) => els.map((e) => e.closest("label").innerText));
    const radios = await page.$$('input[name="optionId"]');
    await radios[labels.findIndex((l) => l.includes(option))].click();
    await page.click("#aso-qty", { clickCount: 3 });
    await page.type("#aso-qty", String(qty));
    await page.type("#aso-name", name);
    await page.type("#aso-phone", phone);
    await page.type("#aso-email", mail);
    await page.type("#aso-note", "size 14");
    const summary = await page.$eval('[data-testid="aso-summary"]', (e) => e.innerText);
    await page.evaluate(() => document.querySelector("#aso-ebi form button[type=submit]").click());
    await settledW(page);
    return summary;
  };

  mock.setMode("success");
  const wedBefore = mock.payments.size;
  const asoSummary = await buyAso(guest, { option: "Ladies lace", name: "Bisi Ade", phone: "0806 222 0001", mail: "bisi.aso@example.com" });
  const ord1 = await orderBy("+2348062220001");
  step("guest sees ₦15,000 + ₦375 fee = ₦15,375 before paying", /₦15,000/.test(asoSummary) && /₦375/.test(asoSummary) && /₦15,375/.test(asoSummary), asoSummary);
  const rcpt1 = await text(guest);
  step("paying for aso-ebi lands on the receipt page", guest.url().includes(`/r/${ord1.receipt_token}`) && /Ladies lace \+ gele × 1/.test(rcpt1) && /₦15,375/.test(rcpt1) && /Bisi Ade/.test(rcpt1) && /Thank you/.test(rcpt1), `${guest.url()} ${rcpt1.slice(0, 300)}`);
  step("order is paid with the fee recorded; Flutterwave was asked for exactly 15375.00", ord1.status === "paid" && Number(ord1.amount_kobo) === 1537500 && Number(ord1.fee_kobo) === 37500 && [...mock.payments.values()].slice(wedBefore).some((p) => p.amount === 15375 && p.meta?.purpose === "aso_ebi"), JSON.stringify(ord1));
  const asoTx = [...mock.payments.values()].find((p) => p.meta?.purpose === "aso_ebi");
  await guest.goto(`${APP}/api/payments/flutterwave/callback?status=successful&tx_ref=${asoTx.tx_ref}&transaction_id=${asoTx.id}`, { waitUntil: "networkidle2" });
  const asoHook = await hook({ event: "charge.completed", data: { id: asoTx.id, tx_ref: asoTx.tx_ref } }, process.env.FLW_WEBHOOK_HASH);
  step(
    "replaying the redirect and the webhook doesn't duplicate the order or the n8n message",
    guest.url().includes("/r/") && asoHook.status === 200 && (await wedOutbox("aso_ebi.paid")) === 1 && (await sql`select count(*)::int n from public.aso_ebi_orders where event_id = ${wedEventId} and status = 'paid'`)[0].n === 1,
  );

  mock.setMode("abandon");
  const guest2 = await newGuest();
  await buyAso(guest2, { option: "Ladies lace", name: "Webhook Wale", phone: "0806 222 0002", mail: "wale@example.com" });
  const ord2 = await orderBy("+2348062220002");
  step("an order whose guest never returns waits as pending", ord2.status === "pending");
  const pay2w = (await sql`select tx_ref from public.payments where aso_ebi_order_id = ${ord2.id}`)[0];
  const done2 = await (await fetch(`http://localhost:${MOCK_PORT}/__complete`, { method: "POST", body: JSON.stringify({ tx_ref: pay2w.tx_ref, mode: "success" }) })).json();
  await hook({ event: "charge.completed", data: { id: done2.id, tx_ref: pay2w.tx_ref } }, process.env.FLW_WEBHOOK_HASH);
  step("the webhook alone confirms it", (await orderBy("+2348062220002")).status === "paid" && (await wedOutbox("aso_ebi.paid")) === 2);

  mock.setMode("success");
  await guest.goto(`${APP}/w/${wedSlug}`, { waitUntil: "networkidle2" });
  const soldOut = await guest.$$eval('input[name="optionId"]', (els) => els.map((e) => [e.closest("label").innerText, e.disabled]));
  step("with both pieces taken, the ladies option shows sold out and can't be picked", soldOut.some(([t, d]) => /Ladies lace/.test(t) && /Sold out/.test(t) && d), JSON.stringify(soldOut));
  const capSummary = await buyAso(guest, { option: "Mens cap", qty: 3, name: "Cap Buyer", phone: "0806 222 0003", mail: "cap@example.com" });
  const ord3 = await orderBy("+2348062220003");
  step("3 caps at ₦5,000 + ₦375 fee (fee on the whole order) = ₦15,375", /×\s*3/.test(capSummary) && /₦15,375/.test(capSummary) && Number(ord3.amount_kobo) === 1537500 && Number(ord3.fee_kobo) === 37500 && ord3.status === "paid", `${capSummary} ${JSON.stringify(ord3)}`);

  const giveGift = async (page, { amount, name, mail, message = "", show = false, anon = false }) => {
    await page.goto(`${APP}/w/${wedSlug}`, { waitUntil: "networkidle2" });
    await page.type("#gift-amount", amount);
    await page.type("#gift-name", name);
    await page.type("#gift-email", mail);
    if (message) await page.type("#gift-message", message);
    if (show) await page.click('input[name="showMessage"]');
    if (anon) await page.click('input[name="anonymous"]');
    const summary = await page.$eval('[data-testid="gift-summary"]', (e) => e.innerText);
    await page.evaluate(() => document.querySelector("#gift form button[type=submit]").click());
    await settledW(page);
    return summary;
  };
  const giftSummary = await giveGift(guest, { amount: "20000", name: "Aunty Funmi", mail: "funmi@example.com", message: "God bless your home", show: true });
  const gift1 = await giftBy("Aunty Funmi");
  step("gift: ₦20,000 + ₦500 fee = ₦20,500, then a thank-you receipt", /₦20,500/.test(giftSummary) && gift1.status === "paid" && Number(gift1.amount_kobo) === 2050000 && Number(gift1.fee_kobo) === 50000 && guest.url().includes(`/r/${gift1.receipt_token}`) && /Gift receipt/i.test(await text(guest)), `${giftSummary} ${JSON.stringify(gift1)}`);
  await giveGift(guest, { amount: "10000", name: "Secret Santa", mail: "santa@example.com", message: "Wishing you joy", show: true, anon: true });
  const gift2 = await giftBy("Secret Santa");
  step("an anonymous gift with a shown message is also paid", gift2.status === "paid" && gift2.anonymous && gift2.show_message);
  await giveGift(guest, { amount: "5000", name: "Private Pat", mail: "pat@example.com", message: "Just for you two" });
  mock.setMode("underpay");
  await giveGift(guest, { amount: "7000", name: "Short Sam", mail: "sam@example.com", message: "Short payment note", show: true });
  const gift3 = await giftBy("Short Sam");
  step("an underpaid gift is not accepted and stays off the page", gift3.status === "pending", JSON.stringify(gift3));
  mock.setMode("success");

  await guest.goto(`${APP}/w/${wedSlug}`, { waitUntil: "networkidle2" });
  const book = await guest.$eval('[data-testid="guestbook"]', (e) => e.innerText);
  const html2 = await guest.content();
  step("guestbook shows the messages people agreed to show, with the right names", /God bless your home/.test(book) && /Aunty Funmi/.test(book) && /Wishing you joy/.test(book) && /Anonymous/.test(book), book);
  step(
    "the page never shows hidden names, private messages, unpaid gifts or any amount in the guestbook",
    !/Secret Santa/.test(html2) && !/Just for you two/.test(html2) && !/Private Pat/.test(html2) && !/Short payment note/.test(html2) && !/Short Sam/.test(html2) && !/₦|\d{2},\d{3}/.test(book),
    book,
  );
  await guest.screenshot({ path: shots + "wedding-2-public.png", fullPage: true });

  await orgPage.goto(`${APP}/dashboard/events/${wedEventId}/wedding/aso-ebi`, { waitUntil: "networkidle2" });
  const asoAdmin = await text(orgPage);
  step("organizer sees 3 paid orders, 5 pieces and ₦45,000 received after fees", /Paid orders\s*3/i.test(asoAdmin) && /Pieces sold\s*5/i.test(asoAdmin) && /You receive\s*₦45,000/i.test(asoAdmin) && /Bisi Ade/.test(asoAdmin) && /size 14/.test(asoAdmin), asoAdmin.replace(/\n+/g, " | ").slice(0, 500));
  await orgPage.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent.includes("Mark collected")).click());
  await orgPage.waitForFunction(() => /Collected ✓/.test(document.body.innerText), { timeout: 30000 });
  step("marking an order collected is saved", (await sql`select count(*)::int n from public.aso_ebi_orders where event_id = ${wedEventId} and collected`)[0].n === 1);
  await orgPage.screenshot({ path: shots + "wedding-3-aso-ebi.png", fullPage: true });

  const csv = (path) =>
    orgPage.evaluate(async (u) => {
      const r = await fetch(u);
      const b = new Uint8Array(await r.arrayBuffer());
      return { status: r.status, bom: [...b.slice(0, 3)], body: new TextDecoder().decode(b) };
    }, `${APP}${path}`);
  const asoCsv = await csv(`/dashboard/events/${wedEventId}/wedding/aso-ebi.csv`);
  step("aso-ebi CSV: UTF-8 BOM, header, phones kept as text, paid orders only", asoCsv.status === 200 && asoCsv.bom.join() === "239,187,191" && /Aso-ebi,Quantity/.test(asoCsv.body) && asoCsv.body.includes('"=""+2348062220001"""') && /Bisi Ade/.test(asoCsv.body) && asoCsv.body.trim().split("\r\n").length === 4, asoCsv.body.slice(0, 500));
  const giftCsv = await csv(`/dashboard/events/${wedEventId}/wedding/gifts.csv`);
  step("gifts CSV includes the couple-only details but not unpaid gifts", giftCsv.status === 200 && /Secret Santa/.test(giftCsv.body) && /Just for you two/.test(giftCsv.body) && /From,Phone,Email/.test(giftCsv.body) && !/Short Sam/.test(giftCsv.body), giftCsv.body.slice(0, 500));

  await orgPage.goto(`${APP}/dashboard/events/${wedEventId}/wedding/gifts`, { waitUntil: "networkidle2" });
  const giftAdmin = await text(orgPage);
  step("gifts tab: 3 paid gifts, ₦35,000 received, hidden names and private messages visible to the couple", /Gifts received\s*3/i.test(giftAdmin) && /You receive\s*₦35,000/i.test(giftAdmin) && /Secret Santa/.test(giftAdmin) && /name hidden on page/.test(giftAdmin) && /Private: only you can see this/.test(giftAdmin) && !/Short Sam/.test(giftAdmin), giftAdmin.replace(/\n+/g, " | ").slice(0, 600));
  await orgPage.screenshot({ path: shots + "wedding-4-gifts.png", fullPage: true });

  const wedBal = (await sql`select public.org_balance(${org.id}) as b`)[0].b;
  step("₦45,000 of aso-ebi and ₦35,000 of gifts join the same balance, clearing for 24h", Number(wedBal.clearing_kobo) === 8000000, JSON.stringify(wedBal));

  let wedMsgs = [];
  for (let i = 0; i < 20; i++) {
    wedMsgs = await sql`select event_type, status from public.automation_outbox where payload->'event'->>'id' = ${wedEventId} order by id`;
    if (wedMsgs.length === 6 && wedMsgs.every((r) => r.status === "sent")) break;
    await sleep(2000);
  }
  step("3 aso_ebi.paid and 3 gift.received messages reached n8n", wedMsgs.filter((m) => m.event_type === "aso_ebi.paid").length === 3 && wedMsgs.filter((m) => m.event_type === "gift.received").length === 3 && wedMsgs.every((m) => m.status === "sent"), JSON.stringify(wedMsgs));

  await orgPage.goto(`${APP}/dashboard/events/${wedEventId}/wedding`, { waitUntil: "networkidle2" });
  await orgPage.click('input[name="published"]');
  await orgPage.evaluate(() => document.querySelector("#coupleNames").form.requestSubmit());
  await orgPage.waitForFunction(() => /Saved\./.test(document.body.innerText), { timeout: 30000 });
  const hidden = await guest.goto(`${APP}/w/${wedSlug}`, { waitUntil: "networkidle2" });
  step("switching the page off hides it from guests again", hidden.status() === 404, String(hidden.status()));

  step("no JavaScript errors in the organizer's browser", jsErrors.length === 0, jsErrors.join(" | "));
} catch (err) {
  step("test run completed without an exception", false, err.stack?.split("\n").slice(0, 4).join(" | ") ?? err);
} finally {
  await browser?.close().catch(() => {});
  await mock.close();
  if (eventId) await sql`delete from public.automation_outbox where payload->'event'->>'id' = ${eventId} or payload->'event'->>'id' = ${wedEventId ?? "00000000-0000-0000-0000-000000000000"} or payload->'organizer'->>'email' = ${email}`;
  // Deleting the account doesn't delete files in storage
  for (const path of weddingPaths.filter(Boolean)) await fetch(`${SB}/storage/v1/object/wedding-photos/${path}`, { method: "DELETE", headers: { apikey: SECRET, Authorization: `Bearer ${SECRET}` } }).catch(() => {});
  if (userId) {
    await fetch(`${SB}/auth/v1/admin/users/${userId}`, { method: "DELETE", headers: adminHeaders });
    const [left] = await sql`select (select count(*)::int from auth.users where id = ${userId}) users, (select count(*)::int from public.events where id = ${eventId ?? "00000000-0000-0000-0000-000000000000"}) events`;
    step("cleanup left nothing behind", left.users === 0 && left.events === 0, JSON.stringify(left));
  }
  await sql.end();
  console.log(`\n${passed} passed, ${failures.length} failed${failures.length ? ": " + failures.join("; ") : ""}`);
  process.exitCode = failures.length ? 1 : 0;
}
