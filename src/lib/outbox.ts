import "server-only";
import { createHmac } from "node:crypto";
import { env } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/server";

type OutboxRow = {
  id: number;
  event_type: string;
  payload: Record<string, unknown>;
  status: "pending" | "sent" | "failed";
  attempts: number;
  created_at: string;
};

export function sign(body: string, secret: string) {
  return `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
}

async function deliver(row: OutboxRow, url: string, secret: string) {
  const admin = createAdminClient();
  const body = JSON.stringify({
    id: row.id,
    type: row.event_type,
    created_at: row.created_at,
    app_url: env.appUrl(),
    data: row.payload,
  });
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Ariya-Event": row.event_type,
        "X-Ariya-Delivery": String(row.id),
        "X-Ariya-Signature": sign(body, secret),
      },
      body,
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`n8n responded ${res.status}`);
    await admin.from("automation_outbox").update({ status: "sent", sent_at: new Date().toISOString(), last_error: null }).eq("id", row.id);
    return true;
  } catch (err) {
    await admin
      .from("automation_outbox")
      .update({ last_error: err instanceof Error ? err.message.slice(0, 500) : "unknown error" })
      .eq("id", row.id);
    return false;
  }
}

// Delivers due outbox rows to n8n until the queue is empty or the time budget runs
// out. n8n dedupes on X-Ariya-Delivery, since a row can be delivered twice if the
// sender dies between POST and marking it sent.
export async function flushOutbox({ budgetMs = 20_000, batch = 50, concurrency = 8 } = {}) {
  const url = env.n8nWebhookUrl();
  const secret = env.n8nSigningSecret();
  if (!url || !secret) return { delivered: 0, failed: 0, skipped: true };

  const admin = createAdminClient();
  const deadline = Date.now() + budgetMs;
  let delivered = 0;
  let failed = 0;

  while (Date.now() < deadline) {
    const { data, error } = await admin.rpc("claim_outbox", { p_limit: batch });
    if (error) throw error;
    const rows = (data ?? []) as OutboxRow[];
    if (!rows.length) break;

    const queue = rows.filter((r) => {
      if (r.status === "failed") failed++;
      return r.status !== "failed";
    });
    await Promise.all(
      Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
        for (let row = queue.shift(); row; row = queue.shift()) {
          if (await deliver(row, url, secret)) delivered++;
          else failed++;
        }
      }),
    );
    if (rows.length < batch) break;
  }
  return { delivered, failed, skipped: false };
}

// Best-effort delivery right after a user action; the cron job retries anything missed.
export async function flushOutboxSoon() {
  try {
    await flushOutbox({ budgetMs: 25_000 });
  } catch (err) {
    console.error("outbox flush failed", err);
  }
}
