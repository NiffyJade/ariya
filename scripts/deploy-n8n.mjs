// Uploads n8n/ariya-events.workflow.json to your n8n through its public API:
//   1. creates the Resend / Termii credentials (once) from keys in .env.local
//   2. injects the signing secret, sender settings and enabled channels into the Code node
//   3. creates or updates the "Ariya events" workflow and activates it
//   4. sends a signed system.ping (expects 200) and a forged one (expects rejection)
// Usage: npm run deploy:n8n
import { createHmac } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const env = process.env;
const statePath = new URL("../.n8n-state.json", import.meta.url);
const state = existsSync(statePath) ? JSON.parse(readFileSync(statePath, "utf8")) : {};
const saveState = () => writeFileSync(statePath, JSON.stringify(state, null, 2) + "\n");

for (const name of ["N8N_API_KEY", "N8N_WEBHOOK_URL", "N8N_SIGNING_SECRET"]) {
  if (!env[name]) {
    console.error(`${name} is not set in .env.local`);
    process.exit(1);
  }
}
const base = (env.N8N_BASE_URL || new URL(env.N8N_WEBHOOK_URL).origin).replace(/\/$/, "");

async function api(method, path, body) {
  const res = await fetch(`${base}/api/v1${path}`, {
    method,
    headers: { "X-N8N-API-KEY": env.N8N_API_KEY, "Content-Type": "application/json", Accept: "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(90_000), // free HF Spaces can take a while to wake
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status}: ${data?.message ?? text}`);
  return data;
}

async function ensureCredential(key, name, type, data) {
  if (state[key]) return state[key];
  const cred = await api("POST", "/credentials", { name, type, data });
  state[key] = cred.id;
  saveState();
  console.log(`created credential "${name}" (${cred.id})`);
  return cred.id;
}

const jsString = (v) => String(v).replace(/\\/g, "\\\\").replace(/'/g, "\\'").replace(/\n/g, "\\n");

// --- 1. Credentials ---------------------------------------------------------
const channels = [];
let resendId = null;
let termiiId = null;
if (env.RESEND_API_KEY) {
  resendId = await ensureCredential("resendCredentialId", "Resend API key", "httpHeaderAuth", {
    name: "Authorization",
    value: `Bearer ${env.RESEND_API_KEY}`,
  });
  channels.push("email");
} else {
  console.warn("RESEND_API_KEY not set: email sending disabled for now");
}
if (env.TERMII_API_KEY && env.TERMII_SENDER_ID) {
  termiiId = await ensureCredential("termiiCredentialId", "Termii API key", "httpCustomAuth", {
    json: JSON.stringify({ body: { api_key: env.TERMII_API_KEY } }),
  });
  channels.push("sms");
} else {
  console.warn("TERMII_API_KEY / TERMII_SENDER_ID not set: SMS sending disabled for now");
}

// --- 2. Build the workflow --------------------------------------------------
const wf = JSON.parse(readFileSync(new URL("../n8n/ariya-events.workflow.json", import.meta.url), "utf8"));
const code = wf.nodes.find((n) => n.name === "Verify & build messages");
const replacements = {
  __ARIYA_SIGNING_SECRET__: env.N8N_SIGNING_SECRET,
  __ARIYA_FROM_EMAIL__: env.ARIYA_FROM_EMAIL || "Ariya <onboarding@resend.dev>",
  __ARIYA_OPS_EMAIL__: env.ARIYA_OPS_EMAIL || "",
  __TERMII_SENDER_ID__: env.TERMII_SENDER_ID || "",
  __ARIYA_EMAIL_ALLOWLIST__: env.ARIYA_EMAIL_ALLOWLIST || "",
  // "none" (not empty) so the node doesn't fall back to sms,email
  __ARIYA_CHANNELS__: channels.join(",") || "none",
};
for (const [placeholder, value] of Object.entries(replacements)) {
  const quoted = `'${placeholder}'`;
  if (!code.parameters.jsCode.includes(quoted)) throw new Error(`placeholder ${placeholder} missing from Code node`);
  code.parameters.jsCode = code.parameters.jsCode.replace(quoted, `'${jsString(value)}'`);
}
const linkCredential = (nodeName, credType, id) => {
  const node = wf.nodes.find((n) => n.name === nodeName);
  if (id) node.credentials = { [credType]: { id, name: node.credentials[credType].name } };
  else delete node.credentials;
};
linkCredential("Send email (Resend)", "httpHeaderAuth", resendId);
linkCredential("Send SMS (Termii)", "httpCustomAuth", termiiId);

const body = { name: wf.name, nodes: wf.nodes, connections: wf.connections, settings: { executionOrder: "v1" } };

// --- 3. Create or update, then activate -------------------------------------
let workflowId = state.workflowId;
if (workflowId) {
  try {
    await api("GET", `/workflows/${workflowId}`);
  } catch {
    workflowId = undefined; // deleted in the UI
  }
}
if (!workflowId) {
  const existing = await api("GET", `/workflows?name=${encodeURIComponent(wf.name)}`);
  workflowId = existing?.data?.[0]?.id;
}
if (workflowId) {
  await api("PUT", `/workflows/${workflowId}`, body);
  console.log(`updated workflow ${workflowId}`);
} else {
  workflowId = (await api("POST", "/workflows", body)).id;
  console.log(`created workflow ${workflowId}`);
}
state.workflowId = workflowId;
saveState();
await api("POST", `/workflows/${workflowId}/activate`);
console.log("workflow active");

// --- 4. End-to-end ping -----------------------------------------------------
async function ping(secret) {
  const raw = JSON.stringify({ id: -Date.now(), type: "system.ping", created_at: new Date().toISOString(), app_url: env.NEXT_PUBLIC_APP_URL || "", data: {} });
  const sig = `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`;
  const res = await fetch(env.N8N_WEBHOOK_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Ariya-Signature": sig, "X-Ariya-Event": "system.ping" },
    body: raw,
    signal: AbortSignal.timeout(90_000),
  });
  return res.status;
}
const good = await ping(env.N8N_SIGNING_SECRET);
const forged = await ping("wrong-secret");
console.log(`signed ping → ${good} ${good === 200 ? "(ok)" : "(expected 200)"}`);
console.log(`forged ping → ${forged} ${forged >= 400 ? "(rejected, ok)" : "(expected rejection)"}`);
console.log(`\nChannels enabled: ${channels.join(", ") || "none"}`);
process.exitCode = good === 200 && forged >= 400 ? 0 : 1;
