import { after, NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { flushOutboxSoon } from "@/lib/outbox";
import { settlePayment } from "@/lib/registration";
import { createAdminClient } from "@/lib/supabase/server";

// Flutterwave sends the guest back here after checkout.
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const txRef = params.get("tx_ref") ?? "";
  const transactionId = params.get("transaction_id") ?? undefined;
  const status = params.get("status");

  const admin = createAdminClient();
  const { data: payment } = await admin
    .from("payments")
    .select("tx_ref, registrations(events(slug))")
    .eq("tx_ref", txRef)
    .maybeSingle();
  const slug = (payment?.registrations as unknown as { events: { slug: string } } | null)?.events?.slug;
  const eventUrl = (state: string) => new URL(slug ? `/e/${slug}?payment=${state}` : "/", env.appUrl());

  if (!payment) return NextResponse.redirect(new URL("/", env.appUrl()));
  if (status === "cancelled") return NextResponse.redirect(eventUrl("cancelled"));

  try {
    const result = await settlePayment({ transactionId, txRef });
    if (!result.paid) return NextResponse.redirect(eventUrl(result.status === "failed" ? "failed" : "pending"));
    after(flushOutboxSoon);
    return NextResponse.redirect(new URL(`/t/${result.token}?welcome=1`, env.appUrl()));
  } catch (err) {
    console.error("payment callback failed", err);
    // The webhook will settle it; tell the guest their ticket is on the way.
    return NextResponse.redirect(eventUrl("pending"));
  }
}
