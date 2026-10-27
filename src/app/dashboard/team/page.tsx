import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ConfirmButton } from "@/components/ConfirmButton";
import { env } from "@/lib/env";
import { formatEventDate } from "@/lib/format";
import { getWorkspace } from "@/lib/workspace";
import { changeRole, createInvite, removeMember, revokeInvite } from "./actions";
import { ShareInvite } from "./ShareInvite";

export const metadata: Metadata = { title: "Team" };

type Member = { user_id: string; email: string; full_name: string; role: "owner" | "admin" | "staff"; joined_at: string };
type Invite = { id: string; token: string; role: "admin" | "staff"; label: string; email: string | null; expires_at: string };

const ROLE_HELP = {
  owner: "Everything, including payouts and the team.",
  admin: "Everything except payouts. Can invite and remove staff.",
  staff: "Sees events and guests, ticks off tasks and runs check-in. Never sees payments, budgets, credits or payouts.",
} as const;

// Server-rendered on every request, so "now" is the request time
const nowIso = () => new Date().toISOString();

export default async function TeamPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  const { supabase, org, user, role, canManage } = await getWorkspace();
  if (!canManage) redirect("/dashboard");

  const [{ data: members }, { data: invites }] = await Promise.all([
    supabase.rpc("workspace_members", { p_org: org.id }),
    supabase
      .from("workspace_invites")
      .select("id, token, role, label, email, expires_at")
      .eq("org_id", org.id)
      .is("accepted_at", null)
      .is("revoked_at", null)
      .gt("expires_at", nowIso())
      .order("created_at", { ascending: false }),
  ]);
  const team = (members ?? []) as Member[];
  const open = (invites ?? []) as Invite[];
  const isOwner = role === "owner";
  // Owners remove anyone but themselves; admins remove staff only
  const canRemove = (m: Member) => m.user_id !== user.id && m.role !== "owner" && (isOwner || m.role === "staff");

  return (
    <div className="mx-auto max-w-3xl">
      <h1 className="text-2xl font-bold">Team</h1>
      <p className="mb-6 text-sm text-muted">Invite people to help run <strong>{org.name}</strong>. Each invite is a link that works once and expires in 7 days.</p>

      {error && <p className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-danger" role="alert">{error}</p>}

      <section className="card p-5">
        <h2 className="mb-3 font-semibold">Invite someone</h2>
        <form action={createInvite} className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="role">Role</label>
            <select className="field" id="role" name="role" defaultValue="staff">
              <option value="staff">Staff: gate and tasks</option>
              {isOwner && <option value="admin">Admin: manages events and money</option>}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="label">Who is it for? <span className="font-normal text-muted">(your note)</span></label>
            <input className="field" id="label" name="label" placeholder="Kemi, gate lead" maxLength={80} />
          </div>
          <div className="sm:col-span-2">
            <label className="label" htmlFor="email">Lock to their email <span className="font-normal text-muted">(optional but safer: only that account can accept)</span></label>
            <input className="field" id="email" name="email" type="email" placeholder="kemi@example.com" maxLength={120} />
          </div>
          <div className="sm:col-span-2"><button className="btn-primary">Create invite link</button></div>
        </form>
        <ul className="mt-4 space-y-1 text-xs text-muted">
          {(["staff", "admin"] as const).filter((r) => r === "staff" || isOwner).map((r) => (
            <li key={r}><strong className="capitalize text-ink">{r}:</strong> {ROLE_HELP[r]}</li>
          ))}
        </ul>
      </section>

      {!!open.length && (
        <section className="card mt-6 overflow-hidden">
          <h2 className="border-b border-line p-4 font-semibold">Waiting to be accepted</h2>
          <ul className="divide-y divide-line">
            {open.map((i) => (
              <li key={i.id} className="space-y-2 p-4 text-sm">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="font-semibold">{i.label || "Unnamed invite"} <span className="font-normal capitalize text-muted">· {i.role}</span></p>
                    <p className="text-muted">
                      Expires {formatEventDate(i.expires_at, { weekday: undefined, hour: undefined, minute: undefined })}
                      {i.email ? ` · only for ${i.email}` : " · anyone with the link can use it, once"}
                    </p>
                  </div>
                  {(isOwner || i.role === "staff") && (
                    <form action={revokeInvite.bind(null, i.id)}><button className="text-xs font-medium text-danger hover:underline">Revoke</button></form>
                  )}
                </div>
                <ShareInvite url={`${env.appUrl()}/invite/${i.token}`} workspace={org.name} role={i.role} />
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="card mt-6 overflow-hidden">
        <h2 className="border-b border-line p-4 font-semibold">People ({team.length})</h2>
        <ul className="divide-y divide-line text-sm">
          {team.map((m) => (
            <li key={m.user_id} className="flex flex-wrap items-center justify-between gap-3 p-4" data-testid="member">
              <div className="min-w-0">
                <p className="font-semibold">{m.full_name}{m.user_id === user.id && <span className="ml-2 text-xs font-normal text-muted">(you)</span>}</p>
                <p className="truncate text-muted">{m.email} · joined {formatEventDate(m.joined_at, { weekday: undefined, hour: undefined, minute: undefined })}</p>
              </div>
              <div className="flex items-center gap-3">
                {isOwner && m.role !== "owner" ? (
                  <form action={changeRole.bind(null, m.user_id)} className="flex items-center gap-1">
                    <select className="field w-auto py-1 text-sm" name="role" defaultValue={m.role} aria-label={`Role for ${m.full_name}`}>
                      <option value="staff">Staff</option>
                      <option value="admin">Admin</option>
                    </select>
                    <button className="btn-ghost px-2.5 py-1 text-xs">Save</button>
                  </form>
                ) : (
                  <span className="rounded-full bg-canvas px-2.5 py-0.5 text-xs font-semibold capitalize">{m.role}</span>
                )}
                {canRemove(m) && (
                  <form action={removeMember.bind(null, m.user_id)}>
                    <ConfirmButton message={`Remove ${m.full_name} from ${org.name}? They lose access straight away.`} className="text-xs font-medium text-danger hover:underline">Remove</ConfirmButton>
                  </form>
                )}
              </div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
