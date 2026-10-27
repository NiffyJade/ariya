import { after, NextResponse, type NextRequest } from "next/server";
import { webhookHashMatches } from "@/lib/flutterwave";
import { flushOutboxSoon } from "@/lib/outbox";
import { settlePayment } from "@/lib/registration";

// Flutterwave → us, for payments where the guest never made it back to the redirect
// (closed tab, network drop mid-USSD). Settles the same way as the redirect.
export async function POST(request: NextRequest) {
  if (!webhookHashMatches(request.headers.get("verif-hash"))) {
    return NextResponse.json({ error: "invalid signature" }, { status: 401 });
  }

  const body = (await request.json().catch(() => null)) as
    | { event?: string; data?: { id?: number; tx_ref?: string } }
    | null;
  const id = body?.data?.id;
  const txRef = body?.data?.tx_ref;
  if (body?.event !== "charge.completed" || !id || !txRef) {
    return NextResponse.json({ ignored: true });
  }

  try {
    const result = await settlePayment({ transactionId: String(id), txRef });
    if (result.paid && result.purpose !== "credits") after(flushOutboxSoon);
    return NextResponse.json({ ok: true, paid: result.paid });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (message.includes("PAYMENT_NOT_FOUND")) return NextResponse.json({ ignored: true });
    console.error("flutterwave webhook failed", err);
    // Non-2xx makes Flutterwave retry later
    return NextResponse.json({ error: "settlement failed" }, { status: 500 });
  }
}
