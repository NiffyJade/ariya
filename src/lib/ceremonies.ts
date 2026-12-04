import type { SupabaseClient } from "@supabase/supabase-js";
import { formatEventDate, TIME_ONLY } from "@/lib/format";

// One part of a multi-part event: a traditional wedding, the church service, the reception
export type Ceremony = {
  id: string;
  name: string;
  starts_at: string;
  ends_at: string | null;
  venue_name: string;
  venue_address: string;
  city: string;
};

export const CEREMONY_PRESETS = ["Traditional wedding", "Church wedding", "Court wedding", "Nikkah", "Reception", "After-party"];
export const MAX_CEREMONIES = 8; // also enforced by a trigger in 0013_ceremonies.sql

export async function loadCeremonies(client: SupabaseClient, eventId: string): Promise<Ceremony[]> {
  const { data } = await client
    .from("event_ceremonies")
    .select("id, name, starts_at, ends_at, venue_name, venue_address, city")
    .eq("event_id", eventId)
    .order("starts_at");
  return (data ?? []) as Ceremony[];
}

// "Sat, 12 Dec 2026, 10:00 am – 2:00 pm"
export function ceremonyTime(c: Pick<Ceremony, "starts_at" | "ends_at">) {
  return `${formatEventDate(c.starts_at)}${c.ends_at ? ` – ${formatEventDate(c.ends_at, TIME_ONLY)}` : ""}`;
}

export const ceremonyPlace = (c: Pick<Ceremony, "venue_name" | "city">) => [c.venue_name, c.city].filter(Boolean).join(", ");

export function mapsUrl(c: Pick<Ceremony, "venue_name" | "venue_address" | "city">) {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([c.venue_name, c.venue_address, c.city].filter(Boolean).join(", "))}`;
}
