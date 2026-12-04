"use server";

import { z } from "zod";
import { extractLookup, toCheckinResult, type CheckinResult } from "@/lib/checkin";
import type { RosterEntry, RosterResponse, SyncResponse, SyncResult } from "@/lib/offline-roster";
import { createClient } from "@/lib/supabase/server";

// `ceremony` is the ceremony this gate is scanning for (multi-part events), or null
const ceremonyId = (c: string | null) => (c && /^[0-9a-f-]{36}$/i.test(c) ? c : null);
const reasonOf = (message: string) => (message.includes("FORBIDDEN") ? "FORBIDDEN" : "ERROR") as "FORBIDDEN" | "ERROR";

// `force`: let a guest in to a ceremony they didn't choose (recorded as an override)
export async function checkIn(eventId: string, ceremony: string | null, input: string, force = false): Promise<CheckinResult> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("check_in", { p_event: eventId, p_lookup: extractLookup(input), p_ceremony: ceremonyId(ceremony), p_force: force === true });
  if (error) return { ok: false, reason: reasonOf(error.message) };
  return toCheckinResult(data);
}

// The guest list for offline check-in (organizer login: full phone numbers)
export async function getRoster(eventId: string, ceremony: string | null): Promise<RosterResponse> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("event_roster", { p_event: eventId, p_ceremony: ceremonyId(ceremony) });
  if (error) return { ok: false, reason: reasonOf(error.message) };
  return { ok: true, roster: data as RosterEntry[] };
}

const syncItemsSchema = z.array(z.object({ lookup: z.string().min(1).max(100), at: z.string().max(40), force: z.boolean().optional() })).max(500);

// Queued check-ins from the device; the first check-in of a ticket (per ceremony) wins
export async function syncCheckIns(eventId: string, ceremony: string | null, items: { lookup: string; at: string; force?: boolean }[]): Promise<SyncResponse> {
  const parsed = syncItemsSchema.safeParse(items);
  if (!parsed.success) return { ok: false, reason: "ERROR" };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("sync_check_ins", { p_event: eventId, p_items: parsed.data, p_ceremony: ceremonyId(ceremony) });
  if (error) return { ok: false, reason: reasonOf(error.message) };
  return { ok: true, results: data as SyncResult[] };
}
