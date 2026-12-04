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
  EVENT_ENDED: "This event has ended, so registration is closed.",
  SOLD_OUT: "Sorry, this event or ticket type is sold out.",
  TICKET_TYPE_INVALID: "Please pick a ticket type.",
  INVITE_REQUIRED: "This event is by invitation only. Please use the personal link the host sent you.",
  INVITE_INVALID: "This invitation link isn't valid any more. Please ask the host for a new one.",
  INVITE_PHONE: "This invitation was sent to a different phone number. Please register with the number the host has for you.",
  CEREMONY_INVALID: "Please choose from this event's ceremonies.",
  INVITE_NO_CEREMONIES: "This invitation doesn't cover any of the event's ceremonies any more. Please ask the host.",
  INVITE_FULL: "Everyone this invitation covers has already registered. If that includes you, enter the same phone number to get your ticket back.",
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
  const [{ data: event }, { data: ticketType }, { data: questions }, { data: ceremonies }] = await Promise.all([
    admin.from("events").select("id, slug, title, fee_mode, status").eq("id", eventId).single(),
    admin.from("ticket_types").select("id, name, price_kobo").eq("id", input.ticketTypeId).eq("event_id", eventId).single(),
    admin.from("questions").select("id, label, kind, options, required").eq("event_id", eventId),
    admin.from("event_ceremonies").select("id").eq("event_id", eventId),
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

  // Multi-part events: which ceremonies the guest will attend (the database checks they belong to this event)
  const chosen = [...new Set(form.getAll("ceremony").map(String).filter((id) => /^[0-9a-f-]{36}$/i.test(id)))];
  if (ceremonies?.length && !chosen.length) return { ok: false, error: "Please choose at least one ceremony you'll attend.", field: "ceremony" };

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
    p_invitation: String(form.get("invite") ?? "") || null,
    p_ceremonies: ceremonies?.length ? chosen : null,
  });
  if (error) {
    const code = Object.keys(ERRORS).find((k) => error.message.includes(k));
    if (!code) console.error("create_registration failed", error);
    return { ok: false, error: code ? ERRORS[code] : "Something went wrong. Please try again.", field: code === "INVITE_PHONE" ? "phone" : undefined };
  }

  const result = reg as { registration_id: string; status: string; ticket_token?: string };
  if (result.status === "confirmed" && result.ticket_token) {
    return { ok: true, kind: "ticket", token: result.ticket_token };
  }

  return startTicketCheckout({
    registrationId: result.registration_id,
    amountKobo: total,
    guest: { name: input.fullName, email: input.email, phone },
    eventId: event.id,
    eventTitle: event.title,
    ticketName: ticketType.name,
  });
}

// One payments row per checkout attempt; a resumed checkout gets a fresh tx_ref.
async function startTicketCheckout(input: {
  registrationId: string;
  amountKobo: number;
  guest: { name: string; email: string; phone: string };
  eventId: string;
  eventTitle: string;
  ticketName: string;
}): Promise<RegisterResult> {
  const admin = createAdminClient();
  const txRef = `ARY-${input.registrationId.slice(0, 8)}-${randomBytes(4).toString("hex")}`;
  const { error: payErr } = await admin
    .from("payments")
    .insert({ registration_id: input.registrationId, tx_ref: txRef, amount_kobo: input.amountKobo });
  if (payErr) {
    console.error("payment insert failed", payErr);
    return { ok: false, error: "Could not start payment. Please try again." };
  }

  try {
    const url = await createPaymentLink({
      txRef,
      amountKobo: input.amountKobo,
      redirectUrl: `${env.appUrl()}/api/payments/flutterwave/callback`,
      customer: input.guest,
      title: input.eventTitle,
      description: `${input.ticketName} ticket`,
      meta: { registration_id: input.registrationId, event_id: input.eventId },
    });
    return { ok: true, kind: "checkout", url };
  } catch (err) {
    console.error(err);
    return { ok: false, error: "Payment is unavailable right now. Please try again shortly." };
  }
}

export type ResumableCheckout = {
  registrationId: string;
  status: "pending" | "confirmed" | "cancelled";
  guestName: string;
  amountKobo: number;
  ticketName: string;
  ticketToken: string | null;
  event: { id: string; slug: string; title: string; starts_at: string; status: string; capacity: number | null };
};

export async function getResumableCheckout(resumeToken: string): Promise<ResumableCheckout | null> {
  if (!/^[a-f0-9]{36}$/.test(resumeToken)) return null;
  const admin = createAdminClient();
  const { data } = await admin
    .from("registrations")
    .select("id, status, full_name, amount_kobo, ticket_types(name), tickets(token), events(id, slug, title, starts_at, status, capacity)")
    .eq("resume_token", resumeToken)
    .maybeSingle();
  if (!data) return null;
  const row = data as unknown as {
    id: string;
    status: ResumableCheckout["status"];
    full_name: string;
    amount_kobo: number;
    ticket_types: { name: string } | null;
    tickets: { token: string } | null;
    events: ResumableCheckout["event"];
  };
  return {
    registrationId: row.id,
    status: row.status,
    guestName: row.full_name,
    amountKobo: row.amount_kobo,
    ticketName: row.ticket_types?.name ?? "Ticket",
    ticketToken: row.tickets?.token ?? null,
    event: row.events,
  };
}

