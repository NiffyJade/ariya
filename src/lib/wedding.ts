import "server-only";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { GIFT_MAX_KOBO, GIFT_MIN_KOBO } from "@/lib/config";
import { env } from "@/lib/env";
import { createPaymentLink } from "@/lib/flutterwave";
import { nairaToKobo, normalizePhone, weddingTotals } from "@/lib/format";
import { createAdminClient } from "@/lib/supabase/server";

export type CheckoutResult = { ok: true; url: string } | { ok: false; error: string; field?: string };

const ERRORS: Record<string, string> = {
  ORDERS_CLOSED: "Aso-ebi orders are closed for this wedding.",
  GIFTS_CLOSED: "Cash gifts are turned off for this wedding.",
  EVENT_ENDED: "This event has ended.",
  OPTION_UNAVAILABLE: "That option is no longer available.",
  QUANTITY_INVALID: "Choose between 1 and 20.",
  SOLD_OUT: "Sorry, that option has sold out.",
  AMOUNT_INVALID: "That amount isn't valid. Please refresh and try again.",
};

// Public URL of a photo in the wedding-photos bucket
export function photoUrl(path: string) {
  return `${env.supabaseUrl()}/storage/v1/object/public/wedding-photos/${path.split("/").map(encodeURIComponent).join("/")}`;
}

export type PublicWedding = {
  event: {
    id: string;
    slug: string;
    title: string;
    starts_at: string;
    ends_at: string | null;
    venue_name: string;
    venue_address: string;
    city: string;
    fee_mode: "absorb" | "pass";
    invite_only: boolean;
  };
  page: {
    couple_names: string;
    tagline: string;
    story: string;
    dress_code: string;
    transfer_details: string;
    cover_path: string | null;
    aso_ebi_enabled: boolean;
    gifts_enabled: boolean;
  };
  schedule: { id: string; starts_at: string; title: string; place: string }[];
  photos: { id: string; path: string; caption: string }[];
  options: { id: string; name: string; description: string; price_kobo: number; left: number | null }[];
  guestbook: { name: string; message: string }[];
};

// Everything a visitor may see: a published event with a published couple's page. Gifts appear only
// as names and messages the giver agreed to show, never as amounts.
export async function loadPublicWedding(slug: string): Promise<PublicWedding | null> {
  const admin = createAdminClient();
  const { data: event } = await admin
    .from("events")
    .select("id, slug, title, starts_at, ends_at, venue_name, venue_address, city, fee_mode, invite_only")
    .eq("slug", slug)
    .eq("status", "published")
    .maybeSingle();
  if (!event) return null;
  const { data: page } = await admin
    .from("wedding_pages")
    .select("couple_names, tagline, story, dress_code, transfer_details, cover_path, aso_ebi_enabled, gifts_enabled")
    .eq("event_id", event.id)
    .eq("published", true)
    .maybeSingle();
  if (!page) return null;

  const [schedule, photos, options, guestbook] = await Promise.all([
    admin.from("wedding_schedule").select("id, starts_at, title, place").eq("event_id", event.id).order("starts_at"),
    admin.from("wedding_photos").select("id, path, caption").eq("event_id", event.id).order("created_at"),
    page.aso_ebi_enabled
      ? admin.from("aso_ebi_options").select("id, name, description, price_kobo, quantity").eq("event_id", event.id).eq("active", true).order("created_at")
      : Promise.resolve({ data: [] }),
    admin
      .from("gifts")
      .select("giver_name, message, anonymous")
      .eq("event_id", event.id)
      .eq("status", "paid")
      .eq("show_message", true)
      .neq("message", "")
      .order("paid_at", { ascending: false })
      .limit(50),
  ]);

  const rawOptions = (options.data ?? []) as { id: string; name: string; description: string; price_kobo: number; quantity: number | null }[];
  const left = await Promise.all(
    rawOptions.map(async (o) => {
      if (o.quantity === null) return null;
      const { data: taken } = await admin.rpc("aso_ebi_taken", { p_option: o.id });
      return Math.max(o.quantity - ((taken as number) ?? 0), 0);
    }),
  );

  return {
    event: event as PublicWedding["event"],
    page: page as PublicWedding["page"],
    schedule: (schedule.data ?? []) as PublicWedding["schedule"],
    photos: (photos.data ?? []) as PublicWedding["photos"],
    options: rawOptions.map((o, i) => ({ id: o.id, name: o.name, description: o.description, price_kobo: o.price_kobo, left: left[i] })),
    guestbook: ((guestbook.data ?? []) as { giver_name: string; message: string; anonymous: boolean }[]).map((g) => ({
      name: g.anonymous ? "Anonymous" : g.giver_name,
      message: g.message,
    })),
  };
}

const person = {
  fullName: z.string().trim().min(2, "Please enter your full name.").max(100),
  email: z.string().trim().email("That email doesn't look right.").max(120),
  phone: z.string().trim(),
};

function failure(error: { message: string }, label: string): CheckoutResult {
  const code = Object.keys(ERRORS).find((k) => error.message.includes(k));
  if (!code) console.error(`${label} failed`, error);
  return { ok: false, error: code ? ERRORS[code] : "Something went wrong. Please try again." };
}

function phoneOf(raw: string): { phone: string } | { error: CheckoutResult } {
  if (!raw) return { phone: "" };
  const phone = normalizePhone(raw);
  return phone ? { phone } : { error: { ok: false, error: "Please enter a valid phone number, e.g. 0803 123 4567.", field: "phone" } };
}

