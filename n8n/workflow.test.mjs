// Runs the workflow's Code node with stubbed n8n globals, using payloads signed
// exactly as src/lib/outbox.ts signs them. Usage: npm run test:n8n
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const wf = JSON.parse(readFileSync(new URL("./ariya-events.workflow.json", import.meta.url), "utf8"));
const embedded = wf.nodes.find((n) => n.type === "n8n-nodes-base.code").parameters.jsCode;
const source = readFileSync(new URL("./src/build-messages.js", import.meta.url), "utf8");
const require = createRequire(import.meta.url);
const secret = "test-secret";
const env = { ARIYA_SIGNING_SECRET: secret, ARIYA_FROM_EMAIL: "Ariya <t@ariya.ng>", ARIYA_OPS_EMAIL: "ops@ariya.ng" };
const staticData = {};
let nextId = 1;

let passed = 0;
const failures = [];
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ok   ${name}`);
  } catch (err) {
    failures.push(name);
    console.log(`  FAIL ${name}\n       ${err.message}`);
  }
}
function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

function deliver(type, data, { id = nextId++, signature } = {}) {
  const raw = JSON.stringify({ id, type, created_at: "2026-10-22T15:00:00Z", app_url: "https://ariya.ng", data });
  const sig = signature ?? `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`;
  const items = [{ json: { headers: { "x-ariya-signature": sig }, body: JSON.parse(raw) } }];
  const fn = new Function("require", "$env", "$input", "$getWorkflowStaticData", embedded);
  return fn(require, env, { all: () => items }, () => staticData).map((i) => i.json);
}
const by = (items, channel) => items.find((i) => i.channel === channel);

const event = { id: "e1", slug: "ada-wedding-ab12", title: "Ada & Tunde <Wedding>", kind: "wedding", starts_at: "2026-12-24T15:00:00Z", venue_name: "Eko Hotel", venue_address: "Adetokunbo Ademola St", city: "Lagos" };
const guest = { name: "Ọlá Adébáyọ̀", phone: "+2348031234567", email: "ola@example.com" };
const ticket = { code: "ARY-7K3P9Q", token: "a".repeat(36), type: "Regular", amount_kobo: 0 };
const organizer = { org_id: "o1", name: "Ada's events", email: "ada@example.com" };

test("workflow JSON embeds the current build-messages.js (run npm run build:n8n)", () => {
  assert(embedded === source, "workflow is out of date with n8n/src/build-messages.js");
});

test("registration.confirmed: SMS in Termii format + escaped email", () => {
  const out = deliver("registration.confirmed", { registration_id: "r1", guest, answers: {}, ticket, event, organizer });
  const sms = by(out, "sms");
  const email = by(out, "email");
  assert(sms.to === "2348031234567", `sms.to ${sms.to}`);
  assert(sms.text.includes("4:00 pm") && sms.text.includes("ARY-7K3P9Q"), sms.text);
  assert(email.html.includes("&lt;Wedding&gt;") && email.html.includes("Ọlá"), "email escaping/unicode");
});

test("duplicate deliveries are dropped", () => {
  const out1 = deliver("registration.confirmed", { registration_id: "r1", guest, answers: {}, ticket, event, organizer }, { id: 9001 });
  const out2 = deliver("registration.confirmed", { registration_id: "r1", guest, answers: {}, ticket, event, organizer }, { id: 9001 });
  assert(out1.length === 2 && out2.length === 1 && out2[0].channel === "none", "dedupe failed");
});

test("forged signatures are rejected", () => {
  let threw = false;
  try {
    deliver("registration.confirmed", { guest, ticket, event, organizer }, { signature: "sha256=" + "0".repeat(64) });
  } catch (e) {
    threw = String(e.message).includes("Invalid Ariya signature");
  }
  assert(threw, "bad signature accepted");
});

test("event.reminder: wording follows the window; guests without email get SMS only", () => {
  const tomorrow = deliver("event.reminder", { guest: { ...guest, email: null }, ticket, event, organizer, answers: {}, reminder: "1d" });
  assert(tomorrow.length === 1 && by(tomorrow, "sms").text.startsWith("Reminder: Ada & Tunde <Wedding> is tomorrow"), JSON.stringify(tomorrow));
  const twoHours = deliver("event.reminder", { guest, ticket, event, organizer, answers: {}, reminder: "2h" });
  assert(by(twoHours, "email").subject.endsWith("is in 2 hours") && by(twoHours, "email").html.includes("Directions"), "2h email");
});

test("payment.abandoned links to the resume page", () => {
  const out = deliver("payment.abandoned", {
    registration_id: "r2",
    resume_token: "b".repeat(36),
    guest,
    ticket: { type: "VIP", amount_kobo: 1040000 },
    event,
    organizer: { name: "Ada's events" },
  });
  assert(by(out, "sms").text.includes(`https://ariya.ng/pay/${"b".repeat(36)}`), by(out, "sms").text);
  assert(by(out, "email").html.includes("₦10,400"), "amount not formatted in naira");
});

test("blast.message passes SMS through and wraps email text safely", () => {
  const s = deliver("blast.message", { channel: "sms", to: "+2348031234567", text: "Hi Ọlá, bus leaves 2pm", event, organizer });
  assert(s.length === 1 && s[0].to === "2348031234567" && s[0].text === "Hi Ọlá, bus leaves 2pm", JSON.stringify(s));
  const e = deliver("blast.message", { channel: "email", to: "ola@example.com", subject: "Parking", text: "Gate B <closed>\nUse Gate C", event, organizer });
  assert(e[0].subject === "Parking" && e[0].html.includes("&lt;closed&gt;"), JSON.stringify(e));
});

test("payout.requested goes to ops with transfer details", () => {
  const out = deliver("payout.requested", {
    payout: { id: "p1", amount_kobo: 600000, status: "requested", bank_name: "GTBank", account_number: "0123456789", account_name: "ADA OKAFOR" },
    organizer,
  });
  assert(out[0].to === "ops@ariya.ng" && out[0].subject.includes("₦6,000") && out[0].html.includes("0123456789"), JSON.stringify(out[0]));
});

test("payout.updated emails the organizer for paid and rejected only", () => {
  const base = { id: "p1", amount_kobo: 600000, bank_name: "GTBank", account_number: "0123456789", account_name: "ADA OKAFOR" };
  const paid = deliver("payout.updated", { payout: { ...base, status: "paid" }, organizer });
  assert(paid[0].to === "ada@example.com" && paid[0].html.includes("····6789"), "paid email");
  const rejected = deliver("payout.updated", { payout: { ...base, status: "rejected", note: "Name mismatch" }, organizer });
  assert(rejected[0].html.includes("Name mismatch"), "rejection note missing");
  const processing = deliver("payout.updated", { payout: { ...base, status: "processing" }, organizer });
  assert(processing[0].channel === "none", "processing should not email");
});

test("event.published emails the organizer a WhatsApp share link", () => {
  const out = deliver("event.published", { event, organizer });
  assert(out[0].to === "ada@example.com" && out[0].html.includes("wa.me"), JSON.stringify(out[0]));
});

console.log(`\n${passed} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
