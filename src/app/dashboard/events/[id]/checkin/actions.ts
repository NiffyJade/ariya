"use server";

import { createClient } from "@/lib/supabase/server";

export type CheckinResult =
  | { ok: true; alreadyCheckedIn: boolean; checkedInAt: string; code: string; guest: { name: string; phone: string }; answers: Record<string, string> }
  | { ok: false; reason: "NOT_FOUND" | "FORBIDDEN" | "ERROR" };

// Accepts a ticket URL (from the QR), a raw token, or a short code like ARY-7K3P9Q
function extractLookup(input: string) {
  const trimmed = input.trim();
  const fromUrl = trimmed.match(/\/t\/([a-f0-9]{36})/i);
  if (fromUrl) return fromUrl[1].toLowerCase();
  const code = trimmed.toUpperCase().replace(/\s+/g, "");
  if (/^[23456789A-HJ-NP-Z]{6}$/.test(code)) return `ARY-${code}`;
  return trimmed;
}

export async function checkIn(eventId: string, input: string): Promise<CheckinResult> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("check_in", { p_event: eventId, p_lookup: extractLookup(input) });
  if (error) return { ok: false, reason: error.message.includes("FORBIDDEN") ? "FORBIDDEN" : "ERROR" };

  const r = data as {
    ok: boolean;
    reason?: string;
    already_checked_in: boolean;
    checked_in_at: string;
    code: string;
    guest: { name: string; phone: string };
    answers: Record<string, string>;
  };
  if (!r.ok) return { ok: false, reason: "NOT_FOUND" };
  return { ok: true, alreadyCheckedIn: r.already_checked_in, checkedInAt: r.checked_in_at, code: r.code, guest: r.guest, answers: r.answers ?? {} };
}
