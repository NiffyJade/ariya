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
import { makePng } from "./make-png.mjs";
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
const extraUserIds = [];
let browser;
let eventId;
const weddingPaths = [];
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
  await Promise.all([org.waitForFunction(() => location.pathname === "/dashboard", { timeout: 60000 }), org.click("form:has(#password) button[type=submit]")]);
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
  await org.waitForFunction(() => /registration link/i.test(document.body.innerText), { timeout: 30000 });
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

  // ---------- Offline check-in: organizer's device ----------
  // Dashboard pages stream behind a loading skeleton, so a server redirect arrives as a navigation a moment after load
  const redirectedFrom = (page, path) => page.waitForFunction((p) => location.pathname !== p, { timeout: 10000 }, path).catch(() => {});
  const waitText = (page, re, timeout = 40000) => page.waitForFunction((src, flags) => new RegExp(src, flags).test(document.body.innerText), { timeout }, re.source, re.flags);
  const typeCode = async (page, code) => {
    await page.type('input[placeholder^="Ticket code"]', code);
    await page.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Check in").click());
  };
  await sql`update public.events set capacity = 30 where id = ${eventId}`; // the sold-out test is done; make room
  const [{ id: regularId }] = await sql`select id from public.ticket_types where event_id = ${eventId} and name = 'Regular'`;
  const extra = ["Offline Alpha", "Offline Bravo", "Gate Delta", "Gate Echo"];
  const register2 = async (name, n) => sql`select public.create_registration(${eventId}, ${regularId}, ${name}, ${"+234807000000" + n}, '', '{}'::jsonb, 0, 0)`;
  for (const [i, name] of extra.entries()) await register2(name, i + 1);
  const codeOf = async (name) => (await sql`select t.code from public.tickets t join public.registrations r on r.id = t.registration_id where r.event_id = ${eventId} and r.full_name = ${name}`)[0].code;
  const ticketRow = async (code) => (await sql`select checked_in_at, checked_in_by, checked_in_via from public.tickets where code = ${code}`)[0];
  const codes = Object.fromEntries(await Promise.all(extra.map(async (n) => [n, await codeOf(n)])));

  await org.goto(`${APP}/dashboard/events/${eventId}/checkin`, { waitUntil: "networkidle2" });
  await waitText(org, /Guest list on this device: [0-9]+ guests/);
  const onlineStatus = await org.$eval('[data-testid="status"]', (el) => el.innerText);
  step("the scanner downloads the guest list while online (6 ticketed guests)", /Online/.test(onlineStatus) && /: 6 guests/.test(onlineStatus), onlineStatus);

  await org.setOfflineMode(true);
  await waitText(org, /Offline\./);
  await typeCode(org, codes["Offline Alpha"]);
  await waitText(org, /welcome!/i);
  const alphaScannedAt = Date.now();
  const alphaText = await text(org);
  step("OFFLINE: a guest is welcomed from the list on the device and the scan is queued", /Offline Alpha/.test(alphaText) && /1 check-in will be sent/.test(alphaText), alphaText.slice(0, 400));
  step("OFFLINE: nothing reached the server yet", (await ticketRow(codes["Offline Alpha"])).checked_in_at === null);
  await org.screenshot({ path: shots + "8a-offline-checkin.png" });
  await typeCode(org, codes["Offline Alpha"]);
  await waitText(org, /already checked in/i);
  step("OFFLINE: scanning the same ticket again is flagged, not queued twice", /1 check-in will be sent/.test(await text(org)));
  await typeCode(org, "ARY-ZZZZZZ");
  await waitText(org, /not on this device/i);
  step("OFFLINE: an unknown ticket says it is not on the device's list", true);
  await typeCode(org, codes["Offline Bravo"]);
  await waitText(org, /Offline Bravo/);
  step("OFFLINE: a second guest is queued (2 waiting)", /2 check-ins will be sent/.test(await text(org)));
  // Meanwhile another gate (with signal) checks Bravo in first
  await sql`update public.tickets set checked_in_at = now() - interval '3 minutes' where code = ${codes["Offline Bravo"]}`;

  await org.setOfflineMode(false);
  await waitText(org, /Everything is synced/);
  const alpha = await ticketRow(codes["Offline Alpha"]);
  const bravo = await ticketRow(codes["Offline Bravo"]);
  step("BACK ONLINE: the queued check-in reached the server, recorded under the organizer", !!alpha.checked_in_at && alpha.checked_in_by === userId, JSON.stringify(alpha));
  const alphaAt = new Date(alpha.checked_in_at).getTime();
  step("BACK ONLINE: the scan time is when it happened, not when it synced", Math.abs(alphaAt - alphaScannedAt) < 8000 && Date.now() - alphaAt > 1500, `scan ${alphaScannedAt} stored ${alphaAt} now ${Date.now()}`);
  step("BACK ONLINE: the other gate's earlier check-in wins and is not overwritten", bravo.checked_in_by === null && Date.now() - new Date(bravo.checked_in_at).getTime() > 2 * 60 * 1000, JSON.stringify(bravo));
  const notices = await org.$eval('[data-testid="notices"]', (el) => el.innerText).catch(() => "");
  step("BACK ONLINE: the device reports the conflict by guest name", /already been checked in at another gate/.test(notices) && /Offline Bravo/.test(notices), notices);
  await org.screenshot({ path: shots + "8b-synced-conflict.png" });
  await register2("Late Foxtrot", 9); // registers after the list was downloaded
  const foxtrotCode = await codeOf("Late Foxtrot");
  await typeCode(org, foxtrotCode);
  await waitText(org, /Late Foxtrot/);
  const foxtrot = await ticketRow(foxtrotCode);
  step("ONLINE: a guest not on the device's list is checked in through the server", !!foxtrot.checked_in_at && foxtrot.checked_in_by === userId, JSON.stringify(foxtrot));

  // ---------- Gate link: a volunteer with no account ----------
  await org.goto(`${APP}/dashboard/events/${eventId}/gate`, { waitUntil: "networkidle2" });
  step("the gate-links page warns that links can save the guest list on a phone", /Only share these links with people you trust/.test(await text(org)) && /saves the guest list/.test(await text(org)));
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
  // ---------- Offline check-in: a volunteer's phone on a gate link ----------
  await waitText(volunteer, /Guest list on this device: [0-9]+ guests/);
  await volunteer.setOfflineMode(true);
  await waitText(volunteer, /Offline\./);
  await typeCode(volunteer, codes["Gate Delta"]);
  await waitText(volunteer, /welcome!/i);
  const deltaText = await text(volunteer);
  step("GATE OFFLINE: a volunteer checks a guest in from the device's list; phone stays masked", /Gate Delta/.test(deltaText) && deltaText.includes("••••0003") && !deltaText.includes("807000000"), deltaText.slice(0, 300));
  step("GATE OFFLINE: not on the server yet", (await ticketRow(codes["Gate Delta"])).checked_in_at === null);
  await volunteer.setOfflineMode(false);
  await waitText(volunteer, /Everything is synced/);
  const delta = await ticketRow(codes["Gate Delta"]);
  step("GATE BACK ONLINE: synced and recorded against the gate link, not a person", !!delta.checked_in_at && !!delta.checked_in_via && delta.checked_in_by === null, JSON.stringify(delta));

  // Reload with no signal: needs the service worker (production builds only)
  const swTarget = browser.targets().find((t) => t.type() === "service_worker" && t.url().startsWith(APP));
  if (!swTarget) {
    console.log("  skip GATE OFFLINE RELOAD: no service worker (only registered in production builds)");
  } else {
    try {
      await volunteer.reload({ waitUntil: "networkidle2" }); // controlled by the worker now: it caches the page and its scripts
      await waitText(volunteer, /Guest list on this device/);
      const sw = await swTarget.createCDPSession();
      await sw.send("Network.enable");
      await sw.send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
      await volunteer.setOfflineMode(true);
      await volunteer.reload({ waitUntil: "domcontentloaded", timeout: 30000 });
      await waitText(volunteer, /Offline\./);
      step("GATE OFFLINE RELOAD: the scanner page loads with no signal and remembers the guest list", /Checking guests in from the list on this device/.test(await text(volunteer)), (await text(volunteer)).slice(0, 300));
      await typeCode(volunteer, codes["Gate Echo"]);
      await waitText(volunteer, /Gate Echo/);
      await volunteer.screenshot({ path: shots + "8c-offline-reload.png" });
      await sw.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
      await volunteer.setOfflineMode(false);
      await waitText(volunteer, /Everything is synced/);
      step("GATE OFFLINE RELOAD: a check-in made after the reload synced when signal returned", !!(await ticketRow(codes["Gate Echo"])).checked_in_at);
    } catch (err) {
      step("GATE OFFLINE RELOAD works", false, String(err.message).slice(0, 300));
    }
  }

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

  // ---------- Planning: vendors, tasks, budget ----------
  const clickButton = (page, label) => page.evaluate((l) => { const b = [...document.querySelectorAll("button")].find((x) => x.textContent.trim().includes(l)); if (b) b.click(); return !!b; }, label);
  const pageErrors2 = pageErrors.length;

  await org.goto(`${APP}/dashboard/vendors`, { waitUntil: "networkidle2" });
  await org.type("#name", "Mama Put Catering");
  await org.type("#phone", "0803 123 4567");
  await clickButton(org, "Save vendor");
  await waitText(org, /Mama Put Catering/);
  step("a vendor is saved to the workspace", /Catering & drinks/.test(await text(org)) && /Used on 0 costs and 0 tasks/.test(await text(org)), (await text(org)).slice(0, 300));

  await org.goto(`${APP}/dashboard/events/${eventId}/tasks`, { waitUntil: "networkidle2" });
  await clickButton(org, "Add a starter checklist");
  await waitText(org, /0 of 12 done/);
  const starter = await text(org);
  step("the wedding starter checklist adds 12 tasks; steps already past are due today, not overdue", /aso-ebi/.test(starter) && !/overdue/i.test(starter) && /Due /.test(starter), starter.replace(/\n+/g, " | ").slice(0, 400));
  step("the starter checklist can't be added twice", (await org.evaluate(() => [...document.querySelectorAll("button")].some((b) => b.textContent.includes("starter checklist")))) === false);
  await org.type("#title", "Confirm the DJ's set-up time");
  await org.$eval("#dueOn", (el, v) => { el.value = v; }, tomorrowLagos);
  await org.type("#assignee", "Tola");
  await org.select("#vendorId", await org.$eval('#vendorId option:nth-child(2)', (o) => o.value));
  await clickButton(org, "Add task");
  await waitText(org, /0 of 13 done/);
  step("a custom task with a due date, assignee and vendor is added", /Confirm the DJ/.test(await text(org)) && /Tola/.test(await text(org)) && /Mama Put Catering/.test(await text(org)));
  await org.click('button[aria-label^="Mark done: Agree the date, venue"]');
  await waitText(org, /1 of 13 done/);
  step("ticking a task moves it to Done and updates the count", /1 of 13 done/.test(await text(org)) && /Done/.test(await text(org)));
  await org.reload({ waitUntil: "networkidle2" });
  step("task progress survives a reload", /1 of 13 done/.test(await text(org)));
  await org.screenshot({ path: shots + "9a-tasks.png", fullPage: true });

  await org.goto(`${APP}/dashboard/events/${eventId}/budget`, { waitUntil: "networkidle2" });
  await org.type("#budget", "1000000");
  await clickButton(org, "Save budget");
  await waitText(org, /Budget\s*₦1,000,000/i);
  await org.type("#name", "Catering for 300 guests");
  await org.type("#estimate", "600000");
  await org.type("#agreed", "550000");
  await org.select("#vendorId", await org.$eval('#vendorId option:nth-child(2)', (o) => o.value));
  await clickButton(org, "Add cost");
  await waitText(org, /Catering for 300 guests/);
  const afterCost = await text(org);
  step("an agreed price counts instead of the estimate (committed ₦550,000, ₦550,000 to pay)", /Committed\s*₦550,000/i.test(afterCost) && /₦550,000 to pay/.test(afterCost) && /Mama Put Catering/.test(afterCost), afterCost.replace(/\n+/g, " | ").slice(0, 400));
  await org.evaluate(() => [...document.querySelectorAll("summary")].find((x) => x.textContent.includes("Record a payment")).click());
  await org.type('details input[name="amount"]', "200000");
  await org.type('details input[name="note"]', "Deposit");
  await clickButton(org, "Save payment");
  await waitText(org, /Paid so far\s*₦200,000/i);
  const afterPayment = await text(org);
  step("a payment updates paid (₦200,000), to-pay (₦350,000) and the cost's own balance", /Still to pay\s*₦350,000/i.test(afterPayment) && /₦350,000 to pay/.test(afterPayment) && /Deposit/.test(afterPayment), afterPayment.replace(/\n+/g, " | ").slice(0, 500));

  await org.type("#name", "Photographer");
  await org.type("#estimate", "300000");
  await clickButton(org, "Add cost");
  await waitText(org, /Committed\s*₦850,000/i);
  step("a cost with only an estimate is committed at the estimate (₦550,000 + ₦300,000)", true);
  await org.type("#name", "Hall hire");
  await org.type("#agreed", "400000");
  await clickButton(org, "Add cost");
  await waitText(org, /over your budget/);
  step("going over the overall budget is called out (₦1,250,000 vs ₦1,000,000)", /₦250,000 over your budget/.test(await text(org)), (await text(org)).slice(0, 300));
  await org.screenshot({ path: shots + "9b-budget.png", fullPage: true });
  await org.evaluate(() => [...[...document.querySelectorAll("article")].find((a) => a.innerText.includes("Hall hire")).querySelectorAll("button")].find((b) => b.textContent.trim() === "Remove cost").click());
  await waitText(org, /Committed\s*₦850,000/i);
  step("removing a cost updates the totals and clears the warning", !/over your budget/.test(await text(org)) && !/Hall hire/.test(await text(org)));

  await org.goto(`${APP}/dashboard/vendors`, { waitUntil: "networkidle2" });
  await waitText(org, /Used on 1 cost and 1 task/);
  await clickButton(org, "Remove");
  await waitText(org, /No vendors yet/);
  await org.goto(`${APP}/dashboard/events/${eventId}/budget`, { waitUntil: "networkidle2" });
  step("removing a vendor keeps its costs and payments (just without the vendor name)", /Catering for 300 guests/.test(await text(org)) && /Paid so far\s*₦200,000/i.test(await text(org)) && !/Mama Put Catering/.test(await text(org)));
  step("no JavaScript errors on the planning pages", pageErrors.length === pageErrors2, pageErrors.slice(pageErrors2).join(" | "));

  // ---------- Team: invite a staff member ----------
  org.on("dialog", (d) => d.accept());
  const makeUser = async (mail, name) => {
    const r = await fetch(`${SB}/auth/v1/admin/users`, { method: "POST", headers: adminHeaders, body: JSON.stringify({ email: mail, password, email_confirm: true, user_metadata: { full_name: name } }) });
    const u = await r.json();
    extraUserIds.push(u.id);
    return u.id;
  };
  const kemiEmail = `ariya-e2e-kemi-${stamp}@example.com`;
  const intruderEmail = `ariya-e2e-intruder-${stamp}@example.com`;
  const kemiId = await makeUser(kemiEmail, "Kemi Gatelead");
  await makeUser(intruderEmail, "Ivy Intruder");
  const logIn = async (page, mail) => {
    await page.type("#email", mail);
    await page.type("#password", password);
    await page.evaluate(() => document.querySelector("form:has(#password) button[type=submit]").click());
  };

  await org.goto(`${APP}/dashboard/team`, { waitUntil: "networkidle2" });
  await org.type("#label", "Kemi, gate lead");
  await org.type("#email", kemiEmail);
  await clickButton(org, "Create invite link");
  await waitText(org, /Kemi, gate lead/);
  const waiting = await text(org);
  const inviteUrl = await org.$eval('input[aria-label="Invite link for staff"]', (el) => el.value);
  step("the owner creates a staff invite locked to Kemi's email", /\/invite\/[a-f0-9]{36}$/.test(inviteUrl) && waiting.includes(`only for ${kemiEmail}`), waiting.slice(0, 300));

  const kemi = await (await browser.createBrowserContext()).newPage();
  await kemi.setViewport({ width: 1100, height: 900 });
  await kemi.goto(inviteUrl, { waitUntil: "networkidle2" });
  const invited = await text(kemi);
  step("signed-out, the invite link shows the workspace and role and offers log in / sign up", /invited to join/i.test(invited) && /E2E Tester's events/.test(invited) && /Staff/.test(invited) && /Log in to join/.test(invited) && /Create an account/.test(invited), invited.slice(0, 300));
  await kemi.screenshot({ path: shots + "10a-invite.png" });

  // Someone else with the link can't use it
  const ivy = await (await browser.createBrowserContext()).newPage();
  await ivy.goto(`${APP}/login?next=${encodeURIComponent(new URL(inviteUrl).pathname)}`, { waitUntil: "networkidle2" });
  await logIn(ivy, intruderEmail);
  await ivy.waitForFunction(() => location.pathname.startsWith("/invite/"), { timeout: 40000 });
  await clickButton(ivy, "Join");
  await waitText(ivy, /different email address/);
  step("a different account can't use an email-locked invite", true);

  // Kemi logs in from the link and joins
  await clickButton(kemi, "Log in to join").catch(() => {});
  await kemi.evaluate(() => [...document.querySelectorAll("a")].find((a) => a.textContent.includes("Log in to join")).click());
  await kemi.waitForFunction(() => location.pathname === "/login", { timeout: 30000 });
  await logIn(kemi, kemiEmail);
  await kemi.waitForFunction(() => location.pathname.startsWith("/invite/"), { timeout: 40000 });
  await waitText(kemi, /Signed in as/);
  step("after logging in she is brought back to the invite", /Join E2E Tester's events/.test(await text(kemi)));
  await clickButton(kemi, "Join");
  await kemi.waitForFunction(() => location.pathname === "/dashboard", { timeout: 40000 });
  await waitText(kemi, /E2E Wedding of Ada/);
  const nav = await kemi.$$eval("header nav a", (els) => els.map((e) => e.innerText.trim()));
  step("Kemi joins as staff and lands in the owner's workspace, seeing its events", nav.join() === "Events", `${nav.join()} | ${(await text(kemi)).slice(0, 200)}`);
  const switcher = await kemi.$eval("header summary", (el) => el.innerText).catch(() => "");
  step("a person in two workspaces gets a workspace switcher showing the current one", /E2E Tester's events/.test(switcher), switcher);
  await kemi.screenshot({ path: shots + "10b-staff-dashboard.png" });

  // What staff can and can't see
  await kemi.goto(`${APP}/dashboard/events/${eventId}`, { waitUntil: "networkidle2" });
  const staffEvent = await text(kemi);
  step("staff see the guests and the check-in, but no earnings, CSV export or gate-link management", /Check-in/.test(staffEvent) && /Confirmed guests/i.test(staffEvent) && !/earnings/i.test(staffEvent) && !/Export CSV/.test(staffEvent) && !/Gate links/.test(staffEvent), staffEvent.slice(0, 300));
  const csvStatus = await kemi.evaluate(async (id) => (await fetch(`/dashboard/events/${id}/guests.csv`)).status, eventId);
  step("staff can't download the guest CSV (it has amounts and contact details)", csvStatus === 403, String(csvStatus));
  await kemi.goto(`${APP}/dashboard/events/${eventId}/tasks`, { waitUntil: "networkidle2" });
  await kemi.click('button[aria-label^="Mark done: Book the venue"]');
  await waitText(kemi, /2 of 13 done/);
  step("staff can tick off tasks", true);
  step("staff can't add tasks", (await kemi.$("#title")) === null);
  await kemi.goto(`${APP}/dashboard/events/${eventId}/budget`, { waitUntil: "networkidle2" });
  await redirectedFrom(kemi, `/dashboard/events/${eventId}/budget`);
  step("the budget redirects staff away", kemi.url().endsWith("/tasks"), kemi.url());
  for (const path of ["/dashboard/credits", "/dashboard/team", "/dashboard/vendors"]) {
    await kemi.goto(`${APP}${path}`, { waitUntil: "networkidle2" });
    await redirectedFrom(kemi, path);
    step(`${path} sends staff back to the dashboard`, new URL(kemi.url()).pathname === "/dashboard", kemi.url());
  }
  await kemi.goto(`${APP}/dashboard/events/${eventId}/checkin`, { waitUntil: "networkidle2" });
  step("staff can use the check-in scanner", /Check-in/.test(await text(kemi)) && (await kemi.$('input[placeholder^="Ticket code"]')) !== null);

  // The owner's view of the team, and a used link
  await org.goto(`${APP}/dashboard/team`, { waitUntil: "networkidle2" });
  const teamText = await text(org);
  const members = await org.$$eval('[data-testid="member"]', (els) => els.map((e) => e.innerText.replace(/\s+/g, " ")));
  step("the team page lists Kemi with her email as staff, and the invite is no longer pending", members.length === 2 && members.some((m) => m.includes("Kemi Gatelead") && m.includes(kemiEmail)) && !/Waiting to be accepted/.test(teamText), JSON.stringify(members));
  const reuse = await (await browser.createBrowserContext()).newPage();
  await reuse.goto(inviteUrl, { waitUntil: "networkidle2" });
  step("a used invite link can't be used again", /isn't active/.test(await text(reuse)) && /already been used/.test(await text(reuse)), (await text(reuse)).slice(0, 200));

  // Promote, then remove
  await org.select('select[aria-label^="Role for Kemi"]', "admin");
  await org.evaluate(() => [...document.querySelectorAll('[data-testid="member"]')].find((m) => m.innerText.includes("Kemi")).querySelector("button").click());
  for (let i = 0; i < 20; i++) {
    const [{ role }] = await sql`select role from public.organization_members where user_id = ${kemiId} and org_id = (select org_id from public.events where id = ${eventId})`;
    if (role === "admin") break;
    await sleep(1000);
  }
  await kemi.goto(`${APP}/dashboard`, { waitUntil: "networkidle2" });
  const adminNav = await kemi.$$eval("header nav a", (els) => els.map((e) => e.innerText.trim()));
  step("promoting her to admin opens Vendors, Team and Credits, but not Payouts", adminNav.join() === "Events,Vendors,Team,Credits", adminNav.join());
  await org.goto(`${APP}/dashboard/team`, { waitUntil: "networkidle2" });
  await org.evaluate(() => [...document.querySelectorAll('[data-testid="member"]')].find((m) => m.innerText.includes("Kemi")).querySelector("button.text-danger, form button[class*=danger]").click());
  await waitText(org, /People \(1\)/);
  const gone = (await sql`select count(*)::int n from public.organization_members where user_id = ${kemiId} and org_id = (select org_id from public.events where id = ${eventId})`)[0].n;
  step("the owner removes Kemi and her membership is gone", gone === 0);
  await kemi.goto(`${APP}/dashboard`, { waitUntil: "networkidle2" });
  const afterRemoval = await text(kemi);
  step("removed, Kemi is back to her own empty workspace and sees none of the events", !/E2E Wedding of Ada/.test(afterRemoval) && /No events yet/.test(afterRemoval) && (await kemi.$("header summary")) === null, afterRemoval.slice(0, 200));
  const gone404 = await kemi.goto(`${APP}/dashboard/events/${eventId}`, { waitUntil: "networkidle2" });
  const goneText = await text(kemi);
  step("and the event page is no longer reachable for her", gone404.status() === 404 || /could not be found|not found/i.test(goneText), `${gone404.status()} ${kemi.url()} ${goneText.replace(/\s+/g, " ").slice(0, 400)}`);

  // Someone with no access to the event must get "not found" on every one of its screens
  const blocked = [];
  for (const sub of ["", "/tasks", "/budget", "/gate", "/checkin", "/messages", "/wedding", "/wedding/aso-ebi", "/wedding/gifts"]) {
    const res = await kemi.goto(`${APP}/dashboard/events/${eventId}${sub}`, { waitUntil: "networkidle2" });
    const t = await text(kemi);
    if (!(res.status() === 404 || /could not be found/i.test(t)) || /Export CSV|Gate links|earnings/i.test(t)) blocked.push(sub || "/");
  }
  const csvOutsider = await kemi.evaluate(async (id) => (await fetch(`/dashboard/events/${id}/guests.csv`)).status, eventId);
  const weddingCsvOutsider = await kemi.evaluate(async (id) => [(await fetch(`/dashboard/events/${id}/wedding/gifts.csv`)).status, (await fetch(`/dashboard/events/${id}/wedding/aso-ebi.csv`)).status], eventId);
  step("a person with no access gets 'not found' on every screen of the event, and the CSV is refused", blocked.length === 0 && csvOutsider === 404 && weddingCsvOutsider.every((c) => c === 404), `leaking: ${blocked.join(", ")} csv: ${csvOutsider} ${weddingCsvOutsider}`);

// ---------- Couple's page: publish, photo upload through the real server, public view ----------
  await org.goto(`${APP}/dashboard/events/${eventId}/wedding`, { waitUntil: "networkidle2" });
  await org.type("#coupleNames", "Ife & Kunle");
  await org.type("#story", "Two friends and a very long story.");
  await org.click('input[name="published"]');
  await org.evaluate(() => document.querySelector("#coupleNames").form.requestSubmit());
  await org.waitForFunction(() => /Saved./.test(document.body.innerText), { timeout: 30000 });
  const pngPath = `${tmpdir()}/ariya-e2e-live-photo-${stamp}.png`;
  makePng(3000, 2000, pngPath);
  await (await org.$('[data-testid="photo-input"]')).uploadFile(pngPath);
  await org.waitForFunction(() => document.querySelectorAll('[data-testid="photos"] img').length === 1, { timeout: 90000 });
  const livePhoto = (await sql`select path from public.wedding_photos where event_id = ${eventId}`)[0];
  weddingPaths.push(livePhoto?.path);
  step("a 3000x2000 photo uploads through the deployed app and is stored as a JPEG", /.jpg$/.test(livePhoto?.path ?? ""), JSON.stringify(livePhoto));
  await guest.goto(`${APP}/w/${slug}`, { waitUntil: "networkidle2" });
  // Gallery photos load lazily, so bring them into view first
  await guest.evaluate(() => document.querySelectorAll("img").forEach((i) => i.scrollIntoView()));
  await sleep(2500);
  const liveImgs = await guest.evaluate(() => [...document.images].map((i) => i.complete && i.naturalWidth > 0));
  step("the public couple's page shows the names, story and photo", /Ife & Kunle/.test(await text(guest)) && /very long story/.test(await text(guest)) && liveImgs.length >= 1 && liveImgs.every(Boolean), JSON.stringify(liveImgs));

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

  // Guests added straight in the database skip the "deliver now" step the app does after a signup; the
  // scheduler delivers them on its next tick, so trigger one the way it does
  if (process.env.CRON_SECRET) await fetch(`${APP}/api/cron/tick`, { headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` } }).catch(() => {});

  // ---------- Automation outbox ----------
  let rows = [];
  for (let i = 0; i < 20; i++) {
    rows = await sql`select event_type, status, attempts, last_error from public.automation_outbox where payload->'event'->>'id' = ${eventId} order by id`;
    if (rows.length >= 3 && rows.every((r) => r.status === "sent")) break;
    await sleep(2000);
  }
  const summary = rows.map((r) => `${r.event_type}:${r.status}`).join(", ");
  step("outbox queued event.published + a registration.confirmed per guest", rows.filter((r) => r.event_type === "event.published").length === 1 && rows.filter((r) => r.event_type === "registration.confirmed").length === 2 + extra.length + 1, summary);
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
  for (const path of weddingPaths.filter(Boolean)) await fetch(`${SB}/storage/v1/object/wedding-photos/${path}`, { method: "DELETE", headers: { apikey: SECRET, Authorization: `Bearer ${SECRET}` } }).catch(() => {});
  for (const id of extraUserIds) await fetch(`${SB}/auth/v1/admin/users/${id}`, { method: "DELETE", headers: adminHeaders });
  if (userId) {
    await fetch(`${SB}/auth/v1/admin/users/${userId}`, { method: "DELETE", headers: adminHeaders });
    const [left] = await sql`select (select count(*)::int from public.organizations where owner_id = ${userId}) orgs, (select count(*)::int from public.events where id = ${eventId ?? "00000000-0000-0000-0000-000000000000"}) events, (select count(*)::int from auth.users where id = ${userId}) users`;
    step("cleanup left nothing behind", left.orgs === 0 && left.events === 0 && left.users === 0, JSON.stringify(left));
  }
  await sql.end();
  console.log(`\n${passed} passed, ${failures.length} failed${failures.length ? ": " + failures.join("; ") : ""}`);
  process.exitCode = failures.length ? 1 : 0;
}
