"use server";

import { z } from "zod";
import { extractLookup, toCheckinResult, type CheckinResult } from "@/lib/checkin";
import type { RosterEntry, RosterResponse, SyncResponse, SyncResult } from "@/lib/offline-roster";
import { createAdminClient } from "@/lib/supabase/server";

const TOKEN = /^[a-f0-9]{36}$/;
const syncItems = z.array(z.object({ lookup: z.string().min(1).max(100), at: z.string().max(40), force: z.boolean().optional() })).max(500);
// The ceremony this gate is scanning for (multi-part events), or null
const ceremonyId = (c: string | null) => (c && /^[0-9a-f-]{36}$/i.test(c) ? c : null);

// Check-in authorised by a gate link instead of a login. The SQL function re-checks that the
// link is live (not revoked, not expired, event not cancelled) on every call.
// `force`: let a guest in to a ceremony they didn't choose (recorded as an override)
export async function gateCheckIn(token: string, ceremony: string | null, input: string, force = false): Promise<CheckinResult> {
  if (!TOKEN.test(token)) return { ok: false, reason: "FORBIDDEN" };
  const { data, error } = await createAdminClient().rpc("gate_check_in", { p_token: token, p_lookup: extractLookup(input), p_ceremony: ceremonyId(ceremony), p_force: force === true });
  if (error) return { ok: false, reason: error.message.includes("FORBIDDEN") ? "FORBIDDEN" : "ERROR" };
  return toCheckinResult(data, { maskPhone: true });
}

// The guest list for offline check-in, with phone numbers masked to the last 4 digits
export async function gateGetRoster(token: string, ceremony: string | null): Promise<RosterResponse> {
  if (!TOKEN.test(token)) return { ok: false, reason: "FORBIDDEN" };
  const { data, error } = await createAdminClient().rpc("gate_roster", { p_token: token, p_ceremony: ceremonyId(ceremony) });
  if (error) return { ok: false, reason: error.message.includes("FORBIDDEN") ? "FORBIDDEN" : "ERROR" };
  return { ok: true, roster: data as RosterEntry[] };
}

export async function gateSyncCheckIns(token: string, ceremony: string | null, items: { lookup: string; at: string; force?: boolean }[]): Promise<SyncResponse> {
  if (!TOKEN.test(token)) return { ok: false, reason: "FORBIDDEN" };
  const parsed = syncItems.safeParse(items);
  if (!parsed.success) return { ok: false, reason: "ERROR" };
  const { data, error } = await createAdminClient().rpc("gate_sync_check_ins", { p_token: token, p_items: parsed.data, p_ceremony: ceremonyId(ceremony) });
  if (error) return { ok: false, reason: error.message.includes("FORBIDDEN") ? "FORBIDDEN" : "ERROR" };
  return { ok: true, results: data as SyncResult[] };
}
