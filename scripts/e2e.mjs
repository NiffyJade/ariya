// End-to-end: an organizer and a guest in a real headless browser, against the running dev
// server and the Supabase project in .env.local. Creates a throwaway user (and everything
// it makes) and deletes it at the end. Screenshots go to .e2e-output/ (gitignored).
//
// Usage: npm run dev   (in one terminal)   then   npm run test:e2e
// Browser: Microsoft Edge or Chrome; set BROWSER_PATH if it isn't in a standard location.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import puppeteer from "puppeteer-core";

const APP = process.env.E2E_APP_URL ?? "http://localhost:3000";
const BROWSER = [process.env.BROWSER_PATH, "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/google-chrome", "/usr/bin/chromium", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find((p) => p && existsSync(p));
if (!BROWSER) throw new Error("No Edge/Chrome found. Set BROWSER_PATH.");
const SB = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SECRET = process.env.SUPABASE_SERVICE_ROLE_KEY;
const shots = fileURLToPath(new URL("../.e2e-output/", import.meta.url));
mkdirSync(shots, { recursive: true });

const stamp = Date.now();
// The event is always "tomorrow, 4pm Lagos time", so the test doesn't rot as the calendar moves
const lagosDay = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos" }).format(d); // YYYY-MM-DD
const tomorrow = new Date(Date.now() + 24 * 3600e3);
const tomorrowLagos = lagosDay(tomorrow);
const tomorrowLabel = new Intl.DateTimeFormat("en-NG", { timeZone: "Africa/Lagos", weekday: "short", day: "numeric", month: "short", year: "numeric" }).format(tomorrow);
const email = `ariya-e2e-${stamp}@example.com`;
const password = `E2e-${stamp}-Pw!`;
let passed = 0;
const failures = [];
const step = (name, ok, detail = "") => {
  console.log(`  ${ok ? "ok  " : "FAIL"} ${name}${!ok && detail ? `\n       ${detail}` : ""}`);
  if (ok) passed++;
  else failures.push(name);
};
const adminHeaders = { apikey: SECRET, "Content-Type": "application/json" };
const sql = postgres(process.env.SUPABASE_DB_URL, { ssl: "require", max: 1 });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const text = (page) => page.evaluate(() => document.body.innerText);

let userId;
let browser;
let eventId;
try {
  const created = await fetch(`${SB}/auth/v1/admin/users`, {
    method: "POST",
    headers: adminHeaders,
    body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { full_name: "E2E Tester" } }),
  });
  const user = await created.json();
  userId = user.id;
  step("test account created (email pre-confirmed)", created.ok && !!userId, JSON.stringify(user).slice(0, 200));

  // Edge re-launches itself, which breaks Puppeteer's launcher: start it ourselves and attach
  const port = 9300 + Math.floor(Math.random() * 500);
  spawn(BROWSER, [
    "--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${tmpdir()}/ariya-e2e-profile-${stamp}`,
    "--no-first-run", "--disable-gpu", "--disable-extensions", "about:blank",
  ], { stdio: "ignore", detached: true }).unref();
  for (let i = 0; i < 40 && !browser; i++) {
    await sleep(500);
    browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${port}` }).catch(() => undefined);
  }
  if (!browser) throw new Error("could not attach to the browser");

  // ---------- Organizer ----------
  const org = await browser.newPage();
  await org.setViewport({ width: 1100, height: 900 });
  const pageErrors = [];
  org.on("pageerror", (e) => pageErrors.push(e.message));

  await org.goto(`${APP}/dashboard`, { waitUntil: "networkidle2" });
  step("signed-out visit to /dashboard redirects to /login", org.url().includes("/login"), org.url());

  await org.type("#email", email);
  await org.type("#password", password);
  await Promise.all([org.waitForFunction(() => location.pathname === "/dashboard", { timeout: 60000 }), org.click("button[type=submit]")]);
  step("organizer logs in", true);
  await org.waitForFunction(() => document.body.innerText.includes("Your events"), { timeout: 30000 });
  const dash = await text(org);
  step("workspace created automatically; empty state shown", dash.includes("No events yet") && dash.includes("E2E Tester"), dash.slice(0, 200));
  await org.screenshot({ path: shots + "1-dashboard.png" });

  // ---------- Create event ----------
  await org.goto(`${APP}/dashboard/events/new`, { waitUntil: "networkidle2" });
  await org.type("#title", "E2E Wedding of Ada & Tunde");
  await org.type("#capacity", "3");
  await org.type("#description", "Dress code: aso-ebi. Gates open at 3pm.");
  await org.$eval("#startsAt", (el, v) => { el.value = v; }, `${tomorrowLagos}T16:00`);
  await org.type("#venueName", "Eko Hotel");
  await org.type("#city", "Lagos");
  await org.click('input[name="preset_transport"]');
  await org.click("button.text-brand"); // + Add ticket type
  const names = await org.$$('input[name="ticketName"]');
  const prices = await org.$$('input[name="ticketPrice"]');
  await names[1].type("VIP");
  await prices[1].type("5000");
  await org.screenshot({ path: shots + "2-new-event.png", fullPage: true });
  await Promise.all([
    org.waitForFunction(() => /\/dashboard\/events\/[0-9a-f-]{36}/.test(location.pathname), { timeout: 60000 }),
    org.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent.includes("Create event")).click()),
  ]);
  eventId = org.url().match(/events\/([0-9a-f-]{36})/)[1];
  await org.waitForFunction(() => document.body.innerText.includes("Registration link"), { timeout: 30000 });
  const slug = await org.$eval("input[readonly]", (el) => el.value.split("/e/")[1]);
  step("event created and published; share link shown", !!slug && (await text(org)).includes("Event created"), slug);
  await org.screenshot({ path: shots + "3-event-organizer.png" });

  // ---------- Guest ----------
  const guestCtx = await browser.createBrowserContext();
  const guest = await guestCtx.newPage();
  await guest.setViewport({ width: 390, height: 844, isMobile: true, deviceScaleFactor: 2 });
  await guest.goto(`${APP}/e/${slug}`, { waitUntil: "networkidle2" });
  const pub = await text(guest);
  step("public page shows title, venue, date and both tickets", pub.includes("E2E Wedding") && pub.includes("Eko Hotel") && pub.includes("Regular") && pub.includes("VIP") && pub.includes(tomorrowLabel), pub.slice(0, 300));
  step("time shown in Lagos 12-hour format", /4:00\s?pm/i.test(pub), pub.slice(0, 300));
  await guest.screenshot({ path: shots + "4-public-page.png", fullPage: true });

  const register = async (page, { name, phone, mail, ticket, transport }) => {
    await page.goto(`${APP}/e/${slug}`, { waitUntil: "networkidle2" });
    const radios = await page.$$('input[name="ticketTypeId"]');
    const labels = await page.$$eval('input[name="ticketTypeId"]', (els) => els.map((e) => e.closest("label").innerText));
    await radios[labels.findIndex((l) => l.includes(ticket))].click();
    await page.type("#fullName", name);
    await page.type("#phone", phone);
    if (mail) await page.type("#email", mail);
    if (transport) await page.select("select", transport);
    await page.evaluate(() => document.querySelector('form button[type="submit"]').click());
  };

  await register(guest, { name: "Chinedu Okeke", phone: "0803 000 1111", ticket: "Regular", transport: "Yes" });
  await guest.waitForFunction(() => location.pathname.startsWith("/t/"), { timeout: 60000 });
  const ticketUrl = guest.url().split("?")[0];
  await guest.waitForSelector("svg", { timeout: 15000 });
  const ticketText = await text(guest);
  const code = ticketText.match(/ARY-[A-Z0-9]{6}/)?.[0];
  step("free RSVP issues a ticket page with QR and code", !!code && ticketText.includes("Chinedu Okeke") && ticketText.includes("Free"), ticketText.slice(0, 300));
  await guest.screenshot({ path: shots + "5-ticket.png", fullPage: true });

  await register(guest, { name: "Chinedu Okeke", phone: "08030001111", ticket: "Regular" });
  await guest.waitForFunction(() => location.pathname.startsWith("/t/"), { timeout: 60000 });
  step("same phone (different format) gets the same ticket, not a duplicate", guest.url().split("?")[0] === ticketUrl, guest.url());

  await register(guest, { name: "Bisi Adeyemi", phone: "0813 222 3333", mail: "bisi@example.com", ticket: "VIP" });
  // With a Flutterwave key the guest is sent to Flutterwave's checkout; without one they get a clear message
  await guest.waitForFunction(() => document.body.innerText.includes("Payment is unavailable") || location.pathname.startsWith("/t/") || location.hostname.includes("flutterwave"), { timeout: 60000 });
  const paidText = await text(guest);
  const toFlutterwave = new URL(guest.url()).hostname.includes("flutterwave");
  step(toFlutterwave ? "paid ticket sends the guest to Flutterwave's checkout" : "paid ticket without a Flutterwave key fails gracefully (no crash)", toFlutterwave || paidText.includes("Payment is unavailable"), paidText.slice(0, 200));

  await register(guest, { name: "Fourth Guest", phone: "0705 111 4444", ticket: "Regular" });
  await guest.waitForFunction(() => location.pathname.startsWith("/t/"), { timeout: 60000 });
  await guest.goto(`${APP}/e/${slug}`, { waitUntil: "networkidle2" });
  const soldOut = await text(guest);
  const formGone = (await guest.$("#fullName")) === null;
  step("capacity of 3 enforced: event now shows Sold out and hides the form", soldOut.includes("Sold out") && formGone, soldOut.slice(0, 200));
  await guest.screenshot({ path: shots + "5b-sold-out.png" });

  // ---------- Organizer again ----------
  await org.goto(`${APP}/dashboard/events/${eventId}`, { waitUntil: "networkidle2" });
  const ev = await text(org);
  step("organizer sees 2 confirmed guests and 1 awaiting payment", /Confirmed guests\s*2\s*\/\s*3/i.test(ev) && /Awaiting payment\s*1/i.test(ev), ev.replace(/\n+/g, " | ").slice(0, 300));
  step("guest list shows names, answers and codes", ev.includes("Chinedu Okeke") && ev.includes("Bisi Adeyemi") && ev.includes("Payment pending") && ev.includes("Yes"), "");
  await org.screenshot({ path: shots + "6-event-with-guests.png", fullPage: true });

  const csv = await org.evaluate(async (id) => {
    const r = await fetch(`/dashboard/events/${id}/guests.csv`);
    const bytes = new Uint8Array(await r.clone().arrayBuffer());
    return { status: r.status, type: r.headers.get("content-type"), bom: bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf, body: await r.text() };
  }, eventId);
  step("CSV export works with BOM and guest rows", csv.status === 200 && csv.bom && csv.body.includes("Chinedu Okeke") && csv.body.includes('"=""+2348030001111"""') && !csv.body.includes("'+"), `${csv.status} ${csv.body.slice(0, 160)}`);

  await org.goto(`${APP}/dashboard/events/${eventId}/checkin`, { waitUntil: "networkidle2" });
  await org.type('input[placeholder^="Ticket code"]', code.toLowerCase());
  await org.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Check in").click());
  await org.waitForFunction(() => /welcome!/i.test(document.body.innerText), { timeout: 30000 });
  step("check-in by typed code welcomes the guest and shows their answer", (await text(org)).includes("Chinedu Okeke") && (await text(org)).includes("Yes"));
  await org.screenshot({ path: shots + "7-checkin.png" });
  await org.type('input[placeholder^="Ticket code"]', code);
  await org.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Check in").click());
  await org.waitForFunction(() => /already checked in/i.test(document.body.innerText), { timeout: 30000 });
  step("second scan of the same ticket is flagged", true);

  // ---------- Gate link: a volunteer with no account ----------
  await org.goto(`${APP}/dashboard/events/${eventId}/gate`, { waitUntil: "networkidle2" });
  await org.type('input[name="label"]', "Main gate");
  await org.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent.includes("Create link")).click());
  await org.waitForFunction(() => document.body.innerText.includes("Main gate") && !!document.querySelector('input[aria-label="Link for Main gate"]'), { timeout: 30000 });
  const gateUrl = await org.$eval('input[aria-label="Link for Main gate"]', (el) => el.value);
  step("organizer creates a gate link", /\/gate\/[a-f0-9]{36}$/.test(gateUrl), gateUrl);
  await org.screenshot({ path: shots + "7b-gate-links.png" });

  const volunteer = await (await browser.createBrowserContext()).newPage();
  await volunteer.setViewport({ width: 390, height: 844, isMobile: true });
  await volunteer.goto(gateUrl, { waitUntil: "networkidle2" });
  const gateText = await text(volunteer);
  step("volunteer opens the link with no login and sees the event", /E2E Wedding/.test(gateText) && /Main gate/.test(gateText) && !volunteer.url().includes("/login"), gateText.slice(0, 200));
  const [{ code: fourthCode }] = await sql`select t.code from public.tickets t join public.registrations r on r.id = t.registration_id where r.event_id = ${eventId} and r.full_name = 'Fourth Guest'`;
  await volunteer.type('input[placeholder^="Ticket code"]', fourthCode);
  await volunteer.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Check in").click());
  await volunteer.waitForFunction(() => /welcome!/i.test(document.body.innerText), { timeout: 30000 });
  const welcome = await text(volunteer);
  step("volunteer checks a guest in; phone number is masked", /Fourth Guest/.test(welcome) && welcome.includes("••••4444") && !/705/.test(welcome), welcome.slice(0, 300));
  await volunteer.screenshot({ path: shots + "7c-gate-checkin.png" });
  const [via] = await sql`select checked_in_via, checked_in_by from public.tickets where code = ${fourthCode}`;
  step("check-in is recorded as done through the gate link", !!via.checked_in_via && via.checked_in_by === null, JSON.stringify(via));
  const dashAttempt = await volunteer.goto(`${APP}/dashboard`, { waitUntil: "networkidle2" });
  step("the link gives no access to the dashboard", volunteer.url().includes("/login"), `${dashAttempt.status()} ${volunteer.url()}`);

  await org.goto(`${APP}/dashboard/events/${eventId}/gate`, { waitUntil: "networkidle2" });
  await org.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent.includes("Turn off")).click());
  await org.waitForFunction(() => /Turned off/.test(document.body.innerText), { timeout: 30000 });
  await volunteer.goto(gateUrl, { waitUntil: "networkidle2" });
  step("turning the link off kills it immediately", /isn.t active/i.test(await text(volunteer)), (await text(volunteer)).slice(0, 200));
  const badGate = await volunteer.goto(`${APP}/gate/${"0".repeat(36)}`, { waitUntil: "networkidle2" });
  step("a made-up gate link shows the same message (no crash, no hint)", badGate.status() === 200 && /isn.t active/i.test(await text(volunteer)));

  for (const [path, expect] of [
    ["/dashboard/credits", "Messaging credits"],
    ["/dashboard/payouts", "Payouts"],
    [`/dashboard/events/${eventId}/messages`, "Automatic reminders"],
  ]) {
    const res = await org.goto(`${APP}${path}`, { waitUntil: "networkidle2" });
    const t = await text(org);
    step(`${path.replace(eventId, "[id]")} renders`, res.status() === 200 && t.includes(expect), `${res.status()} ${t.slice(0, 150)}`);
  }
  await org.goto(`${APP}/dashboard/credits`, { waitUntil: "networkidle2" });
  await org.screenshot({ path: shots + "8-credits.png" });
  step("no JavaScript errors in the organizer's browser", pageErrors.length === 0, pageErrors.join(" | "));

  // ---------- The event is over ----------
  await sql`update public.events set starts_at = now() - interval '2 days' where id = ${eventId}`;
  await guest.goto(`${APP}/e/${slug}`, { waitUntil: "networkidle2" });
  const endedText = await text(guest);
  step("after the event, the public page says it has ended and offers no form", /This event has ended/.test(endedText) && (await guest.$("#fullName")) === null, endedText.slice(0, 300));
  await guest.goto(ticketUrl, { waitUntil: "networkidle2" });
  step("guests who registered can still open their ticket afterwards", /ARY-/.test(await text(guest)) && /Chinedu Okeke/.test(await text(guest)));
  await guest.screenshot({ path: shots + "9-ended.png" });

  // ---------- Health endpoint (for uptime monitors) ----------
  const health = await fetch(`${APP}/api/health`);
  const hj = await health.json();
  step("/api/health reports the database and the scheduler's last tick", hj.database === true && "lastTickAgeSeconds" in hj.scheduler && health.status === (hj.ok ? 200 : 503), JSON.stringify(hj));

  // ---------- Automation outbox ----------
  let rows = [];
  for (let i = 0; i < 20; i++) {
    rows = await sql`select event_type, status, attempts, last_error from public.automation_outbox where payload->'event'->>'id' = ${eventId} order by id`;
    if (rows.length >= 3 && rows.every((r) => r.status === "sent")) break;
    await sleep(2000);
  }
  const summary = rows.map((r) => `${r.event_type}:${r.status}`).join(", ");
  step("outbox queued event.published + 2x registration.confirmed", rows.filter((r) => r.event_type === "event.published").length === 1 && rows.filter((r) => r.event_type === "registration.confirmed").length === 2, summary);
  step("all outbox rows delivered to the live n8n (status sent)", rows.length >= 3 && rows.every((r) => r.status === "sent"), `${summary} ${rows.map((r) => r.last_error).filter(Boolean).join(" ")}`);
} catch (err) {
  step("test run completed without an exception", false, err.stack?.split("\n").slice(0, 4).join(" | "));
  // Leave evidence: a screenshot and the visible text of every open page
  const open = await browser?.pages().catch(() => []);
  for (const [i, page] of (open ?? []).entries()) {
    if (page.url() === "about:blank") continue;
    await page.screenshot({ path: shots + `failure-${i}.png`, fullPage: true }).catch(() => {});
    const t = await page.evaluate(() => document.body.innerText.replace(/\n+/g, " | ").slice(0, 500)).catch(() => "");
    console.log(`       page ${i}: ${page.url()}\n       text: ${t}`);
  }
} finally {
  await browser?.close().catch(() => {});
  // Cleanup: deleting the user cascades org → events → registrations → tickets → payments
  if (eventId) await sql`delete from public.automation_outbox where payload->'event'->>'id' = ${eventId}`;
  if (userId) {
    await fetch(`${SB}/auth/v1/admin/users/${userId}`, { method: "DELETE", headers: adminHeaders });
    const [left] = await sql`select (select count(*)::int from public.organizations where owner_id = ${userId}) orgs, (select count(*)::int from public.events where id = ${eventId ?? "00000000-0000-0000-0000-000000000000"}) events, (select count(*)::int from auth.users where id = ${userId}) users`;
    step("cleanup left nothing behind", left.orgs === 0 && left.events === 0 && left.users === 0, JSON.stringify(left));
  }
  await sql.end();
  console.log(`\n${passed} passed, ${failures.length} failed${failures.length ? ": " + failures.join("; ") : ""}`);
  process.exitCode = failures.length ? 1 : 0;
}
