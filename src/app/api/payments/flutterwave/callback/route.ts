import { after, NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { flushOutboxSoon } from "@/lib/outbox";
import { settlePayment } from "@/lib/registration";
import { createAdminClient } from "@/lib/supabase/server";

// Flutterwave sends the payer back here after checkout (tickets and credit top-ups).
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const txRef = params.get("tx_ref") ?? "";
  const transactionId = params.get("transaction_id") ?? undefined;
  const status = params.get("status");

  const admin = createAdminClient();
  const { data: payment } = await admin
    .from("payments")
    .select("tx_ref, purpose, registrations(events(slug))")
    .eq("tx_ref", txRef)
    .maybeSingle();
  if (!payment) return NextResponse.redirect(new URL("/", env.appUrl()));

  const slug = (payment.registrations as unknown as { events: { slug: string } } | null)?.events?.slug;
  const back = (state: string) =>
    new URL(payment.purpose === "credits" ? `/dashboard/credits?topup=${state}` : slug ? `/e/${slug}?payment=${state}` : "/", env.appUrl());

  if (status === "cancelled") return NextResponse.redirect(back("cancelled"));

  try {
    const result = await settlePayment({ transactionId, txRef });
    if (!result.paid) return NextResponse.redirect(back(result.status === "failed" ? "failed" : "pending"));
    if (result.purpose === "credits") return NextResponse.redirect(back("success"));
    after(flushOutboxSoon);
    return NextResponse.redirect(new URL(`/t/${result.token}?welcome=1`, env.appUrl()));
  } catch (err) {
    console.error("payment callback failed", err);
    // The webhook will settle it; tell the payer it's on the way.
    return NextResponse.redirect(back("pending"));
  }
}
