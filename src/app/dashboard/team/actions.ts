"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { backTo } from "@/lib/plan";
import { getWorkspace } from "@/lib/workspace";

const PATH = "/dashboard/team";

const ERRORS: Record<string, string> = {
  FORBIDDEN: "You don't have permission to do that.",
  EMAIL_INVALID: "That email address doesn't look right.",
  TOO_MANY_INVITES: "You already have 20 open invites. Revoke some first.",
  TEAM_FULL: "A workspace can have at most 50 people.",
  NOT_A_MEMBER: "That person isn't in this workspace any more.",
};
const friendly = (message: string) => ERRORS[Object.keys(ERRORS).find((k) => message.includes(k)) ?? ""] ?? "Something went wrong. Please try again.";

async function manager() {
  const ctx = await getWorkspace();
  if (!ctx.canManage) redirect("/dashboard");
  return ctx;
}

export async function createInvite(form: FormData) {
  const { supabase, org } = await manager();
  const role = String(form.get("role") ?? "staff") === "admin" ? "admin" : "staff";
  const { error } = await supabase.rpc("create_invite", {
    p_org: org.id,
    p_role: role,
    p_label: String(form.get("label") ?? "").trim(),
    p_email: String(form.get("email") ?? "").trim() || null,
  });
  if (error) {
    if (!Object.keys(ERRORS).some((k) => error.message.includes(k))) console.error("create_invite failed", error);
    backTo(PATH, friendly(error.message));
  }
  revalidatePath(PATH);
}

export async function revokeInvite(inviteId: string) {
  const { supabase } = await manager();
  const { error } = await supabase.rpc("revoke_invite", { p_invite: inviteId });
  if (error) backTo(PATH, friendly(error.message));
  revalidatePath(PATH);
}

export async function removeMember(userId: string) {
  const { supabase, org } = await manager();
  const { error } = await supabase.rpc("remove_member", { p_org: org.id, p_user: userId });
  if (error) backTo(PATH, friendly(error.message));
  revalidatePath(PATH);
}

export async function changeRole(userId: string, form: FormData) {
  const { supabase, org } = await manager();
  const role = String(form.get("role") ?? "") === "admin" ? "admin" : "staff";
  const { error } = await supabase.rpc("set_member_role", { p_org: org.id, p_user: userId, p_role: role });
  if (error) backTo(PATH, friendly(error.message));
  revalidatePath(PATH);
}
