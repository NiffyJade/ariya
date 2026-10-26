"use server";

import { revalidatePath } from "next/cache";
import { COST_CATEGORIES } from "@/lib/config";
import { backTo, dateField, moneyField, requireManager, textField } from "@/lib/plan";

const path = (eventId: string) => `/dashboard/events/${eventId}/budget`;
const UUID = /^[0-9a-f-]{36}$/;

export async function setEventBudget(eventId: string, form: FormData) {
  const { supabase } = await requireManager(eventId);
  const kobo = moneyField(form.get("budget"));
  if (kobo === undefined) backTo(path(eventId), "Enter the budget as an amount in naira, e.g. 2500000.");
  const { error } = await supabase.from("events").update({ budget_kobo: kobo }).eq("id", eventId);
  if (error) {
    console.error("setEventBudget failed", error);
    backTo(path(eventId), "Could not save the budget. Please try again.");
  }
  revalidatePath(path(eventId));
}

export async function addCost(eventId: string, form: FormData) {
  const { supabase } = await requireManager(eventId);
  const name = textField(form.get("name"), 100);
  if (!name) backTo(path(eventId), "Name the cost, e.g. Catering.");
  const estimate = moneyField(form.get("estimate"));
  const agreed = moneyField(form.get("agreed"));
  if (estimate === undefined || agreed === undefined) backTo(path(eventId), "Enter amounts in naira, e.g. 450000.");
  const category = textField(form.get("category"), 40);
  const vendorId = String(form.get("vendorId") ?? "");

  const { error } = await supabase.from("budget_items").insert({
    event_id: eventId,
    name,
    category: (COST_CATEGORIES as readonly string[]).includes(category) ? category : "Other",
    vendor_id: UUID.test(vendorId) ? vendorId : null,
    estimated_kobo: estimate ?? agreed ?? 0,
    actual_kobo: agreed,
    notes: textField(form.get("notes"), 1000),
  });
  if (error) {
    console.error("addCost failed", error);
    backTo(path(eventId), "Could not add the cost. Please try again.");
  }
  revalidatePath(path(eventId));
}

export async function setAgreedPrice(eventId: string, itemId: string, form: FormData) {
  const { supabase } = await requireManager(eventId);
  const agreed = moneyField(form.get("agreed"));
  if (agreed === undefined) backTo(path(eventId), "Enter the price in naira, e.g. 450000.");
  const { error } = await supabase.from("budget_items").update({ actual_kobo: agreed }).eq("id", itemId).eq("event_id", eventId);
  if (error) {
    console.error("setAgreedPrice failed", error);
    backTo(path(eventId), "Could not save the price. Please try again.");
  }
  revalidatePath(path(eventId));
}

export async function deleteCost(eventId: string, itemId: string) {
  const { supabase } = await requireManager(eventId);
  const { error } = await supabase.from("budget_items").delete().eq("id", itemId).eq("event_id", eventId);
  if (error) {
    console.error("deleteCost failed", error);
    backTo(path(eventId), "Could not remove the cost. Please try again.");
  }
  revalidatePath(path(eventId));
}

export async function addPayment(eventId: string, itemId: string, form: FormData) {
  const { supabase } = await requireManager(eventId);
  const amount = moneyField(form.get("amount"));
  if (!amount) backTo(path(eventId), "Enter the amount you paid, in naira.");
  const paidOn = dateField(form.get("paidOn"));
  const { error } = await supabase.from("budget_payments").insert({
    item_id: itemId,
    amount_kobo: amount,
    ...(paidOn ? { paid_on: paidOn } : {}),
    note: textField(form.get("note"), 200),
  });
  if (error) {
    console.error("addPayment failed", error);
    backTo(path(eventId), "Could not record the payment. Please try again.");
  }
  revalidatePath(path(eventId));
}

export async function deletePayment(eventId: string, paymentId: string) {
  const { supabase } = await requireManager(eventId);
  const { error } = await supabase.from("budget_payments").delete().eq("id", paymentId);
  if (error) {
    console.error("deletePayment failed", error);
    backTo(path(eventId), "Could not remove the payment. Please try again.");
  }
  revalidatePath(path(eventId));
}
