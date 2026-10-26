"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

export type GateFormState = { error?: string };

const ERRORS: Record<string, string> = {
  LABEL_REQUIRED: "Give the link a name, e.g. Main gate.",
  TOO_MANY_LINKS: "You already have 20 active links. Turn some off first.",
  EVENT_CANCELLED: "This event is cancelled.",
  FORBIDDEN: "Only workspace owners and admins can manage gate links.",
};

export async function createGateLink(eventId: string, _: GateFormState, form: FormData): Promise<GateFormState> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("create_gate_link", { p_event: eventId, p_label: String(form.get("label") ?? "") });
  if (error) {
    const code = Object.keys(ERRORS).find((k) => error.message.includes(k));
    if (!code) console.error("create_gate_link failed", error);
    return { error: code ? ERRORS[code] : "Could not create the link. Please try again." };
  }
  revalidatePath(`/dashboard/events/${eventId}/gate`);
  return {};
}

export async function revokeGateLink(eventId: string, linkId: string) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("revoke_gate_link", { p_link: linkId });
  if (error) throw error;
  revalidatePath(`/dashboard/events/${eventId}/gate`);
}
