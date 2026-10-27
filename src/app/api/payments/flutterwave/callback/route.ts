import { after, NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { flushOutboxSoon } from "@/lib/outbox";
import { settlePayment } from "@/lib/registration";
import { createAdminClient } from "@/lib/supabase/server";

// Flutterwave sends the payer back here after checkout (tickets, credit top-ups, aso-ebi orders and gifts).
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const txRef = params.get("tx_ref") ?? "";
  const transactionId = params.get("transaction_id") ?? undefined;
  const status = params.get("status");

  const admin = createAdminClient();
  const { data: payment } = await admin
    .from("payments")
    .select("tx_ref, purpose, registrations(events(slug)), aso_ebi_orders(events(slug)), gifts(events(slug))")
    .eq("tx_ref", txRef)
    .maybeSingle();
  if (!payment) return NextResponse.redirect(new URL("/", env.appUrl()));

  type WithSlug = { events: { slug: string } } | null;
  const row = payment as unknown as { registrations: WithSlug; aso_ebi_orders: WithSlug; gifts: WithSlug };
  const slug = (row.registrations ?? row.aso_ebi_orders ?? row.gifts)?.events?.slug;
  const wedding = payment.purpose === "aso_ebi" || payment.purpose === "gift";
  const back = (state: string) =>
    new URL(
      payment.purpose === "credits" ? `/dashboard/credits?topup=${state}` : slug ? `/${wedding ? "w" : "e"}/${slug}?payment=${state}` : "/",
      env.appUrl(),
    );

  if (status === "cancelled") return NextResponse.redirect(back("cancelled"));

  try {
    const result = await settlePayment({ transactionId, txRef });
    if (!result.paid) return NextResponse.redirect(back(result.status === "failed" ? "failed" : "pending"));
    if (result.purpose === "credits") return NextResponse.redirect(back("success"));
    after(flushOutboxSoon);
    if (result.purpose !== "ticket") {
      return NextResponse.redirect(new URL(`/r/${result.receiptToken}?welcome=1`, env.appUrl()));
    }
    return NextResponse.redirect(new URL(`/t/${result.token}?welcome=1`, env.appUrl()));
  } catch (err) {
    console.error("payment callback failed", err);
    // The webhook will settle it; tell the payer it's on the way.
    return NextResponse.redirect(back("pending"));
  }
}
