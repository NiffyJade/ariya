"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { lagosLocalToIso } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";

export type CeremonyFormState = { error?: string; saved?: boolean };

const LOCAL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const schema = z.object({
  name: z.string().trim().min(1, "Give the ceremony a name, e.g. Reception.").max(60),
  startsAt: z.string().regex(LOCAL, "Pick when it starts."),
  endsAt: z.union([z.literal(""), z.string().regex(LOCAL)]),
  venueName: z.string().trim().max(120),
  venueAddress: z.string().trim().max(200),
  city: z.string().trim().max(60),
});

// Adds a ceremony, or updates one when `ceremonyId` is given. Owners and admins only (database policy).
export async function saveCeremony(eventId: string, ceremonyId: string | null, _: CeremonyFormState, form: FormData): Promise<CeremonyFormState> {
  const parsed = schema.safeParse({
    name: form.get("name"),
    startsAt: form.get("startsAt"),
    endsAt: form.get("endsAt") ?? "",
    venueName: form.get("venueName") ?? "",
    venueAddress: form.get("venueAddress") ?? "",
    city: form.get("city") ?? "",
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const v = parsed.data;
  const startsAt = lagosLocalToIso(v.startsAt);
  const endsAt = v.endsAt ? lagosLocalToIso(v.endsAt) : null;
  if (!startsAt || (v.endsAt && !endsAt)) return { error: "That date or time isn't valid." };
  const row = {
    name: v.name,
    starts_at: startsAt,
    ends_at: endsAt,
    venue_name: v.venueName,
    venue_address: v.venueAddress,
    city: v.city,
  };
  if (row.ends_at && row.ends_at <= row.starts_at) return { error: "The end must be after the start." };

  const supabase = await createClient();
  const { error } = ceremonyId
    ? await supabase.from("event_ceremonies").update(row).eq("id", ceremonyId).eq("event_id", eventId)
    : await supabase.from("event_ceremonies").insert({ ...row, event_id: eventId });
  if (error) {
    if (error.message.includes("LIMIT_REACHED")) return { error: "An event can have up to 8 ceremonies." };
    if (error.message.includes("row-level security")) return { error: "Only workspace owners and admins can change ceremonies." };
    console.error("save ceremony failed", error);
    return { error: "Could not save the ceremony. Please try again." };
  }
  revalidatePath(`/dashboard/events/${eventId}`, "layout");
  return { saved: true };
}

export async function deleteCeremony(eventId: string, ceremonyId: string) {
  const supabase = await createClient();
  const { error } = await supabase.from("event_ceremonies").delete().eq("id", ceremonyId).eq("event_id", eventId);
  if (error) throw error;
  revalidatePath(`/dashboard/events/${eventId}`, "layout");
}
