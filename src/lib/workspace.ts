import "server-only";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/supabase/server";

export type Role = "owner" | "admin" | "staff";
export type WorkspaceSummary = { id: string; name: string; role: Role };

// Which workspace the person is looking at, when they belong to more than one
export const WORKSPACE_COOKIE = "ariya_org";

// The signed-in user's current workspace. New accounts get a personal one from a signup trigger;
// accounts that predate Ariya get one here on first visit. Anyone invited into other workspaces
// can switch between them; the choice is remembered in a cookie (and checked against their
// memberships every time, so a forged cookie changes nothing).
export async function getWorkspace() {
  const { supabase, user } = await requireUser();
  if (!user) redirect("/login");

  const load = () =>
    supabase.from("organization_members").select("role, organizations(id, name)").eq("user_id", user.id).order("created_at");

  let { data, error } = await load();
  if (!error && !data?.length) {
    const created = await supabase.rpc("ensure_workspace");
    if (created.error) throw created.error;
    ({ data, error } = await load());
  }
  if (error || !data?.length) throw new Error("No workspace found for this account");

  const workspaces: WorkspaceSummary[] = data.map((m) => {
    const o = m.organizations as unknown as { id: string; name: string };
    return { id: o.id, name: o.name, role: m.role as Role };
  });
  const wanted = (await cookies()).get(WORKSPACE_COOKIE)?.value;
  const current = workspaces.find((w) => w.id === wanted) ?? workspaces[0];

  return {
    supabase,
    user,
    org: { id: current.id, name: current.name },
    role: current.role,
    canManage: current.role === "owner" || current.role === "admin",
    workspaces,
  };
}

// Access to ONE event, decided by the workspace that owns it (not the one currently selected).
// A person can belong to several workspaces with different roles, so event pages must never use
// the current workspace's role. Returns null when the event doesn't exist or the person isn't a member
// of its workspace; published events are readable by anyone, so existence alone proves nothing.
export async function findEventAccess(eventId: string) {
  const ctx = await getWorkspace();
  if (!/^[0-9a-f-]{36}$/i.test(eventId)) return null;
  const { data } = await ctx.supabase.from("events").select("org_id").eq("id", eventId).maybeSingle();
  const membership = data ? ctx.workspaces.find((w) => w.id === data.org_id) : undefined;
  if (!membership) return null;
  return { ...ctx, org: { id: membership.id, name: membership.name }, role: membership.role, canManage: membership.role === "owner" || membership.role === "admin" };
}

export async function getEventAccess(eventId: string) {
  const access = await findEventAccess(eventId);
  if (!access) notFound();
  return access;
}
