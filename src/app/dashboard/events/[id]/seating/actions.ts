"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { MAX_TABLE_SEATS } from "@/lib/seating";
import { createClient } from "@/lib/supabase/server";

export type SeatingState = { error?: string; message?: string };

const ERRORS: Record<string, string> = {
  TABLE_FULL: "That table doesn't have room for all of them. Pick fewer guests or a bigger table.",
  GUEST_INVALID: "One of those guests can't be seated here. Refresh and try again.",
  SEAT_INVALID: "That seat doesn't exist at this table.",
  SEATS_IN_USE: "Someone is sitting in a seat you'd remove. Move them first.",
  LIMIT_REACHED: "An event can have up to 300 tables.",
  CEREMONY_REQUIRED: "Choose a ceremony first.",
  FORBIDDEN: "Only workspace owners and admins can change the seating.",
  "row-level security": "Only workspace owners and admins can change the seating.",
  "duplicate key": "There's already a table with that name.",
};

function friendly(message: string) {
  const code = Object.keys(ERRORS).find((k) => message.includes(k));
  if (!code) console.error("seating action failed:", message);
  return code ? ERRORS[code] : "Something went wrong. Please try again.";
}

const uuid = z.string().uuid();
const refresh = (eventId: string) => revalidatePath(`/dashboard/events/${eventId}`, "layout");

const tableSchema = z.object({
  name: z.string().trim().min(1, "Give the table a name.").max(40),
  seats: z.coerce.number().int().min(1, "A table needs at least one seat.").max(MAX_TABLE_SEATS, `Up to ${MAX_TABLE_SEATS} seats a table.`),
});

// "Table" + 10 adds Table 1 to Table 10, carrying on from the highest number already used.
// A single table with its own name ("Bride's family") keeps that name.
export async function addTables(eventId: string, ceremonyId: string | null, _: SeatingState, form: FormData): Promise<SeatingState> {
  const parsed = tableSchema
    .extend({ count: z.coerce.number().int().min(1).max(100, "Add up to 100 tables at a time.") })
    .safeParse({ name: form.get("name") || "Table", seats: form.get("seats"), count: form.get("count") || 1 });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { name, seats, count } = parsed.data;

  const supabase = await createClient();
  const q = supabase.from("seating_tables").select("name, sort").eq("event_id", eventId);
  const { data: existing } = await (ceremonyId ? q.eq("ceremony_id", ceremonyId) : q.is("ceremony_id", null));
  const prefix = `${name.toLowerCase()} `;
  const highest = Math.max(0, ...(existing ?? []).map((t) => (t.name.toLowerCase().startsWith(prefix) ? Number(t.name.slice(prefix.length)) || 0 : 0)));
  const sort = Math.max(0, ...(existing ?? []).map((t) => t.sort));
  const numbered = count > 1 || name.toLowerCase() === "table";
  const rows = Array.from({ length: count }, (_, i) => ({
    event_id: eventId,
    ceremony_id: ceremonyId,
    name: numbered ? `${name} ${highest + i + 1}`.slice(0, 40) : name,
    seats,
    sort: sort + i + 1,
  }));
  const { error } = await supabase.from("seating_tables").insert(rows);
  if (error) return { error: friendly(error.message) };
  refresh(eventId);
  return { message: count > 1 ? `Added ${count} tables.` : `Added ${rows[0].name}.` };
}

export async function updateTable(eventId: string, tableId: string, _: SeatingState, form: FormData): Promise<SeatingState> {
  const parsed = tableSchema.safeParse({ name: form.get("name"), seats: form.get("seats") });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const supabase = await createClient();
  const { error } = await supabase.from("seating_tables").update(parsed.data).eq("id", tableId).eq("event_id", eventId);
  if (error) return { error: friendly(error.message) };
  refresh(eventId);
  return { message: "Saved." };
}

export async function deleteTable(eventId: string, tableId: string) {
  const supabase = await createClient();
  const { error } = await supabase.from("seating_tables").delete().eq("id", tableId).eq("event_id", eventId);
  if (error) throw error;
  refresh(eventId);
}

export async function seatGuests(eventId: string, tableId: string, guestIds: string[]): Promise<SeatingState> {
  const ids = z.array(uuid).min(1).max(MAX_TABLE_SEATS).safeParse(guestIds);
  if (!uuid.safeParse(tableId).success) return { error: "Choose a table." };
  if (!ids.success) return { error: `Choose between 1 and ${MAX_TABLE_SEATS} guests.` };
  const supabase = await createClient();
  const { error } = await supabase.rpc("seat_guests", { p_table: tableId, p_registrations: ids.data });
  if (error) return { error: friendly(error.message) };
  refresh(eventId);
  return {};
}

export async function changeSeat(eventId: string, tableId: string, guestId: string, seat: number): Promise<SeatingState> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_seat", { p_table: tableId, p_registration: guestId, p_seat: seat });
  if (error) return { error: friendly(error.message) };
  refresh(eventId);
  return {};
}

export async function unseatGuest(eventId: string, tableId: string, guestId: string): Promise<SeatingState> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("unseat_guest", { p_table: tableId, p_registration: guestId });
  if (error) return { error: friendly(error.message) };
  refresh(eventId);
  return {};
}

export async function autoSeat(eventId: string, ceremonyId: string | null): Promise<SeatingState> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("auto_seat", { p_event: eventId, p_ceremony: ceremonyId });
  if (error) return { error: friendly(error.message) };
  refresh(eventId);
  const r = data as { seated: number; left: number };
  const seated = `Seated ${r.seated} ${r.seated === 1 ? "guest" : "guests"}.`;
  return { message: r.left ? `${seated} ${r.left} still need a seat: add more tables or bigger ones.` : seated };
}

// Tables set up before the event had ceremonies: give them to one ceremony
export async function moveTablesToCeremony(eventId: string, ceremonyId: string): Promise<SeatingState> {
  const supabase = await createClient();
  const { error } = await supabase.from("seating_tables").update({ ceremony_id: ceremonyId }).eq("event_id", eventId).is("ceremony_id", null);
  if (error) return { error: friendly(error.message) };
  refresh(eventId);
  return {};
}
