"use server";

import { extractLookup, toCheckinResult, type CheckinResult } from "@/lib/checkin";
import { createAdminClient } from "@/lib/supabase/server";

// Check-in authorised by a gate link instead of a login. The SQL function re-checks that the
// link is live (not revoked, not expired, event not cancelled) on every call.
export async function gateCheckIn(token: string, input: string): Promise<CheckinResult> {
  if (!/^[a-f0-9]{36}$/.test(token)) return { ok: false, reason: "FORBIDDEN" };
  const { data, error } = await createAdminClient().rpc("gate_check_in", { p_token: token, p_lookup: extractLookup(input) });
  if (error) return { ok: false, reason: error.message.includes("FORBIDDEN") ? "FORBIDDEN" : "ERROR" };
  return toCheckinResult(data, { maskPhone: true });
}
