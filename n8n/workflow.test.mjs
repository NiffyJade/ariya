// Runs the n8n Code node's jsCode with stubbed n8n globals, using a payload signed
// exactly as ariya/src/lib/outbox.ts signs it.
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const wf = JSON.parse(readFileSync(process.argv[2] ?? new URL("./ariya-events.workflow.json", import.meta.url), "utf8"));
const code = wf.nodes.find((n) => n.type === "n8n-nodes-base.code").parameters.jsCode;
const require = createRequire(import.meta.url);
const secret = "test-secret";
const staticData = {};

function deliver(body, signatureOverride) {
  const raw = JSON.stringify(body);
  const sig = signatureOverride ?? `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`;
  // n8n parses the JSON body before the Code node sees it
  const items = [{ json: { headers: { "x-ariya-signature": sig }, body: JSON.parse(raw) } }];
  const fn = new Function("require", "$env", "$input", "$getWorkflowStaticData", code);
  return fn(require, { ARIYA_SIGNING_SECRET: secret, ARIYA_FROM_EMAIL: "Ariya <t@ariya.ng>" }, { all: () => items }, () => staticData);
}

const registration = {
  id: 41,
  type: "registration.confirmed",
  created_at: "2026-10-22T15:00:00Z",
  app_url: "https://ariya.ng",
  data: {
    registration_id: "r1",
    guest: { name: "Ọlá Adébáyọ̀", phone: "+2348031234567", email: "ola@example.com" },
    answers: { Transport: "Yes" },
    ticket: { code: "ARY-7K3P9Q", token: "a".repeat(36), type: "Regular", amount_kobo: 0 },
    event: { id: "e1", slug: "ada-wedding-ab12", title: "Ada & Tunde <Wedding>", kind: "wedding", starts_at: "2026-12-24T15:00:00Z", venue_name: "Eko Hotel", venue_address: "", city: "Lagos" },
    organizer: { org_id: "o1", name: "Ada's events", email: "ada@example.com" },
  },
};

const out = deliver(registration);
const sms = out.find((i) => i.json.channel === "sms").json;
const email = out.find((i) => i.json.channel === "email").json;
console.log("SMS to", sms.to, `(${sms.text.length} chars):`, sms.text);
console.log("Email subject:", email.subject);
if (sms.to !== "2348031234567") throw new Error("phone not converted for Termii");
if (!email.html.includes("&lt;Wedding&gt;")) throw new Error("HTML not escaped");
if (!email.html.includes("Ọlá")) throw new Error("unicode name lost");

const dup = deliver(registration);
if (dup.length !== 1 || dup[0].json.channel !== "none") throw new Error("duplicate delivery was not dropped");
console.log("duplicate delivery dropped: ok");

try {
  deliver({ ...registration, id: 42 }, "sha256=" + "0".repeat(64));
  throw new Error("bad signature accepted");
} catch (e) {
  if (!String(e.message).includes("Invalid Ariya signature")) throw e;
  console.log("forged signature rejected: ok");
}

const published = deliver({
  id: 43,
  type: "event.published",
  created_at: "",
  app_url: "https://ariya.ng",
  data: { event: { id: "e1", slug: "ada-wedding-ab12", title: "Ada Wedding", kind: "wedding", starts_at: "2026-12-24T15:00:00Z", city: "Lagos" }, organizer: { org_id: "o1", name: "Ada", email: "ada@example.com" } },
});
if (published[0].json.to !== "ada@example.com") throw new Error("organizer email not built");
console.log("event.published email to organizer: ok");
console.log("ALL N8N CODE CHECKS PASSED");
