// Creates (or updates) an n8n workflow "Ariya cron tick" that calls <app>/api/cron/tick every
// 5 minutes. Vercel Hobby only allows daily crons, and the app needs a tick every few minutes
// for 2-hour reminders, payment nudges and message retries.
// Usage: npm run deploy:n8n-cron -- https://your-app.vercel.app
// Needs N8N_API_KEY, N8N_WEBHOOK_URL (for the n8n address) and CRON_SECRET in .env.local.
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const env = process.env;
const appUrl = (process.argv[2] ?? env.APP_PUBLIC_URL ?? "").replace(/\/$/, "");
if (!/^https:\/\//.test(appUrl)) {
  console.error("Pass the public https address of the app: npm run deploy:n8n-cron -- https://your-app.vercel.app");
  process.exit(1);
}
for (const name of ["N8N_API_KEY", "N8N_WEBHOOK_URL", "CRON_SECRET"]) {
  if (!env[name]) {
    console.error(`${name} is not set`);
    process.exit(1);
  }
}
const base = new URL(env.N8N_WEBHOOK_URL).origin;
const statePath = new URL("../.n8n-state.json", import.meta.url);
const state = existsSync(statePath) ? JSON.parse(readFileSync(statePath, "utf8")) : {};

async function api(method, path, body) {
  const res = await fetch(`${base}/api/v1${path}`, {
    method,
    headers: { "X-N8N-API-KEY": env.N8N_API_KEY, "Content-Type": "application/json", Accept: "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(90_000),
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status}: ${data?.message ?? text}`);
  return data;
}

// The secret lives in an n8n credential, never in the workflow definition. Re-created on every
// run so a rotated CRON_SECRET takes effect.
if (state.cronCredentialId) await api("DELETE", `/credentials/${state.cronCredentialId}`).catch(() => {});
const cred = await api("POST", "/credentials", {
  name: "Ariya cron secret",
  type: "httpHeaderAuth",
  data: { name: "Authorization", value: `Bearer ${env.CRON_SECRET}` },
});
state.cronCredentialId = cred.id;

const workflow = {
  name: "Ariya cron tick",
  nodes: [
    {
      parameters: { rule: { interval: [{ field: "minutes", minutesInterval: 5 }] } },
      id: "b2c0c1de-0001-4d6e-9a31-6b1f2c3d4e11",
      name: "Every 5 minutes",
      type: "n8n-nodes-base.scheduleTrigger",
      typeVersion: 1.2,
      position: [0, 0],
    },
    {
      parameters: {
        method: "GET",
        url: `${appUrl}/api/cron/tick`,
        authentication: "genericCredentialType",
        genericAuthType: "httpHeaderAuth",
        options: { timeout: 60000 },
      },
      id: "b2c0c1de-0002-4d6e-9a31-6b1f2c3d4e12",
      name: "Tick the app",
      type: "n8n-nodes-base.httpRequest",
      typeVersion: 4.2,
      position: [260, 0],
      retryOnFail: true,
      maxTries: 3,
      waitBetweenTries: 5000,
      credentials: { httpHeaderAuth: { id: cred.id, name: cred.name } },
    },
  ],
  connections: { "Every 5 minutes": { main: [[{ node: "Tick the app", type: "main", index: 0 }]] } },
  settings: { executionOrder: "v1" },
};

let id = state.cronWorkflowId;
if (id) {
  try {
    await api("GET", `/workflows/${id}`);
  } catch {
    id = undefined;
  }
}
if (!id) id = (await api("GET", `/workflows?name=${encodeURIComponent(workflow.name)}`))?.data?.[0]?.id;
if (id) {
  await api("PUT", `/workflows/${id}`, workflow);
  console.log(`updated workflow ${id}`);
} else {
  id = (await api("POST", "/workflows", workflow)).id;
  console.log(`created workflow ${id}`);
}
state.cronWorkflowId = id;
writeFileSync(statePath, JSON.stringify(state, null, 2) + "\n");
await api("POST", `/workflows/${id}/activate`);
console.log(`active: calls ${appUrl}/api/cron/tick every 5 minutes`);
