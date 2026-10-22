"use server";

import { randomBytes } from "node:crypto";
import { after } from "next/server";
import { redirect } from "next/navigation";
import { z } from "zod";
import { EVENT_KINDS, PRESET_QUESTIONS } from "@/lib/config";
import { lagosLocalToIso, nairaToKobo, slugify } from "@/lib/format";
import { flushOutboxSoon } from "@/lib/outbox";
import { getWorkspace } from "@/lib/workspace";

export type CreateEventState = { error?: string };

const eventSchema = z.object({
  title: z.string().trim().min(3, "Give your event a name (at least 3 characters).").max(120),
  kind: z.enum(EVENT_KINDS.map((k) => k.value) as [string, ...string[]]),
  description: z.string().trim().max(5000),
  startsAt: z.string().min(1, "When does it start?"),
  endsAt: z.string(),
  venueName: z.string().trim().max(160),
  venueAddress: z.string().trim().max(300),
  city: z.string().trim().max(80),
  capacity: z.string(),
  feeMode: z.enum(["absorb", "pass"]),
  publish: z.boolean(),
});

export async function createEvent(_: CreateEventState, form: FormData): Promise<CreateEventState> {
  const { supabase, org, canManage } = await getWorkspace();
  if (!canManage) return { error: "Only workspace owners and admins can create events." };

  const parsed = eventSchema.safeParse({
    title: form.get("title"),
    kind: form.get("kind"),
    description: form.get("description") ?? "",
    startsAt: form.get("startsAt"),
    endsAt: form.get("endsAt") ?? "",
    venueName: form.get("venueName") ?? "",
    venueAddress: form.get("venueAddress") ?? "",
    city: form.get("city") ?? "",
    capacity: form.get("capacity") ?? "",
    feeMode: form.get("feeMode") ?? "pass",
    publish: form.get("publish") === "on",
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const input = parsed.data;

  const startsAt = lagosLocalToIso(input.startsAt);
  if (!startsAt) return { error: "Enter a valid start date and time." };
  const endsAt = input.endsAt ? lagosLocalToIso(input.endsAt) : null;
  if (input.endsAt && (!endsAt || endsAt <= startsAt)) return { error: "The end time must be after the start time." };

  const capacity = input.capacity ? Number(input.capacity) : null;
  if (capacity !== null && (!Number.isInteger(capacity) || capacity < 1)) return { error: "Capacity must be a whole number." };

  // Ticket rows arrive as parallel arrays
  const names = form.getAll("ticketName").map((v) => String(v).trim());
  const prices = form.getAll("ticketPrice").map(String);
  const quantities = form.getAll("ticketQty").map(String);
  const tickets = [];
  for (let i = 0; i < names.length; i++) {
    if (!names[i]) continue;
    const priceKobo = nairaToKobo(prices[i] || "0");
    if (priceKobo === null) return { error: `Check the price for "${names[i]}".` };
    if (priceKobo > 0 && priceKobo < 10_000) return { error: "Paid tickets must cost at least ₦100." };
    const qty = quantities[i] ? Number(quantities[i]) : null;
    if (qty !== null && (!Number.isInteger(qty) || qty < 1)) return { error: `Quantity for "${names[i]}" must be a whole number.` };
    tickets.push({ name: names[i].slice(0, 60), price_kobo: priceKobo, quantity: qty, sort: i });
  }
  if (!tickets.length) return { error: "Add at least one ticket type (it can be free)." };

  const questions = [
    ...PRESET_QUESTIONS.filter((q) => form.get(`preset_${q.key}`) === "on").map((q) => ({
      label: q.label,
      kind: q.kind,
      options: [...q.options],
      required: false,
    })),
    ...form
      .getAll("customQuestion")
      .map((v) => String(v).trim())
      .filter(Boolean)
      .map((label) => ({ label: label.slice(0, 200), kind: "text" as const, options: [], required: false })),
  ].map((q, i) => ({ ...q, sort: i }));

  const slug = `${slugify(input.title) || "event"}-${randomBytes(2).toString("hex")}`;
  const { data: event, error } = await supabase
    .from("events")
    .insert({
      org_id: org.id,
      slug,
      title: input.title,
      kind: input.kind,
      description: input.description,
      starts_at: startsAt,
      ends_at: endsAt,
      venue_name: input.venueName,
      venue_address: input.venueAddress,
      city: input.city,
      capacity,
      fee_mode: input.feeMode,
      // Publish only after tickets exist, so the page never goes live empty
      status: "draft",
    })
    .select("id")
    .single();
  if (error || !event) {
    console.error("event insert failed", error);
    return { error: "Could not create the event. Please try again." };
  }

  const [ticketRes, questionRes] = await Promise.all([
    supabase.from("ticket_types").insert(tickets.map((t) => ({ ...t, event_id: event.id }))),
    questions.length
      ? supabase.from("questions").insert(questions.map((q) => ({ ...q, event_id: event.id })))
      : Promise.resolve({ error: null }),
  ]);
  if (ticketRes.error || questionRes.error) {
    console.error("ticket/question insert failed", ticketRes.error ?? questionRes.error);
    await supabase.from("events").delete().eq("id", event.id);
    return { error: "Could not save tickets or questions. Please try again." };
  }

  if (input.publish) {
    await supabase.from("events").update({ status: "published" }).eq("id", event.id);
    after(flushOutboxSoon);
  }
  redirect(`/dashboard/events/${event.id}?created=1`);
}
