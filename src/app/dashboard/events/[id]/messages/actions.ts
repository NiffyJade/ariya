"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { flushOutboxSoon } from "@/lib/outbox";
import { createClient } from "@/lib/supabase/server";

const blastSchema = z.object({
  channel: z.enum(["sms", "email"]),
  subject: z.string().trim().max(150),
  body: z.string().trim().min(1, "Write a message.").max(2000),
  segment: z.object({
    status: z.enum(["confirmed", "checked_in", "not_checked_in", "pending"]),
    ticket_type_id: z.string().uuid().optional(),
    ceremony_id: z.string().uuid().optional(), // multi-part events: guests who chose this ceremony
    answer: z.object({ label: z.string().min(1), value: z.string().min(1) }).optional(),
  }),
});
export type BlastInput = z.infer<typeof blastSchema>;

const ERRORS: Record<string, string> = {
  INSUFFICIENT_CREDITS: "Not enough credits. Top up on the Credits page.",
  NO_RECIPIENTS: "No guests match this audience.",
  SUBJECT_REQUIRED: "Emails need a subject.",
  BODY_INVALID: "Write a message (up to 2,000 characters).",
  FORBIDDEN: "Only workspace owners and admins can send messages.",
};

function friendly(message: string) {
  const code = Object.keys(ERRORS).find((k) => message.includes(k));
  return code ? ERRORS[code] : "Something went wrong. Please try again.";
}

export type Preview = { ok: true; recipients: number; cost: number; balance: number } | { ok: false; error: string };

export async function previewBlast(eventId: string, input: BlastInput): Promise<Preview> {
  const parsed = blastSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("preview_blast", {
    p_event: eventId,
    p_channel: parsed.data.channel,
    p_body: parsed.data.body,
    p_segment: parsed.data.segment,
  });
  if (error) return { ok: false, error: friendly(error.message) };
  const p = data as { recipients: number; cost: number; balance: number };
  return { ok: true, ...p };
}

export async function sendBlast(eventId: string, input: BlastInput): Promise<{ ok: true; recipients: number; cost: number } | { ok: false; error: string }> {
  const parsed = blastSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("queue_blast", {
    p_event: eventId,
    p_channel: parsed.data.channel,
    p_subject: parsed.data.subject || null,
    p_body: parsed.data.body,
    p_segment: parsed.data.segment,
  });
  if (error) {
    if (!Object.keys(ERRORS).some((k) => error.message.includes(k))) console.error("queue_blast failed", error);
    return { ok: false, error: friendly(error.message) };
  }
  after(flushOutboxSoon);
  revalidatePath(`/dashboard/events/${eventId}/messages`);
  const r = data as { recipients: number; cost: number };
  return { ok: true, recipients: r.recipients, cost: r.cost };
}
