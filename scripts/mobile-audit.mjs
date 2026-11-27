// Mobile audit: seeds a data-rich wedding for a throwaway user, then opens every screen at phone and
// tablet widths in a real browser and reports what breaks: horizontal overflow, tap targets under 40px,
// inputs under 16px (iOS zooms on focus), tiny text, and a missing viewport tag. Screenshots go to
// .e2e-output/mobile/ (gitignored). Everything it creates is deleted at the end.
//
// Usage: npm run build && npm start   (another terminal), then npm run test:mobile
//   AUDIT_WIDTHS=390,768   limit the widths      AUDIT_ONLY=landing,e-page   limit the screens
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import puppeteer from "puppeteer-core";
import { makePng } from "./make-png.mjs";

const APP = process.env.E2E_APP_URL ?? "http://localhost:3000";
const BROWSER = [process.env.BROWSER_PATH, "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/google-chrome", "/usr/bin/chromium"].find((p) => p && existsSync(p));
if (!BROWSER) throw new Error("No Edge/Chrome found. Set BROWSER_PATH.");
const SB = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SECRET = process.env.SUPABASE_SERVICE_ROLE_KEY;
const out = fileURLToPath(new URL("../.e2e-output/mobile/", import.meta.url));
mkdirSync(out, { recursive: true });
const WIDTHS = (process.env.AUDIT_WIDTHS ?? "360,390,768").split(",").map(Number);
const ONLY = process.env.AUDIT_ONLY?.split(",");
const stamp = Date.now();
const email = `ariya-mobile-${stamp}@example.com`;
const password = `Mob-${stamp}-Pw!`;
const adminHeaders = { apikey: SECRET, "Content-Type": "application/json" };
const sql = postgres(process.env.SUPABASE_DB_URL, { ssl: "require", max: 1 });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lagosDay = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos" }).format(d);
const inDays = (n) => lagosDay(new Date(Date.now() + n * 24 * 3600e3));

const PHONE = { isMobile: true, hasTouch: true, deviceScaleFactor: 2 };
const heightFor = (w) => (w >= 700 ? 1024 : w <= 360 ? 740 : 844);

