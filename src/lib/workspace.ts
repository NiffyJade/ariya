import "server-only";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/supabase/server";

export type Role = "owner" | "admin" | "staff";

// The signed-in user's workspace. Phase 1: one workspace per user (created at signup).
export async function getWorkspace() {
  const { supabase, user } = await requireUser();
  if (!user) redirect("/login");

  const { data, error } = await supabase
    .from("organization_members")
    .select("role, organizations(id, name)")
    .eq("user_id", user.id)
    .order("created_at")
    .limit(1)
    .single();
  if (error || !data) throw new Error("No workspace found for this account");

  const org = data.organizations as unknown as { id: string; name: string };
  const role = data.role as Role;
  return { supabase, user, org, role, canManage: role === "owner" || role === "admin" };
}
