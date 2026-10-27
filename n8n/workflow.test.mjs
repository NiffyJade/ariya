// Runs the workflow's Code node with stubbed n8n globals, using payloads signed
// exactly as src/lib/outbox.ts signs them. Usage: npm run test:n8n
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";

const wf = JSON.parse(readFileSync(new URL("./ariya-events.workflow.json", import.meta.url), "utf8"));
const embedded = wf.nodes.find((n) => n.type === "n8n-nodes-base.code").parameters.jsCode;
const source = readFileSync(new URL("./src/build-messages.js", import.meta.url), "utf8").split("\r\n").join("\n");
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

// n8n blocks require('crypto') by default; the node must not need it
const blockedRequire = (name) => {
  throw new Error(`require('${name}') is blocked`);
};

function deliver(type, data, { id = nextId++, signature, code = embedded, envVars = env, signWith = secret } = {}) {
  const raw = JSON.stringify({ id, type, created_at: "2026-10-22T15:00:00Z", app_url: "https://ariya.ng", data });
  const sig = signature ?? `sha256=${createHmac("sha256", signWith).update(raw).digest("hex")}`;
  const items = [{ json: { headers: { "x-ariya-signature": sig }, body: JSON.parse(raw) } }];
  const fn = new Function("require", "$env", "$input", "$getWorkflowStaticData", code);
  return fn(blockedRequire, envVars, { all: () => items }, () => staticData).map((i) => i.json);
}
const by = (items, channel) => items.find((i) => i.channel === channel);

const event = { id: "e1", slug: "ada-wedding-ab12", title: "Ada & Tunde <Wedding>", kind: "wedding", starts_at: "2026-12-24T15:00:00Z", venue_name: "Eko Hotel", venue_address: "Adetokunbo Ademola St", city: "Lagos" };
const guest = { name: "Ọlá Adébáyọ̀", phone: "+2348031234567", email: "ola@example.com" };
const ticket = { code: "ARY-7K3P9Q", token: "a".repeat(36), type: "Regular", amount_kobo: 0 };
const organizer = { org_id: "o1", name: "Ada's events", email: "ada@example.com" };

test("workflow JSON embeds the current build-messages.js (run npm run build:n8n)", () => {
  assert(embedded === source, "workflow is out of date with n8n/src/build-messages.js");
});

test("items with nothing to send reach a node, so the webhook answers 200 (not 'No item to return')", () => {
  const sw = wf.nodes.find((n) => n.name === "Route by channel");
  assert(sw.parameters.options?.fallbackOutput === "extra", "Switch has no fallback output");
  const fallback = wf.connections["Route by channel"].main[2]?.[0]?.node;
  assert(fallback && wf.nodes.some((n) => n.name === fallback), "fallback output isn't connected to a node");
});

test("plain-JS HMAC matches Node crypto (unicode bodies, long keys, block boundaries)", () => {
  const vm = embedded.slice(0, embedded.indexOf("const fmtDate"));
  const hmac = new Function("$env", `${vm}; return hmacSha256Hex;`)(env);
  const cases = [
    ["k", ""],
    ["test-secret", '{"guest":{"name":"Ọlá Adébáyọ̀"},"emoji":"🎉"}'],
    ["x".repeat(64), "a".repeat(55)],
    ["y".repeat(65), "b".repeat(56)],
    ["z".repeat(200), "c".repeat(1000)],
  ];
  for (const [key, msg] of cases) {
    const want = createHmac("sha256", key).update(msg).digest("hex");
    assert(hmac(key, msg) === want, `mismatch for key len ${key.length}, msg len ${msg.length}`);
  }
});

test("deploy-time placeholders work when $env access is blocked", () => {
  const injected = embedded
    .replace("'__ARIYA_SIGNING_SECRET__'", "'deployed-secret'")
    .replace("'__ARIYA_FROM_EMAIL__'", "'Ariya <tickets@ariya.ng>'")
    .replace("'__TERMII_SENDER_ID__'", "'Ariya'");
  const blockedEnv = new Proxy({}, { get: () => { throw new Error("access to env vars denied"); } });
  const out = deliver("registration.confirmed", { registration_id: "r9", guest, answers: {}, ticket, event, organizer }, { code: injected, envVars: blockedEnv, signWith: "deployed-secret" });
  assert(by(out, "sms").from === "Ariya" && by(out, "email").from === "Ariya <tickets@ariya.ng>", JSON.stringify(out));
});

