import { NextResponse } from "next/server";
import { getHealth } from "@/lib/health";

export const dynamic = "force-dynamic";

// Public on purpose: point a free uptime monitor (UptimeRobot, cron-job.org, Better Stack) at it
// and have it email you on anything but 200. Exposes only booleans and an age, nothing sensitive.
export async function GET() {
  const health = await getHealth();
  return NextResponse.json(
    { status: health.ok ? "ok" : "degraded", ...health },
    { status: health.ok ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
