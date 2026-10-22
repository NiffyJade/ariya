import "server-only";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { env } from "@/lib/env";
import { createPaymentLink, isPaid, verifyByReference, verifyTransaction, type FlwTransaction } from "@/lib/flutterwave";
import { normalizePhone, platformFeeKobo } from "@/lib/format";
import { createAdminClient } from "@/lib/supabase/server";

export type Question = {
  id: string;
  label: string;
  kind: "text" | "select" | "checkbox";
  options: string[];
  required: boolean;
};

export type RegisterResult =
  | { ok: true; kind: "ticket"; token: string }
  | { ok: true; kind: "checkout"; url: string }
  | { ok: false; error: string; field?: string };

const ERRORS: Record<string, string> = {
  EVENT_UNAVAILABLE: "Registration for this event is closed.",
  SOLD_OUT: "Sorry, this event or ticket type is sold out.",
  TICKET_TYPE_INVALID: "Please pick a ticket type.",
};

const baseSchema = z.object({
  ticketTypeId: z.string().uuid({ message: "Please pick a ticket type." }),
  fullName: z.string().trim().min(2, "Please enter your full name.").max(120),
  phone: z.string().trim().min(7, "Please enter your phone number."),
  email: z.union([z.literal(""), z.string().trim().email("That email doesn't look right.")]),
});

export function guestTotalKobo(priceKobo: number, feeMode: "absorb" | "pass") {
  const fee = platformFeeKobo(priceKobo);
  return { fee, total: feeMode === "pass" ? priceKobo + fee : priceKobo };
}

export async function registerGuest(eventId: string, form: FormData): Promise<RegisterResult> {
  const parsed = baseSchema.safeParse({
    ticketTypeId: form.get("ticketTypeId"),
    fullName: form.get("fullName"),
    phone: form.get("phone"),
    email: form.get("email") ?? "",
  });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { ok: false, error: issue.message, field: String(issue.path[0]) };
  }
  const input = parsed.data;

  const phone = normalizePhone(input.phone);
  if (!phone) return { ok: false, error: "Please enter a valid phone number, e.g. 0803 123 4567.", field: "phone" };

  const admin = createAdminClient();
  const [{ data: event }, { data: ticketType }, { data: questions }] = await Promise.all([
    admin.from("events").select("id, slug, title, fee_mode, status").eq("id", eventId).single(),
    admin.from("ticket_types").select("id, name, price_kobo").eq("id", input.ticketTypeId).eq("event_id", eventId).single(),
    admin.from("questions").select("id, label, kind, options, required").eq("event_id", eventId),
  ]);
  if (!event || event.status !== "published") return { ok: false, error: ERRORS.EVENT_UNAVAILABLE };
  if (!ticketType) return { ok: false, error: ERRORS.TICKET_TYPE_INVALID, field: "ticketTypeId" };

  const answers: Record<string, string> = {};
  for (const q of (questions ?? []) as Question[]) {
    const raw = form.getAll(`q_${q.id}`).map(String).filter(Boolean);
    const value = q.kind === "checkbox" ? raw.join(", ") : (raw[0] ?? "").trim();
    if (q.required && !value) return { ok: false, error: `Please answer: ${q.label}`, field: `q_${q.id}` };
    if (q.kind === "select" && value && !q.options.includes(value)) {
      return { ok: false, error: `Please choose an option for: ${q.label}`, field: `q_${q.id}` };
    }
    if (value) answers[q.label] = value.slice(0, 500);
  }

  const paid = ticketType.price_kobo > 0;
  if (paid && !input.email) {
    return { ok: false, error: "Email is required for paid tickets so we can send your receipt.", field: "email" };
  }
  const { fee, total } = guestTotalKobo(ticketType.price_kobo, event.fee_mode);

  const { data: reg, error } = await admin.rpc("create_registration", {
    p_event: eventId,
    p_ticket_type: ticketType.id,
    p_full_name: input.fullName,
    p_phone: phone,
    p_email: input.email,
    p_answers: answers,
    p_amount_kobo: total,
    p_fee_kobo: fee,
  });
  if (error) {
    const code = Object.keys(ERRORS).find((k) => error.message.includes(k));
    if (!code) console.error("create_registration failed", error);
    return { ok: false, error: code ? ERRORS[code] : "Something went wrong. Please try again." };
  }

  const result = reg as { registration_id: string; status: string; ticket_token?: string };
  if (result.status === "confirmed" && result.ticket_token) {
    return { ok: true, kind: "ticket", token: result.ticket_token };
  }

  const txRef = `ARY-${result.registration_id.slice(0, 8)}-${randomBytes(4).toString("hex")}`;
  const { error: payErr } = await admin
    .from("payments")
    .insert({ registration_id: result.registration_id, tx_ref: txRef, amount_kobo: total });
  if (payErr) {
    console.error("payment insert failed", payErr);
    return { ok: false, error: "Could not start payment. Please try again." };
  }

  try {
    const url = await createPaymentLink({
      txRef,
      amountKobo: total,
      redirectUrl: `${env.appUrl()}/api/payments/flutterwave/callback`,
      customer: { name: input.fullName, email: input.email, phone },
      title: event.title,
      description: `${ticketType.name} ticket`,
      meta: { registration_id: result.registration_id, event_id: event.id },
    });
    return { ok: true, kind: "checkout", url };
  } catch (err) {
    console.error(err);
    return { ok: false, error: "Payment is unavailable right now. Please try again shortly." };
  }
}

// Called from the payment redirect and from the webhook. Safe to call repeatedly.
export async function settlePayment(ref: { transactionId?: string; txRef?: string }) {
  let tx: FlwTransaction;
  if (ref.transactionId) tx = await verifyTransaction(ref.transactionId);
  else if (ref.txRef) tx = await verifyByReference(ref.txRef);
  else throw new Error("No transaction reference");

  if (ref.txRef && tx.tx_ref !== ref.txRef) throw new Error("tx_ref mismatch");

  const admin = createAdminClient();
  if (!isPaid(tx)) {
    if (tx.status === "failed") {
      await admin.from("payments").update({ status: "failed", raw: tx }).eq("tx_ref", tx.tx_ref).neq("status", "successful");
    }
    return { paid: false as const, status: tx.status };
  }

  const { data: ticket, error } = await admin.rpc("record_successful_payment", {
    p_tx_ref: tx.tx_ref,
    p_provider_tx_id: String(tx.id),
    p_amount_kobo: Math.round(tx.amount * 100),
    p_raw: tx,
  });
  if (error) throw error;
  return { paid: true as const, token: (ticket as { token: string }).token };
}
