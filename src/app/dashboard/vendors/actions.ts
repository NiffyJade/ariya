"use server";

import { revalidatePath } from "next/cache";
import { COST_CATEGORIES } from "@/lib/config";
import { backTo, textField } from "@/lib/plan";
import { getWorkspace } from "@/lib/workspace";

const PATH = "/dashboard/vendors";

export async function addVendor(form: FormData) {
  const { supabase, org, canManage } = await getWorkspace();
  if (!canManage) backTo(PATH, "Only workspace owners and admins can manage vendors.");

  const name = textField(form.get("name"), 80);
  if (!name) backTo(PATH, "Give the vendor a name.");
  const category = textField(form.get("category"), 40);
  const { error } = await supabase.from("vendors").insert({
    org_id: org.id,
    name,
    category: (COST_CATEGORIES as readonly string[]).includes(category) ? category : "Other",
    phone: textField(form.get("phone"), 30),
    email: textField(form.get("email"), 120),
    notes: textField(form.get("notes"), 1000),
  });
  if (error) {
    console.error("addVendor failed", error);
    backTo(PATH, "Could not save the vendor. Please try again.");
  }
  revalidatePath(PATH);
}

export async function deleteVendor(vendorId: string) {
  const { supabase, canManage } = await getWorkspace();
  if (!canManage) backTo(PATH, "Only workspace owners and admins can manage vendors.");
  // Costs and tasks that used this vendor keep existing, just without a vendor
  const { error } = await supabase.from("vendors").delete().eq("id", vendorId);
  if (error) {
    console.error("deleteVendor failed", error);
    backTo(PATH, "Could not remove the vendor. Please try again.");
  }
  revalidatePath(PATH);
}
