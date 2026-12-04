"use server";

import { revalidatePath } from "next/cache";
import { normalizePhone } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";

// Multi-part events: the ceremonies ticked on a form. null means all of them (also when the event has
// none); an empty list means none were ticked.
async function chosenCeremonies(supabase: Awaited<ReturnType<typeof createClient>>, eventId: string, form: FormData) {
  const { data } = await supabase.from("event_ceremonies").select("id").eq("event_id", eventId);
  const all = (data ?? []).map((c) => c.id as string);
  if (all.length < 2) return null; // the form only offers a choice when there are two or more
  const ticked = form.getAll("ceremony").map(String).filter((id) => all.includes(id));
  return ticked.length === all.length ? null : ticked;
}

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

  const supabase = await createClient();
  const ceremonyIds = await chosenCeremonies(supabase, eventId, form);
  if (ceremonyIds?.length === 0) return { error: "Tick at least one ceremony these guests are invited to." };

  const rows: { event_id: string; name: string; phone: string | null; seats: number; ceremony_ids: string[] | null }[] = [];
  const skipped: string[] = [];
  for (const line of lines) {
    const parsed = parseLine(line);
    if ("problem" in parsed) skipped.push(`${line.slice(0, 60)}: ${parsed.problem}`);
    else rows.push({ event_id: eventId, ...parsed, ceremony_ids: ceremonyIds });
  }
  if (!rows.length) return { error: "None of those lines could be added.", skipped };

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

// Change which ceremonies one invitation covers. Guests already registered keep the ceremonies they chose.
export async function setInvitationCeremonies(eventId: string, invitationId: string, _: AddInvitesState, form: FormData): Promise<AddInvitesState> {
  const supabase = await createClient();
  const ceremonyIds = await chosenCeremonies(supabase, eventId, form);
  if (ceremonyIds?.length === 0) return { error: "Tick at least one ceremony." };
  const { error } = await supabase.from("invitations").update({ ceremony_ids: ceremonyIds }).eq("id", invitationId).eq("event_id", eventId);
  if (error) return { error: "Could not save. Please try again." };
  revalidatePath(`/dashboard/events/${eventId}/invitations`);
  return { added: 0 };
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
