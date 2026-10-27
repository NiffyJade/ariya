"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { flushOutboxSoon } from "@/lib/outbox";
import { getEventAccess } from "@/lib/workspace";

export async function setEventStatus(eventId: string, status: "draft" | "published" | "cancelled") {
  const { supabase, canManage } = await getEventAccess(eventId);
  if (!canManage) throw new Error("Not allowed");
  // RLS limits this to events in the caller's workspace
  const { error } = await supabase.from("events").update({ status }).eq("id", eventId);
  if (error) throw error;
  if (status === "published") after(flushOutboxSoon);
  revalidatePath(`/dashboard/events/${eventId}`);
}
