"use server";

import { revalidatePath } from "next/cache";
import { STARTER_TASKS } from "@/lib/config";
import { daysBeforeEvent, todayLagos } from "@/lib/format";
import { backTo, dateField, requireManager, textField } from "@/lib/plan";
import { getEventAccess } from "@/lib/workspace";

const path = (eventId: string) => `/dashboard/events/${eventId}/tasks`;

export async function addTask(eventId: string, form: FormData) {
  const { supabase } = await requireManager(eventId);
  const title = textField(form.get("title"), 160);
  if (!title) backTo(path(eventId), "Write what needs doing.");
  const vendorId = String(form.get("vendorId") ?? "");
  const { error } = await supabase.from("tasks").insert({
    event_id: eventId,
    title,
    due_on: dateField(form.get("dueOn")),
    assignee: textField(form.get("assignee"), 60),
    vendor_id: /^[0-9a-f-]{36}$/.test(vendorId) ? vendorId : null,
  });
  if (error) {
    console.error("addTask failed", error);
    backTo(path(eventId), "Could not add the task. Please try again.");
  }
  revalidatePath(path(eventId));
}

// Any member of the workspace can move a task along
export async function setTaskStatus(eventId: string, taskId: string, status: "todo" | "doing" | "done") {
  const { supabase } = await getEventAccess(eventId);
  if (!["todo", "doing", "done"].includes(status)) return;
  const { error } = await supabase.from("tasks").update({ status }).eq("id", taskId).eq("event_id", eventId);
  if (error) {
    console.error("setTaskStatus failed", error);
    backTo(path(eventId), "Could not update the task. Please try again.");
  }
  revalidatePath(path(eventId));
}

export async function deleteTask(eventId: string, taskId: string) {
  const { supabase } = await requireManager(eventId);
  const { error } = await supabase.from("tasks").delete().eq("id", taskId).eq("event_id", eventId);
  if (error) {
    console.error("deleteTask failed", error);
    backTo(path(eventId), "Could not remove the task. Please try again.");
  }
  revalidatePath(path(eventId));
}

// A checklist for the event type with due dates counted back from the event date.
// Only when the event has no tasks yet, so a double click can't add everything twice.
export async function addStarterTasks(eventId: string) {
  const { supabase } = await requireManager(eventId);
  const { data: event } = await supabase.from("events").select("kind, starts_at").eq("id", eventId).single();
  if (!event) backTo(`/dashboard`, "That event wasn't found.");
  const { count } = await supabase.from("tasks").select("id", { count: "exact", head: true }).eq("event_id", eventId);
  if (count) backTo(path(eventId), "This event already has tasks.");

  const template = STARTER_TASKS[event.kind] ?? STARTER_TASKS.default;
  // A step whose date has already passed (planning started late) is due today, not 'overdue' on day one
  const today = todayLagos();
  const { error } = await supabase.from("tasks").insert(template.map((t) => ({ event_id: eventId, title: t.title, due_on: [daysBeforeEvent(event.starts_at, t.daysBefore), today].sort().at(-1) })));
  if (error) {
    console.error("addStarterTasks failed", error);
    backTo(path(eventId), "Could not add the checklist. Please try again.");
  }
  revalidatePath(path(eventId));
}