async function checkout(input: {
  purpose: "aso_ebi" | "gift";
  rowId: string;
  amountKobo: number;
  customer: { name: string; email: string; phone: string };
  title: string;
  description: string;
  eventId: string;
}): Promise<CheckoutResult> {
  const admin = createAdminClient();
  const label = input.purpose === "aso_ebi" ? "ASO" : "GIFT";
  const txRef = `ARY-${label}-${input.rowId.slice(0, 8)}-${randomBytes(4).toString("hex")}`;
  const { error } = await admin.from("payments").insert({
    purpose: input.purpose,
    ...(input.purpose === "aso_ebi" ? { aso_ebi_order_id: input.rowId } : { gift_id: input.rowId }),
    tx_ref: txRef,
    amount_kobo: input.amountKobo,
  });
  if (error) {
    console.error("wedding payment insert failed", error);
    return { ok: false, error: "Could not start payment. Please try again." };
  }
  try {
    const url = await createPaymentLink({
      txRef,
      amountKobo: input.amountKobo,
      redirectUrl: `${env.appUrl()}/api/payments/flutterwave/callback`,
      customer: input.customer,
      title: input.title,
      description: input.description,
      meta: { purpose: input.purpose, event_id: input.eventId },
    });
    return { ok: true, url };
  } catch (err) {
    console.error(err);
    return { ok: false, error: "Payment is unavailable right now. Please try again shortly." };
  }
}

export async function startAsoEbiOrder(eventId: string, form: FormData): Promise<CheckoutResult> {
  const parsed = z
    .object({
      ...person,
      optionId: z.string().uuid({ message: "Please choose an option." }),
      quantity: z.coerce.number().int("Choose between 1 and 20.").min(1, "Choose between 1 and 20.").max(20, "Choose between 1 and 20."),
      note: z.string().trim().max(300, "Please keep the note under 300 characters."),
    })
    .safeParse({
      fullName: form.get("fullName"),
      email: form.get("email"),
      phone: form.get("phone") ?? "",
      optionId: form.get("optionId"),
      quantity: form.get("quantity"),
      note: form.get("note") ?? "",
    });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { ok: false, error: issue.message, field: String(issue.path[0]) };
  }
  const input = parsed.data;
  const phone = normalizePhone(input.phone);
  if (!phone) return { ok: false, error: "Please enter a valid phone number, e.g. 0803 123 4567.", field: "phone" };

  const admin = createAdminClient();
  const [{ data: event }, { data: option }, { data: page }] = await Promise.all([
    admin.from("events").select("id, title, fee_mode").eq("id", eventId).eq("status", "published").maybeSingle(),
    admin.from("aso_ebi_options").select("id, name, price_kobo").eq("id", input.optionId).eq("event_id", eventId).maybeSingle(),
    admin.from("wedding_pages").select("couple_names").eq("event_id", eventId).maybeSingle(),
  ]);
  if (!event) return { ok: false, error: ERRORS.ORDERS_CLOSED };
  if (!option) return { ok: false, error: ERRORS.OPTION_UNAVAILABLE, field: "optionId" };

  const { fee, total } = weddingTotals(option.price_kobo * input.quantity, event.fee_mode);
  const { data, error } = await admin.rpc("create_aso_ebi_order", {
    p_event: eventId,
    p_option: option.id,
    p_name: input.fullName,
    p_phone: phone,
    p_email: input.email,
    p_quantity: input.quantity,
    p_note: input.note,
    p_amount_kobo: total,
    p_fee_kobo: fee,
  });
  if (error) return failure(error, "create_aso_ebi_order");

  return checkout({
    purpose: "aso_ebi",
    rowId: (data as { order_id: string }).order_id,
    amountKobo: total,
    customer: { name: input.fullName, email: input.email, phone },
    title: page?.couple_names || event.title,
    description: `Aso-ebi: ${option.name} x ${input.quantity}`,
    eventId,
  });
}

export async function startGift(eventId: string, form: FormData): Promise<CheckoutResult> {
  const parsed = z
    .object({
      ...person,
      message: z.string().trim().max(500, "Please keep your message under 500 characters."),
    })
    .safeParse({
      fullName: form.get("fullName"),
      email: form.get("email"),
      phone: form.get("phone") ?? "",
      message: form.get("message") ?? "",
    });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { ok: false, error: issue.message, field: String(issue.path[0]) };
  }
  const input = parsed.data;
  const base = nairaToKobo(String(form.get("amount") ?? ""));
  if (base === null || base < GIFT_MIN_KOBO || base > GIFT_MAX_KOBO) {
    return { ok: false, error: "Gifts are from ₦100 to ₦5,000,000.", field: "amount" };
  }
  const phone = phoneOf(input.phone);
  if ("error" in phone) return phone.error;

  const admin = createAdminClient();
  const [{ data: event }, { data: page }] = await Promise.all([
    admin.from("events").select("id, title, fee_mode").eq("id", eventId).eq("status", "published").maybeSingle(),
    admin.from("wedding_pages").select("couple_names").eq("event_id", eventId).maybeSingle(),
  ]);
  if (!event) return { ok: false, error: ERRORS.GIFTS_CLOSED };

  const { fee, total } = weddingTotals(base, event.fee_mode);
  const anonymous = form.get("anonymous") === "on";
  const { data, error } = await admin.rpc("create_gift", {
    p_event: eventId,
    p_name: input.fullName,
    p_phone: phone.phone,
    p_email: input.email,
    p_amount_kobo: total,
    p_fee_kobo: fee,
    p_message: input.message,
    p_show_message: form.get("showMessage") === "on" && input.message.length > 0,
    p_anonymous: anonymous,
  });
  if (error) return failure(error, "create_gift");

  return checkout({
    purpose: "gift",
    rowId: (data as { gift_id: string }).gift_id,
    amountKobo: total,
    customer: { name: input.fullName, email: input.email, phone: phone.phone },
    title: page?.couple_names || event.title,
    description: "Cash gift",
    eventId,
  });
}
