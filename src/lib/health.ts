import "server-only";
import { createAdminClient } from "@/lib/supabase/server";

// The scheduler ticks every 5 minutes; three missed ticks means something is wrong.
export const SCHEDULER_STALE_AFTER_SECONDS = 15 * 60;

export type Health = {
  ok: boolean;
  database: boolean;
  scheduler: { lastTickAgeSeconds: number | null; stale: boolean };
};

// Reads only the heartbeat row; never throws, so a dead database becomes `database: false`.
export async function getHealth(): Promise<Health> {
  try {
    const { data, error } = await createAdminClient().from("system_heartbeat").select("last_at").eq("name", "cron-tick").maybeSingle();
    if (error) throw error;
    const age = data ? Math.max(0, Math.round((Date.now() - new Date(data.last_at).getTime()) / 1000)) : null;
    const stale = age === null || age > SCHEDULER_STALE_AFTER_SECONDS;
    return { ok: !stale, database: true, scheduler: { lastTickAgeSeconds: age, stale } };
  } catch (err) {
    console.error("health check: database unreachable", err);
    return { ok: false, database: false, scheduler: { lastTickAgeSeconds: null, stale: true } };
  }
}
