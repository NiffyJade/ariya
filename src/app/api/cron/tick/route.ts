import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { flushOutbox } from "@/lib/outbox";
import { createAdminClient } from "@/lib/supabase/server";

export const maxDuration = 60;

// Vercel Cron calls this with "Authorization: Bearer $CRON_SECRET" (see vercel.json).
// Queues due reminders and payment nudges, then delivers the outbox to n8n.
export async function GET(request: NextRequest) {
  if (request.headers.get("authorization") !== `Bearer ${env.cronSecret()}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const admin = createAdminClient();
  const [reminders, nudges] = await Promise.all([admin.rpc("queue_due_reminders"), admin.rpc("queue_payment_nudges")]);
  if (reminders.error) console.error("queue_due_reminders failed", reminders.error);
  if (nudges.error) console.error("queue_payment_nudges failed", nudges.error);

  const delivery = await flushOutbox({ budgetMs: 45_000 });
  const result = { reminders: reminders.data ?? 0, nudges: nudges.data ?? 0, ...delivery };

  // Proof of life for whoever is watching the scheduler; never let it break the tick itself
  const beat = await admin.from("system_heartbeat").upsert({ name: "cron-tick", last_at: new Date().toISOString(), detail: result });
  if (beat.error) console.error("heartbeat failed", beat.error);

  return NextResponse.json(result);
}
