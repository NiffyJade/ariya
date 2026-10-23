import "server-only";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/supabase/server";

export type Role = "owner" | "admin" | "staff";

// The signed-in user's workspace. New accounts get one from a signup trigger; accounts
// that predate Ariya (e.g. from another app in the same Supabase project) get one here
// on first visit.
export async function getWorkspace() {
  const { supabase, user } = await requireUser();
  if (!user) redirect("/login");

  const load = () =>
    supabase
      .from("organization_members")
      .select("role, organizations(id, name)")
      .eq("user_id", user.id)
      .order("created_at")
      .limit(1)
      .maybeSingle();

  let { data, error } = await load();
  if (!error && !data) {
    const created = await supabase.rpc("ensure_workspace");
    if (created.error) throw created.error;
    ({ data, error } = await load());
  }
  if (error || !data) throw new Error("No workspace found for this account");

  const org = data.organizations as unknown as { id: string; name: string };
  const role = data.role as Role;
  return { supabase, user, org, role, canManage: role === "owner" || role === "admin" };
}
