import type { Metadata } from "next";
import Link from "next/link";
import { EVENT_KINDS } from "@/lib/config";
import { formatEventDate } from "@/lib/format";
import { ConfirmButton } from "@/components/ConfirmButton";
import { getWorkspace } from "@/lib/workspace";
import { leaveWorkspace } from "./actions";

export const metadata: Metadata = { title: "Your events" };

const STATUS_STYLES = {
  draft: "bg-amber-50 text-amber-800",
  published: "bg-brand-soft text-brand-dark",
  cancelled: "bg-red-50 text-danger",
} as const;

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  const { supabase, org, role, canManage } = await getWorkspace();

  const { data: events } = await supabase
    .from("events")
    .select("id, title, slug, kind, starts_at, city, status, capacity")
    .eq("org_id", org.id)
    .order("starts_at", { ascending: false });

  const counts = await Promise.all(
    (events ?? []).map(async (e) => {
      const { count } = await supabase
        .from("registrations")
        .select("id", { count: "exact", head: true })
        .eq("event_id", e.id)
        .eq("status", "confirmed");
      return count ?? 0;
    }),
  );

  return (
    <>
      {error && <p className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-danger" role="alert">{error}</p>}
      <div className="mb-6 flex items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Your events</h1>
          <p className="text-sm text-muted">Registrations, payments and check-in for every event.</p>
        </div>
        {canManage && <Link href="/dashboard/events/new" className="btn-primary">New event</Link>}
      </div>

      {!events?.length ? (
        <div className="card p-10 text-center">
          <p className="text-lg font-semibold">No events yet</p>
          <p className="mx-auto mt-1 max-w-sm text-sm text-muted">
            Create an event, share the link on WhatsApp, and watch RSVPs come in.
          </p>
          {canManage && <Link href="/dashboard/events/new" className="btn-primary mt-5">Create your first event</Link>}
        </div>
      ) : (
        <ul className="grid gap-3">
          {events.map((e, i) => (
            <li key={e.id}>
              <Link href={`/dashboard/events/${e.id}`} className="card flex items-center justify-between gap-4 p-4 hover:border-brand/40">
                <div className="min-w-0">
                  <p className="truncate font-semibold">{e.title}</p>
                  <p className="text-sm text-muted">
                    {EVENT_KINDS.find((k) => k.value === e.kind)?.label} · {formatEventDate(e.starts_at)}
                    {e.city && ` · ${e.city}`}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-3 text-sm">
                  <span className="text-muted">
                    {counts[i]}
                    {e.capacity ? ` / ${e.capacity}` : ""} guests
                  </span>
                  <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${STATUS_STYLES[e.status as keyof typeof STATUS_STYLES]}`}>
                    {e.status}
                  </span>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {role !== "owner" && (
        <form action={leaveWorkspace.bind(null, org.id)} className="mt-10 text-center text-sm text-muted">
          You&apos;re {role === "admin" ? "an admin" : "staff"} in <strong>{org.name}</strong>.{" "}
          <ConfirmButton message={`Leave ${org.name}? You'll lose access until someone invites you again.`} className="font-medium text-danger hover:underline">Leave this workspace</ConfirmButton>
        </form>
      )}
    </>
  );
}
