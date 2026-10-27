"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { WORKSPACE_COOKIE } from "@/lib/workspace";

export async function rememberWorkspace(orgId: string) {
  (await cookies()).set(WORKSPACE_COOKIE, orgId, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 24 * 365 });
}

// Only workspaces the person actually belongs to can be selected
export async function switchWorkspace(orgId: string) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data } = await supabase.from("organization_members").select("org_id").eq("org_id", orgId).eq("user_id", user.id).maybeSingle();
  if (data) await rememberWorkspace(orgId);
  redirect("/dashboard");
}

export async function leaveWorkspace(orgId: string) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("leave_workspace", { p_org: orgId });
  if (error) {
    console.error("leave_workspace failed", error);
    redirect(`/dashboard?error=${encodeURIComponent(error.message.includes("OWNER_CANNOT_LEAVE") ? "The owner can't leave the workspace." : "Could not leave the workspace. Please try again.")}`);
  }
  // Fall back to whichever workspace comes first
  (await cookies()).delete(WORKSPACE_COOKIE);
  redirect("/dashboard");
}
