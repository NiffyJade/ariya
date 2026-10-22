import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { flushOutbox } from "@/lib/outbox";

// Vercel Cron calls this with "Authorization: Bearer $CRON_SECRET" (see vercel.json).
export async function GET(request: NextRequest) {
  if (request.headers.get("authorization") !== `Bearer ${env.cronSecret()}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const result = await flushOutbox(50);
  return NextResponse.json(result);
}