// Runs inside the page: returns what is wrong at the current width.
function auditInPage(nominal) {
  // Not window.innerWidth: in phone emulation the browser widens the layout viewport to fit overflowing
  // content, so innerWidth would agree with the very overflow we are looking for.
  const vw = nominal;
  const doc = document.scrollingElement;
  const label = (el) => {
    const t = (el.innerText || el.getAttribute("aria-label") || el.getAttribute("placeholder") || "").trim().replace(/\s+/g, " ").slice(0, 40);
    const cls = typeof el.className === "string" ? el.className.trim().split(/\s+/).slice(0, 3).join(".") : "";
    return `${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}${cls ? "." + cls : ""}${t ? ` "${t}"` : ""}`;
  };
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return false;
    const s = getComputedStyle(el);
    return s.display !== "none" && s.visibility !== "hidden" && s.opacity !== "0";
  };
  // An element wider than the screen is only a problem if nothing between it and the page clips it
  const clipped = (el) => {
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (/(hidden|clip|auto|scroll)/.test(s.overflowX) && p.getBoundingClientRect().right <= vw + 1 && p.getBoundingClientRect().left >= -1) return true;
    }
    return false;
  };
  const all = [...document.body.querySelectorAll("*")].filter(visible);
  const wide = all.filter((el) => {
    const r = el.getBoundingClientRect();
    return (r.right > vw + 1 || r.left < -1) && !clipped(el) && getComputedStyle(el).position !== "fixed";
  });
  const overflowers = wide.filter((el) => !wide.some((o) => o !== el && o.contains(el))).slice(0, 8).map((el) => {
    const r = el.getBoundingClientRect();
    return `${label(el)} [${Math.round(r.left)}..${Math.round(r.right)}]`;
  });
  const interactive = [...document.querySelectorAll("a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button]")].filter(visible);
  const inlineText = (el) => el.tagName === "A" && getComputedStyle(el).display === "inline" && /^(P|LI|SPAN|DIV|SMALL|LABEL)$/.test(el.parentElement.tagName) && el.parentElement.innerText.trim() !== el.innerText.trim();
  const small = interactive
    .filter((el) => !el.closest("[aria-hidden=true]") && !el.matches(".sr-only") && !inlineText(el) && !(el.type === "checkbox" || el.type === "radio"))
    // The hit area is the element, or the larger invisible ::after the "tap" utility adds
    .map((el) => {
      const r = el.getBoundingClientRect();
      const a = getComputedStyle(el, "::after");
      const grown = a.content !== "none" && a.position === "absolute";
      return { el, w: Math.max(r.width, grown ? parseFloat(a.width) || 0 : 0), h: Math.max(r.height, grown ? parseFloat(a.height) || 0 : 0) };
    })
    .filter(({ w, h }) => Math.min(w, h) < 40)
    .map(({ el, w, h }) => `${label(el)} ${Math.round(w)}x${Math.round(h)}`);
  const smallChecks = interactive
    .filter((el) => el.type === "checkbox" || el.type === "radio")
    .filter((el) => {
      const box = (el.closest("label") ?? el).getBoundingClientRect();
      return Math.min(box.width, box.height) < 40;
    })
    .map((el) => label(el.closest("label") ?? el));
  const zoomy = interactive
    .filter((el) => /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) && !/(checkbox|radio|submit|button|file|hidden)/.test(el.type))
    .filter((el) => parseFloat(getComputedStyle(el).fontSize) < 16)
    .map((el) => `${label(el)} ${getComputedStyle(el).fontSize}`);
  const tiny = all
    .filter((el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && !el.closest("[aria-hidden=true]"))
    .filter((el) => parseFloat(getComputedStyle(el).fontSize) < 12)
    .map((el) => `${label(el)} ${getComputedStyle(el).fontSize}`);
  return {
    vw,
    scrollWidth: doc.scrollWidth,
    pageOverflow: doc.scrollWidth > vw + 1,
    viewportTag: !!document.querySelector('meta[name="viewport"]'),
    // Cards that fade in on scroll and never did, after the whole page was scrolled through
    unrevealed: document.querySelectorAll(".scroll-reveal:not(.in)").length,
    overflowers,
    small: small.slice(0, 12),
    smallCount: small.length,
    smallChecks: smallChecks.slice(0, 6),
    zoomy: zoomy.slice(0, 8),
    zoomyCount: zoomy.length,
    tiny: [...new Set(tiny)].slice(0, 8),
    height: doc.scrollHeight,
  };
}