test("unconfigured channels are skipped, not failed", () => {
  const emailOnly = embedded.replace("'__ARIYA_CHANNELS__'", "'email'");
  const out = deliver("registration.confirmed", { registration_id: "r10", guest, answers: {}, ticket, event, organizer }, { code: emailOnly });
  assert(out.length === 1 && out[0].channel === "email", JSON.stringify(out.map((o) => o.channel)));
  const noEmailGuest = deliver("registration.confirmed", { registration_id: "r11", guest: { ...guest, email: null }, answers: {}, ticket, event, organizer }, { code: emailOnly });
  assert(noEmailGuest.length === 1 && noEmailGuest[0].channel === "none", "should respond with no-op");
});

test("email allowlist: addresses outside it are skipped quietly, not failed", () => {
  const limited = embedded.replace("'__ARIYA_EMAIL_ALLOWLIST__'", "'Owner@Example.com, other@example.com'");
  const data = { registration_id: "r12", guest: { ...guest, email: "stranger@example.com" }, answers: {}, ticket, event, organizer };
  const skipped = deliver("registration.confirmed", data, { code: limited });
  assert(!skipped.some((i) => i.channel === "email") && skipped.some((i) => i.channel === "sms"), JSON.stringify(skipped.map((o) => o.channel)));
  const allowed = deliver("registration.confirmed", { ...data, registration_id: "r13", guest: { ...guest, email: "OWNER@example.com" } }, { code: limited });
  assert(allowed.some((i) => i.channel === "email" && i.to === "OWNER@example.com"), "allow-listed address (any case) should still get email");
  const nolist = deliver("registration.confirmed", { ...data, registration_id: "r14" }, { code: embedded.replace("'__ARIYA_EMAIL_ALLOWLIST__'", "''") });
  assert(nolist.some((i) => i.channel === "email"), "an empty allowlist means everyone");
});

test("system.ping is accepted without sending anything", () => {
  const out = deliver("system.ping", {});
  assert(out.length === 1 && out[0].channel === "none", JSON.stringify(out));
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


const weddingEvent = { id: "e-wed", slug: "tunde-amaka", title: "Tunde & Amaka" };
test("aso_ebi.paid sends the buyer a receipt and tells the couple what they receive", () => {
  const order = { id: "o1", option_name: "Ladies <lace>", quantity: 2, amount_kobo: 3075000, fee_kobo: 75000, note: "sizes 12 & 14", receipt_token: "a".repeat(36) };
  const buyer = { name: "Bisi Ade", phone: "+2348060001234", email: "bisi@example.com" };
  const out = deliver("aso_ebi.paid", { order, buyer, event: weddingEvent, couple: "Tunde & Amaka", organizer });
  const sms = out.find((m) => m.channel === "sms");
  const mails = out.filter((m) => m.channel === "email");
  assert(sms && sms.to === "2348060001234" && sms.text.includes("https://ariya.ng/r/" + "a".repeat(36)), JSON.stringify(sms));
  const mine = mails.find((m) => m.to === "bisi@example.com");
  assert(mine && mine.html.includes("Ladies &lt;lace&gt;") && !mine.html.includes("<lace>"), "buyer email missing or unescaped");
  const theirs = mails.find((m) => m.to === "ada@example.com");
  assert(theirs && theirs.html.includes("30,000") && theirs.html.includes("/wedding/aso-ebi"), "organizer email should show the net amount: " + (theirs && theirs.html));
});

test("gift.received thanks the giver and shows the couple the message and the net amount", () => {
  const gift = { id: "g1", amount_kobo: 2075000, fee_kobo: 75000, message: "God bless <you>", show_message: true, anonymous: true, receipt_token: "b".repeat(36) };
  const out = deliver("gift.received", { gift, giver: { name: "Aunty Funmi", phone: null, email: "funmi@example.com" }, event: weddingEvent, couple: "Tunde & Amaka", organizer });
  assert(!out.some((m) => m.channel === "sms"), "no phone means no SMS");
  const thanks = out.find((m) => m.to === "funmi@example.com");
  assert(thanks && thanks.html.includes("20,750") && thanks.html.includes("/r/" + "b".repeat(36)), "giver email");
  const note = out.find((m) => m.to === "ada@example.com");
  assert(note && note.subject.includes("20,000") && note.html.includes("God bless &lt;you&gt;") && note.html.includes("hide their name"), JSON.stringify(note));
});
console.log(`\n${passed} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
