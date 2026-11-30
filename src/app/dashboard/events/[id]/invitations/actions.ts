"use server";

import { revalidatePath } from "next/cache";
import { normalizePhone } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";

export type AddInvitesState = { error?: string; added?: number; skipped?: string[] };

const MAX_LINES = 500;

// One guest per line: "Aunty Bisi, 0803 123 4567, 2". The name comes first; after it, anything that
// reads as a phone number is the phone, and a whole number from 1 to 10 is how many people the
// invitation covers (the guest plus their plus-ones). Commas, tabs or semicolons separate the parts,
// so a column copied from a spreadsheet works too.
function parseLine(line: string): { name: string; phone: string | null; seats: number } | { problem: string } {
  const parts = line.split(/[,;\t]/).map((p) => p.trim()).filter(Boolean);
  const name = parts.shift() ?? "";
  if (name.length < 1 || name.length > 120) return { problem: "needs a name (up to 120 characters)" };
  let phone: string | null = null;
  let seats = 1;
  for (const p of parts) {
    if (/^\d{1,2}$/.test(p)) {
      const n = Number(p);
      if (n < 1 || n > 10) return { problem: "number of people must be 1 to 10" };
      seats = n;
    } else {
      const e164 = normalizePhone(p);
      if (!e164) return { problem: `"${p}" isn't a phone number we recognise` };
      phone = e164;
    }
  }
  return { name, phone, seats };
}

export async function addInvitations(eventId: string, _: AddInvitesState, form: FormData): Promise<AddInvitesState> {
  const lines = String(form.get("guests") ?? "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return { error: "Add at least one guest, one per line." };
  if (lines.length > MAX_LINES) return { error: `Add up to ${MAX_LINES} guests at a time.` };

  const rows: { event_id: string; name: string; phone: string | null; seats: number }[] = [];
  const skipped: string[] = [];
  for (const line of lines) {
    const parsed = parseLine(line);
    if ("problem" in parsed) skipped.push(`${line.slice(0, 60)}: ${parsed.problem}`);
    else rows.push({ event_id: eventId, ...parsed });
  }
  if (!rows.length) return { error: "None of those lines could be added.", skipped };

  const supabase = await createClient();
  const { error } = await supabase.from("invitations").insert(rows);
  if (error) {
    if (error.message.includes("LIMIT_REACHED")) return { error: "An event can have up to 2,000 invitations.", skipped };
    if (error.message.includes("row-level security")) return { error: "Only workspace owners and admins can add invitations." };
    console.error("add invitations failed", error);
    return { error: "Could not add those guests. Please try again.", skipped };
  }
  revalidatePath(`/dashboard/events/${eventId}/invitations`);
  return { added: rows.length, skipped };
}

export async function setInviteOnly(eventId: string, on: boolean) {
  const supabase = await createClient();
  const { error } = await supabase.from("events").update({ invite_only: on }).eq("id", eventId);
  if (error) throw error;
  revalidatePath(`/dashboard/events/${eventId}`, "layout");
}

// Stops new RSVPs on the link. Anyone who already registered with it keeps their ticket.
export async function revokeInvitation(eventId: string, invitationId: string) {
  const supabase = await createClient();
  const { error } = await supabase.from("invitations").update({ revoked_at: new Date().toISOString() }).eq("id", invitationId).eq("event_id", eventId);
  if (error) throw error;
  revalidatePath(`/dashboard/events/${eventId}/invitations`);
}