const results = [];
let userId, eventId, browser;
const storagePaths = [];
try {
  const created = await fetch(`${SB}/auth/v1/admin/users`, { method: "POST", headers: adminHeaders, body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { full_name: "Chukwuemeka Oluwaseun Adebayo-Okonkwo" } }) });
  userId = (await created.json()).id;
  if (!userId) throw new Error("could not create the test user");

  const port = 9800 + Math.floor(Math.random() * 150);
  spawn(BROWSER, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${tmpdir()}/ariya-mobile-${stamp}`, "--no-first-run", "--disable-gpu", "--disable-extensions", "about:blank"], { stdio: "ignore", detached: true }).unref();
  for (let i = 0; i < 40 && !browser; i++) {
    await sleep(500);
    browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${port}` }).catch(() => undefined);
  }
  if (!browser) throw new Error("could not attach to the browser");

  // ---------- Organizer: log in and create the event the way a person would, on a phone ----------
  const org = await browser.newPage();
  await org.setViewport({ width: 390, height: 844, ...PHONE });
  const errors = [];
  org.on("pageerror", (e) => errors.push(e.message));
  await org.goto(`${APP}/login`, { waitUntil: "networkidle2" });
  await org.type("#email", email);
  await org.type("#password", password);
  await Promise.all([org.waitForFunction(() => location.pathname === "/dashboard", { timeout: 60000 }), org.click("form:has(#password) button[type=submit]")]);
  await org.waitForFunction(() => document.body.innerText.includes("Your events"), { timeout: 30000 });
  console.log("logged in on a phone");

  await org.goto(`${APP}/dashboard/events/new`, { waitUntil: "networkidle2" });
  await org.type("#title", "Chukwuemeka & Oluwaseun's Traditional Wedding and White Wedding Reception");
  await org.type("#capacity", "300");
  await org.type("#description", "Dress code: aso-ebi (ladies lace and gele, gentlemen george and cap). Gates open at 3pm and the high table is served at 5pm sharp. Please arrive early; parking is limited.");
  await org.$eval("#startsAt", (el, v) => { el.value = v; }, `${inDays(21)}T14:00`);
  await org.type("#venueName", "The Civic Centre, Ozumba Mbadiwe Avenue, Victoria Island");
  await org.type("#city", "Lagos");
  await org.evaluate(() => document.querySelector('input[name="preset_transport"]').click());
  for (let i = 0; i < 2; i++) await org.evaluate(() => document.querySelector("button.text-brand").click());
  const names = await org.$$('input[name="ticketName"]');
  const prices = await org.$$('input[name="ticketPrice"]');
  await names[1].type("VIP (front row, with souvenir)");
  await prices[1].type("25000");
  await names[2].type("Table of ten, gold");
  await prices[2].type("350000");
  await org.screenshot({ path: out + "flow-new-event-filled.png", fullPage: true });
  await Promise.all([
    org.waitForFunction(() => /\/dashboard\/events\/[0-9a-f-]{36}/.test(location.pathname), { timeout: 60000 }),
    org.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent.includes("Create event")).click()),
  ]);
  eventId = org.url().match(/events\/([0-9a-f-]{36})/)[1];
  await org.waitForFunction(() => /registration link/i.test(document.body.innerText), { timeout: 30000 });
  const slug = await org.$eval("input[readonly]", (el) => el.value.split("/e/")[1]);
  console.log("event created on a phone:", slug);

  // ---------- Seed guests, the couple's page, photos, aso-ebi and gifts ----------
  const [{ id: regularId }] = await sql`select id from public.ticket_types where event_id = ${eventId} and name = 'Regular'`;
  const guestNames = ["Adaeze Chidinma Nwankwo-Eze", "Babatunde Olalekan Fashola", "Ngozi Okonkwo", "Funmilayo Adebisi Ogunleye", "Ibrahim Musa", "Temitope Akinwunmi-Balogun", "Chinedu Okeke", "Aisha Bello", "Oluwafemi Adeyemi", "Zainab Abdulkareem", "Emeka Nnamdi Obi", "Yetunde Folasade Coker"];
  for (const [i, n] of guestNames.entries()) {
    await sql`select public.create_registration(${eventId}, ${regularId}, ${n}, ${"+2348070000" + String(100 + i)}, ${i % 3 === 0 ? `guest${i}@example.com` : ""}, '{}'::jsonb, 0, 0)`;
  }

  await sql`insert into public.wedding_pages (event_id, couple_names, tagline, story, dress_code, transfer_details, published, aso_ebi_enabled, gifts_enabled)
    values (${eventId}, ${"Chukwuemeka & Oluwaseun"}, ${"#CheOluForever, two families, one beautiful weekend in Lagos"},
      ${"We met at a friend's housewarming in Yaba, argued about jollof for three hours, and haven't stopped talking since.\n\nSix years, two cities and one very patient set of parents later, we are finally doing it properly: a traditional ceremony on Saturday morning and the white wedding after. Come hungry, come dressed, and come ready to dance.\n\nThank you for being part of our story."},
      ${"Aso-ebi: ladies in the lace and gele, gentlemen in george with a cap. Please keep to the colours."},
      ${"Access Bank, 0123456789, Chukwuemeka Adebayo-Okonkwo"}, true, true, true)
    on conflict (event_id) do update set couple_names = excluded.couple_names, tagline = excluded.tagline, story = excluded.story, dress_code = excluded.dress_code, transfer_details = excluded.transfer_details, published = true, aso_ebi_enabled = true, gifts_enabled = true`;
  const at = (days, h, m = 0) => new Date(`${inDays(days)}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00+01:00`);
  for (const [h, m, t, p] of [[8, 0, "Guests arrive and are seated", "Main hall"], [9, 30, "Traditional ceremony and introduction of families", "Main hall"], [12, 0, "Lunch and cultural performances", "The garden"], [15, 0, "Break and change of outfits", ""], [16, 30, "White wedding ceremony", "Main hall"], [19, 0, "Reception, first dance and cake cutting", "Grand ballroom"]]) {
    await sql`insert into public.wedding_schedule (event_id, starts_at, title, place) values (${eventId}, ${at(21, h, m)}, ${t}, ${p})`;
  }
  const photoCount = 7;
  for (let i = 0; i < photoCount; i++) {
    const local = `${tmpdir()}/ariya-mobile-photo-${stamp}-${i}.png`;
    makePng(i % 2 ? 900 : 1200, i % 2 ? 1200 : 800, local);
    const path = `${eventId}/audit-${stamp}-${i}.png`;
    const res = await fetch(`${SB}/storage/v1/object/wedding-photos/${path}`, { method: "POST", headers: { apikey: SECRET, Authorization: `Bearer ${SECRET}`, "Content-Type": "image/png" }, body: (await import("node:fs")).readFileSync(local) });
    if (!res.ok) throw new Error(`photo upload failed: ${res.status} ${await res.text()}`);
    storagePaths.push(path);
    await sql`insert into public.wedding_photos (event_id, path, caption) values (${eventId}, ${path}, ${i === 0 ? "Our engagement shoot at Lekki Conservation Centre" : ""})`;
  }
  await sql`update public.wedding_pages set cover_path = ${storagePaths[0]} where event_id = ${eventId}`;

  const opts = await sql`insert into public.aso_ebi_options (event_id, name, description, price_kobo, quantity) values
    (${eventId}, 'Ladies lace and gele set', 'Swiss lace in emerald and gold with matching gele, sold per set.', 1500000, 120),
    (${eventId}, 'Gentlemen george and cap (complete native outfit)', 'Premium george fabric, cap included. Sewing not included.', 2200000, 60),
    (${eventId}, 'Children outfit', '', 600000, null) returning id, name, price_kobo`;
  const orderRows = [
    ["Adaeze Chidinma Nwankwo-Eze", 0, 2, "Size 14 and size 12, please. Gele for the taller one.", "paid", true],
    ["Babatunde Olalekan Fashola", 1, 1, "XL, extra length in the sleeves", "paid", false],
    ["Ngozi Okonkwo", 0, 1, "", "paid", false],
    ["Funmilayo Adebisi Ogunleye", 0, 3, "Three sets: sizes 10, 12 and 16. We will pick them up together on Friday at the venue.", "paid", true],
    ["Ibrahim Musa", 1, 1, "", "pending", false],
    ["Temitope Akinwunmi-Balogun", 2, 2, "Ages 4 and 7", "paid", false],
  ];
  const receiptTokens = [];
  for (const [n, oi, q, note, status, collected] of orderRows) {
    const total = Number(opts[oi].price_kobo) * q;
    const fee = Math.min(Math.round(total * 0.025), 200000);
    const [r] = await sql`insert into public.aso_ebi_orders (event_id, option_id, option_name, full_name, phone, email, quantity, note, amount_kobo, fee_kobo, status, collected, paid_at)
      values (${eventId}, ${opts[oi].id}, ${opts[oi].name}, ${n}, ${"+2348090000" + String(100 + receiptTokens.length)}, 'audit@example.com', ${q}, ${note}, ${total}, ${fee}, ${status}, ${collected}, ${status === "paid" ? new Date() : null}) returning receipt_token`;
    receiptTokens.push(r.receipt_token);
  }
  const giftRows = [
    ["Aunty Funmi", 2000000, "God bless your home. Love always, Aunty Funmi", true, false],
    ["The Adeyemi Family", 5000000, "May your love grow stronger with each passing year. We are so proud of you both and cannot wait to celebrate with you on the big day.", true, false],
    ["Anonymous", 1000000, "Wishing you endless joy", true, true],
    ["Dr. Ibrahim Musa", 10000000, "", false, false],
    ["Tosin", 500000, "Private message for the couple only", false, false],
    ["Mama Ngozi's Prayer Group", 3000000, "Isaiah 54:2, enlarge the place of your tent", true, false],
  ];
  const giftTokens = [];
  for (const [n, amt, msg, show, anon] of giftRows) {
    const fee = Math.min(Math.round(amt * 0.025), 200000);
    const [r] = await sql`insert into public.gifts (event_id, giver_name, email, amount_kobo, fee_kobo, message, show_message, anonymous, status, paid_at)
      values (${eventId}, ${n}, 'audit@example.com', ${amt}, ${fee}, ${msg}, ${show}, ${anon}, 'paid', now()) returning receipt_token`;
    giftTokens.push(r.receipt_token);
  }
  console.log("seeded: guests, wedding page, photos, aso-ebi, gifts");

  // Tasks, a team invite and a gate link, through the real UI
  const click = (page, label) => page.evaluate((l) => { const b = [...document.querySelectorAll("button")].find((x) => x.textContent.trim().includes(l)); if (b) b.click(); return !!b; }, label);
  await org.goto(`${APP}/dashboard/events/${eventId}/tasks`, { waitUntil: "networkidle2" });
  await click(org, "Add a starter checklist");
  await org.waitForFunction(() => /of 12 done/.test(document.body.innerText), { timeout: 30000 }).catch(() => {});
  await org.goto(`${APP}/dashboard/team`, { waitUntil: "networkidle2" });
  await click(org, "Create invite link");
  await org.waitForFunction(() => [...document.querySelectorAll("input[readonly]")].some((i) => i.value.includes("/invite/")), { timeout: 30000 });
  const inviteUrl = await org.evaluate(() => [...document.querySelectorAll("input[readonly]")].find((i) => i.value.includes("/invite/")).value);
  await org.goto(`${APP}/dashboard/events/${eventId}/gate`, { waitUntil: "networkidle2" });
  await org.type('input[name="label"]', "Main gate");
  await click(org, "Create link");
  await org.waitForFunction(() => [...document.querySelectorAll("input[readonly]")].some((i) => i.value.includes("/gate/")), { timeout: 30000 });
  const gateUrl = await org.evaluate(() => [...document.querySelectorAll("input[readonly]")].find((i) => i.value.includes("/gate/")).value);

  // A guest registers on a phone (free ticket) to reach the ticket page
  const guestCtx = await browser.createBrowserContext();
  const guest = await guestCtx.newPage();
  await guest.setViewport({ width: 390, height: 844, ...PHONE });
  await guest.goto(`${APP}/e/${slug}`, { waitUntil: "networkidle2" });
  const radios = await guest.$$('input[name="ticketTypeId"]');
  await radios[0].click();
  await guest.type("#fullName", "Oluwadamilare Ogunbanjo-Williams");
  await guest.type("#phone", "0803 000 1111");
  await Promise.all([guest.waitForFunction(() => location.pathname.startsWith("/t/"), { timeout: 60000 }), guest.evaluate(() => document.querySelector("form button[type=submit], form button:not([type])").click())]);
  const ticketPath = new URL(guest.url()).pathname;
  await guestCtx.close();
  console.log("ticket:", ticketPath);

  // ---------- The screens ----------
  const E = `/dashboard/events/${eventId}`;
  const pages = [
    ["landing", "/", false],
    ["login", "/login", false],
    ["signup", "/signup", false],
    ["e-page", `/e/${slug}`, false],
    ["ticket", ticketPath, false],
    ["w-page", `/w/${slug}`, false],
    ["receipt-aso-ebi", `/r/${receiptTokens[0]}`, false],
    ["receipt-gift", `/r/${giftTokens[0]}`, false],
    ["invite", new URL(inviteUrl).pathname, false],
    ["gate-volunteer", new URL(gateUrl).pathname, false],
    ["dashboard", "/dashboard", true],
    ["new-event", "/dashboard/events/new", true],
    ["event", E, true],
    ["checkin", `${E}/checkin`, true],
    ["gate-admin", `${E}/gate`, true],
    ["messages", `${E}/messages`, true],
    ["tasks", `${E}/tasks`, true],
    ["budget", `${E}/budget`, true],
    ["wedding-editor", `${E}/wedding`, true],
    ["wedding-aso-ebi", `${E}/wedding/aso-ebi`, true],
    ["wedding-gifts", `${E}/wedding/gifts`, true],
    ["vendors", "/dashboard/vendors", true],
    ["team", "/dashboard/team", true],
    ["credits", "/dashboard/credits", true],
    ["payouts", "/dashboard/payouts", true],
  ].filter(([name]) => !ONLY || ONLY.includes(name));

  const guestCtx2 = await browser.createBrowserContext();
  for (const w of WIDTHS) {
    const h = heightFor(w);
    const anon = await guestCtx2.newPage();
    await anon.setViewport({ width: w, height: h, ...PHONE });
    await org.setViewport({ width: w, height: h, ...PHONE });
    for (const [name, path, authed] of pages) {
      const page = authed ? org : anon;
      await page.goto(`${APP}${path}`, { waitUntil: "networkidle2" }).catch(() => {});
      await sleep(500);
      // Scroll through so reveal-on-scroll content and lazy images are in place
      await page.evaluate(async () => {
        const step = Math.max(240, innerHeight * 0.5);
        for (let y = 0; y < document.scrollingElement.scrollHeight; y += step) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 220)); }
        // Large photos paint in tiles while they decode; wait so the screenshot shows the finished page
        await Promise.all([...document.images].map((i) => i.decode().catch(() => {})));
        scrollTo(0, 0);
        await new Promise((r) => setTimeout(r, 400));
      });
      const report = await page.evaluate(auditInPage, w);
      const bad = report.pageOverflow || report.overflowers.length || !report.viewportTag || report.unrevealed;
      results.push({ name, width: w, path, ...report });
      console.log(`${bad ? "FAIL" : "ok  "} ${String(w).padStart(3)}  ${name.padEnd(16)} scrollW ${report.scrollWidth}${report.overflowers.length ? "  OVERFLOW: " + report.overflowers.slice(0, 3).join(" | ") : ""}${report.unrevealed ? `  UNREVEALED: ${report.unrevealed}` : ""}`);
      await page.screenshot({ path: `${out}${name}-${w}.png`, fullPage: true }).catch(() => {});
      // AUDIT_SLICES=390 also saves that width as phone-screen-sized crops, which are easier to read than a tall page
      if (Number(process.env.AUDIT_SLICES) === w) {
        const n = Math.min(Math.ceil(report.height / h), Number(process.env.AUDIT_MAXSLICES ?? 6));
        for (let i = 0; i < n; i++) {
          await page.screenshot({ path: `${out}${name}-${w}-s${i + 1}.png`, captureBeyondViewport: true, clip: { x: 0, y: i * h, width: w, height: Math.min(h, report.height - i * h) } }).catch(() => {});
        }
      }
    }
    await anon.close();
  }
  await guestCtx2.close();
  if (errors.length) console.log("page errors:", errors.slice(0, 5).join(" | "));
} finally {
  writeFileSync(out + "report.json", JSON.stringify(results, null, 1));
  await browser?.close().catch(() => {});
  if (eventId) await sql`delete from public.automation_outbox where payload->'event'->>'id' = ${eventId}`.catch(() => {});
  for (const p of storagePaths) await fetch(`${SB}/storage/v1/object/wedding-photos/${p}`, { method: "DELETE", headers: { apikey: SECRET, Authorization: `Bearer ${SECRET}` } }).catch(() => {});
  if (userId) await fetch(`${SB}/auth/v1/admin/users/${userId}`, { method: "DELETE", headers: adminHeaders }).catch(() => {});
  await sql.end().catch(() => {});
  const fail = results.filter((r) => r.pageOverflow || r.overflowers.length || !r.viewportTag || r.unrevealed);
  console.log(`\n${results.length - fail.length}/${results.length} screens fit without overflow. Details: .e2e-output/mobile/report.json`);
}
