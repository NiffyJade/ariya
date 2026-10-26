"use server";

import { extractLookup, toCheckinResult, type CheckinResult } from "@/lib/checkin";
import { createClient } from "@/lib/supabase/server";

export async function checkIn(eventId: string, input: string): Promise<CheckinResult> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("check_in", { p_event: eventId, p_lookup: extractLookup(input) });
  if (error) return { ok: false, reason: error.message.includes("FORBIDDEN") ? "FORBIDDEN" : "ERROR" };
  return toCheckinResult(data);
}
