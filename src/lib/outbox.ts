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

// Delivers due outbox rows to n8n. n8n should dedupe on X-Ariya-Delivery, since a row
// can be delivered twice if the sender dies between POST and marking it sent.
export async function flushOutbox(limit = 20) {
  const url = env.n8nWebhookUrl();
  const secret = env.n8nSigningSecret();
  if (!url || !secret) return { delivered: 0, failed: 0, skipped: true };

  const admin = createAdminClient();
  const { data, error } = await admin.rpc("claim_outbox", { p_limit: limit });
  if (error) throw error;

  let delivered = 0;
  let failed = 0;
  for (const row of (data ?? []) as OutboxRow[]) {
    if (row.status === "failed") {
      failed++;
      continue;
    }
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
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`n8n responded ${res.status}`);
      await admin.from("automation_outbox").update({ status: "sent", sent_at: new Date().toISOString(), last_error: null }).eq("id", row.id);
      delivered++;
    } catch (err) {
      failed++;
      await admin
        .from("automation_outbox")
        .update({ last_error: err instanceof Error ? err.message.slice(0, 500) : "unknown error" })
        .eq("id", row.id);
    }
  }
  return { delivered, failed, skipped: false };
}

// Best-effort immediate delivery after a user action; the cron job retries anything missed.
export async function flushOutboxSoon() {
  try {
    await flushOutbox(10);
  } catch (err) {
    console.error("outbox flush failed", err);
  }
}
