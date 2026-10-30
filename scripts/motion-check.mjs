// Checks the motion layer in a real browser (reveals, tilt, spotlight, marquee, count-up, reduced motion).
// Usage: npm run build && npm start, then npm run test:motion (E2E_APP_URL to point elsewhere).
import { spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";

const APP = process.env.E2E_APP_URL ?? "http://localhost:3000";
const BROWSER = ["C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Google/Chrome/Application/chrome.exe"].find(existsSync);
const out = fileURLToPath(new URL("../.e2e-output/ui/", import.meta.url));
mkdirSync(out, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const port = 9500 + Math.floor(Math.random() * 100);
spawn(BROWSER, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${tmpdir()}/ariya-motion-${Date.now()}`, "--no-first-run", "--disable-gpu", "about:blank"], { stdio: "ignore", detached: true }).unref();
let browser;
for (let i = 0; i < 40 && !browser; i++) {
  await sleep(500);
  browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${port}` }).catch(() => undefined);
}
const results = [];
const check = (name, ok, detail = "") => {
  results.push(ok);
  console.log(`  ${ok ? "ok  " : "FAIL"} ${name}${!ok && detail ? ` :: ${detail}` : ""}`);
};
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));

  await page.goto(APP, { waitUntil: "domcontentloaded" });
  await sleep(250);
  await page.screenshot({ path: out + "motion-1-early.png" });
  const early = await page.evaluate(() => [...document.querySelectorAll(".line > span")].map((s) => getComputedStyle(s).transform));
  await sleep(1800);
  const late = await page.evaluate(() => [...document.querySelectorAll(".line > span")].map((s) => getComputedStyle(s).transform));
  await page.screenshot({ path: out + "motion-2-settled.png" });
  const anim = await page.evaluate(() => [...document.querySelectorAll(".line > span")].map((s) => getComputedStyle(s).animationName));
  check("headline lines animate in and settle into place", early.length === 2 && anim.every((n) => n === "line-up") && late.every((t) => t === "none" || t === "matrix(1, 0, 0, 1, 0, 0)"), JSON.stringify({ anim, late }));

  check("js flag is set before paint", await page.evaluate(() => document.documentElement.classList.contains("js")));
  const below = await page.evaluate(() => {
    const el = document.querySelector(".scroll-reveal");
    return { opacity: getComputedStyle(el).opacity, in: el.classList.contains("in") };
  });
  check("cards below the fold wait invisibly until scrolled to", below.opacity === "0" && !below.in, JSON.stringify(below));
  await page.evaluate(() => document.querySelector("#features").scrollIntoView());
  await sleep(1600);
  const revealed = await page.evaluate(() => {
    const els = [...document.querySelectorAll("#features .scroll-reveal")];
    return { in: els.filter((e) => e.classList.contains("in")).length, total: els.length, opacity: getComputedStyle(els[0]).opacity };
  });
  check("scrolling to features reveals the cards", revealed.in >= 3 && revealed.opacity === "1", JSON.stringify(revealed));
  await page.screenshot({ path: out + "motion-3-features.png" });

  await page.evaluate(() => window.scrollTo(0, 0));
  await sleep(500);
  const box = await page.evaluate(() => {
    const r = document.querySelector("[data-tilt-zone]").getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  });
  await page.mouse.move(box.x + box.w * 0.95, box.y + box.h * 0.1);
  await sleep(700);
  const tilt = await page.evaluate(() => {
    const t = document.querySelector(".tilt");
    return { ry: t.style.getPropertyValue("--ry"), transform: getComputedStyle(t).transform };
  });
  check("the hero collage tilts toward the cursor", Number(tilt.ry) > 0.5 && tilt.transform !== "none", JSON.stringify(tilt));
  await page.screenshot({ path: out + "motion-4-tilt.png" });

  const marquee = await page.evaluate(async () => {
    const t = document.querySelector(".marquee-track");
    const a = getComputedStyle(t).transform;
    await new Promise((r) => setTimeout(r, 700));
    return { a, b: getComputedStyle(t).transform };
  });
  check("the marquee is moving", marquee.a !== marquee.b, JSON.stringify(marquee));

  await page.evaluate(() => document.querySelector(".card.spotlight").scrollIntoView({ block: "center" }));
  await sleep(1200);
  const card = await page.evaluate(() => {
    const r = document.querySelector(".card.spotlight").getBoundingClientRect();
    return { x: r.left + 40, y: r.top + 40 };
  });
  await page.mouse.move(card.x, card.y);
  await sleep(300);
  const glow = await page.evaluate(() => document.querySelector(".card.spotlight").style.getPropertyValue("--mx"));
  check("cards follow the cursor with a spotlight", /px$/.test(glow), glow);

  await page.evaluate(() => window.scrollTo(0, 600));
  await sleep(400);
  check("header gains depth on scroll", await page.evaluate(() => document.documentElement.classList.contains("is-scrolled")));

  // count-up: reload and watch the number in the hero chip
  await page.goto(APP, { waitUntil: "domcontentloaded" });
  const samples = [];
  for (let i = 0; i < 8; i++) {
    samples.push(await page.evaluate(() => document.body.innerText.match(/(\d+)\s*\/\s*120/)?.[1] ?? null));
    await sleep(350);
  }
  check("the checked-in counter counts up to 86", samples.some((s) => s && Number(s) < 86) && samples.at(-1) === "86", JSON.stringify(samples));

  // reduced motion: everything is simply there
  const calm = await browser.newPage();
  await calm.setViewport({ width: 1440, height: 900 });
  await calm.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  await calm.goto(APP, { waitUntil: "networkidle2" });
  await sleep(300);
  const still = await calm.evaluate(() => ({
    lines: [...document.querySelectorAll(".line > span")].map((s) => getComputedStyle(s).transform),
    hidden: [...document.querySelectorAll(".scroll-reveal")].filter((e) => getComputedStyle(e).opacity !== "1").length,
  }));
  const arch = await calm.evaluate(() => getComputedStyle(document.querySelector(".logo-draw")).strokeDashoffset);
  check("with reduced motion, the logo arch is drawn (not left hidden)", parseFloat(arch) === 0, arch);
  check("with reduced motion, headlines and cards are visible immediately", still.lines.every((t) => t === "none") && still.hidden === 0, JSON.stringify(still));

  // couple's page countdown + login shake page loads without errors
  await page.goto(`${APP}/login`, { waitUntil: "networkidle2" });
  check("login page renders", (await page.$("#email")) !== null);
  check("no console or page errors", errors.length === 0, errors.join(" | "));
} finally {
  await browser?.close().catch(() => {});
  console.log(`\n${results.filter(Boolean).length} passed, ${results.filter((r) => !r).length} failed`);
}
