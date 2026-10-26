"use server";

import { z } from "zod";
import { extractLookup, toCheckinResult, type CheckinResult } from "@/lib/checkin";
import type { RosterEntry, RosterResponse, SyncResponse, SyncResult } from "@/lib/offline-roster";
import { createClient } from "@/lib/supabase/server";

export async function checkIn(eventId: string, input: string): Promise<CheckinResult> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("check_in", { p_event: eventId, p_lookup: extractLookup(input) });
  if (error) return { ok: false, reason: error.message.includes("FORBIDDEN") ? "FORBIDDEN" : "ERROR" };
  return toCheckinResult(data);
}

// The guest list for offline check-in (organizer login: full phone numbers)
export async function getRoster(eventId: string): Promise<RosterResponse> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("event_roster", { p_event: eventId });
  if (error) return { ok: false, reason: error.message.includes("FORBIDDEN") ? "FORBIDDEN" : "ERROR" };
  return { ok: true, roster: data as RosterEntry[] };
}

const syncItemsSchema = z.array(z.object({ lookup: z.string().min(1).max(100), at: z.string().max(40) })).max(500);

// Queued check-ins from the device; the first check-in of a ticket wins
export async function syncCheckIns(eventId: string, items: { lookup: string; at: string }[]): Promise<SyncResponse> {
  const parsed = syncItemsSchema.safeParse(items);
  if (!parsed.success) return { ok: false, reason: "ERROR" };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("sync_check_ins", { p_event: eventId, p_items: parsed.data });
  if (error) return { ok: false, reason: error.message.includes("FORBIDDEN") ? "FORBIDDEN" : "ERROR" };
  return { ok: true, results: data as SyncResult[] };
}