// From a payment.abandoned nudge: restart checkout for the same registration.
export async function resumeCheckout(resumeToken: string): Promise<RegisterResult> {
  const checkout = await getResumableCheckout(resumeToken);
  if (!checkout) return { ok: false, error: "This payment link is no longer valid." };
  if (checkout.status === "confirmed" && checkout.ticketToken) return { ok: true, kind: "ticket", token: checkout.ticketToken };
  if (checkout.status !== "pending") return { ok: false, error: "This registration was cancelled." };
  if (checkout.event.status !== "published" || new Date(checkout.event.starts_at) < new Date()) {
    return { ok: false, error: "Registration for this event is closed." };
  }

  const admin = createAdminClient();
  // The 30-minute seat hold has expired, so check capacity again
  if (checkout.event.capacity !== null) {
    const { data: taken } = await admin.rpc("seats_taken", { p_event: checkout.event.id });
    if ((taken as number) >= checkout.event.capacity) return { ok: false, error: "Sorry, this event sold out while you were away." };
  }
  const { data: reg } = await admin
    .from("registrations")
    .select("full_name, email, phone")
    .eq("id", checkout.registrationId)
    .single();
  if (!reg?.email) return { ok: false, error: "This payment link is no longer valid." };

  // Pull the hold forward so the seat is reserved while they pay
  await admin.from("registrations").update({ created_at: new Date().toISOString() }).eq("id", checkout.registrationId);
  return startTicketCheckout({
    registrationId: checkout.registrationId,
    amountKobo: checkout.amountKobo,
    guest: { name: reg.full_name, email: reg.email, phone: reg.phone },
    eventId: checkout.event.id,
    eventTitle: checkout.event.title,
    ticketName: checkout.ticketName,
  });
}

// Messaging credits for a workspace, paid through the same hosted checkout.
export async function startCreditsCheckout(input: {
  orgId: string;
  credits: number;
  priceKobo: number;
  customer: { name: string; email: string };
}) {
  const admin = createAdminClient();
  const txRef = `ARY-CR-${input.orgId.slice(0, 8)}-${randomBytes(4).toString("hex")}`;
  const { error } = await admin
    .from("payments")
    .insert({ org_id: input.orgId, purpose: "credits", credits: input.credits, tx_ref: txRef, amount_kobo: input.priceKobo });
  if (error) throw error;
  return createPaymentLink({
    txRef,
    amountKobo: input.priceKobo,
    redirectUrl: `${env.appUrl()}/api/payments/flutterwave/callback`,
    customer: { ...input.customer, phone: "" },
    title: "Messaging credits",
    description: `${input.credits.toLocaleString("en-NG")} credits`,
    meta: { org_id: input.orgId, purpose: "credits" },
  });
}

export type Settlement =
  | { paid: false; status: string; purpose: "ticket" | "credits" | "aso_ebi" | "gift" }
  | { paid: true; purpose: "ticket"; token: string }
  | { paid: true; purpose: "credits"; balance: number }
  | { paid: true; purpose: "aso_ebi" | "gift"; receiptToken: string; slug: string };

// Called from the payment redirect and from the webhook. Safe to call repeatedly.
export async function settlePayment(ref: { transactionId?: string; txRef?: string }): Promise<Settlement> {
  let tx: FlwTransaction;
  if (ref.transactionId) tx = await verifyTransaction(ref.transactionId);
  else if (ref.txRef) tx = await verifyByReference(ref.txRef);
  else throw new Error("No transaction reference");

  if (ref.txRef && tx.tx_ref !== ref.txRef) throw new Error("tx_ref mismatch");

  const admin = createAdminClient();
  const { data: payment } = await admin.from("payments").select("purpose").eq("tx_ref", tx.tx_ref).maybeSingle();
  if (!payment) throw new Error("PAYMENT_NOT_FOUND");
  const purpose = payment.purpose as "ticket" | "credits" | "aso_ebi" | "gift";

  if (!isPaid(tx)) {
    if (tx.status === "failed") {
      await admin.from("payments").update({ status: "failed", raw: tx }).eq("tx_ref", tx.tx_ref).neq("status", "successful");
    }
    return { paid: false, status: tx.status, purpose };
  }

  const args = { p_tx_ref: tx.tx_ref, p_provider_tx_id: String(tx.id), p_amount_kobo: Math.round(tx.amount * 100), p_raw: tx };
  if (purpose === "credits") {
    const { data, error } = await admin.rpc("record_credit_topup", args);
    if (error) throw error;
    return { paid: true, purpose, balance: data as number };
  }
  if (purpose === "aso_ebi" || purpose === "gift") {
    const { data, error } = await admin.rpc(purpose === "aso_ebi" ? "record_aso_ebi_payment" : "record_gift_payment", args);
    if (error) throw error;
    const r = data as { receipt_token: string; slug: string };
    return { paid: true, purpose, receiptToken: r.receipt_token, slug: r.slug };
  }
  const { data: ticket, error } = await admin.rpc("record_successful_payment", args);
  if (error) throw error;
  return { paid: true, purpose, token: (ticket as { token: string }).token };
}
