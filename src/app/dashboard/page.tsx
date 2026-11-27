import type { Metadata } from "next";
import Link from "next/link";
import { ConfirmButton } from "@/components/ConfirmButton";
import { ArrowRight, Plus } from "@/components/icons";
import { CountUp } from "@/components/Motion";
import { EVENT_KINDS, TIMEZONE } from "@/lib/config";
import { formatEventDate } from "@/lib/format";
import { getWorkspace } from "@/lib/workspace";
import { leaveWorkspace } from "./actions";

export const metadata: Metadata = { title: "Your events" };

const STATUS_STYLES = {
  draft: "bg-amber-50 text-amber-800 ring-amber-200",
  published: "bg-brand-soft text-brand-dark ring-brand/15",
  cancelled: "bg-red-50 text-danger ring-red-200",
} as const;

const part = (iso: string, opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-NG", { timeZone: TIMEZONE, ...opts }).format(new Date(iso));

// Greeting by Lagos time of day
function greeting() {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: TIMEZONE, hour: "numeric", hour12: false }).format(new Date()));
  return hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
}
const isUpcoming = (iso: string) => new Date(iso).getTime() > Date.now();

// "Today", "Tomorrow" or "In 12 days", counted in Lagos calendar days; nothing once the day has passed
const lagosDate = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: TIMEZONE }).format(d);
function countdown(iso: string) {
  const days = Math.round((Date.parse(lagosDate(new Date(iso))) - Date.parse(lagosDate(new Date()))) / 86_400_000);
  if (days < 0) return null;
  return days === 0 ? "Today" : days === 1 ? "Tomorrow" : `In ${days} days`;
}

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  const { supabase, org, user, role, canManage } = await getWorkspace();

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

  const first = String(user.user_metadata?.full_name ?? "").trim().split(/\s+/)[0];
  const upcoming = (events ?? []).filter((e) => e.status === "published" && isUpcoming(e.starts_at)).length;
  const guests = counts.reduce((a, b) => a + b, 0);

  return (
    <>
      {error && <p className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-danger" role="alert">{error}</p>}
      <div className="reveal mb-10 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0 max-w-full">
          <p className="eyebrow truncate">{org.name}</p>
          <h1 className="mt-2 text-4xl sm:text-5xl">
            {greeting()}
            {first ? <span className="display-italic text-gold">, {first}</span> : null}
          </h1>
          <p className="mt-2 text-[15px] text-muted">Your events, guests and payments at a glance.</p>
        </div>
        {canManage && (
          <Link href="/dashboard/events/new" className="btn-primary">
            <Plus /> New event
          </Link>
        )}
      </div>

      {!!events?.length && (
        <dl className="reveal mb-8 grid grid-cols-3 gap-3" style={{ "--d": 1 } as React.CSSProperties}>
          {[
            ["Events", events.length, "Events"],
            ["Upcoming", upcoming, "Upcoming"],
            ["Confirmed guests", guests, "Guests"],
          ].map(([label, value, short]) => (
            <div key={label} className="card px-3.5 py-4 sm:px-5">
              {/* Phones get a short sentence-case label that fits on one line */}
              <dt className="text-[13px] font-medium text-muted sm:text-xs sm:font-semibold sm:uppercase sm:tracking-[0.16em]">
                <span className="sm:hidden">{short}</span>
                <span className="hidden sm:inline">{label}</span>
              </dt>
              <dd className="display mt-1 text-3xl"><CountUp value={Number(value)} /></dd>
            </div>
          ))}
        </dl>
      )}

      {!events?.length ? (
        <div className="card reveal relative overflow-hidden px-6 py-16 text-center" style={{ "--d": 1 } as React.CSSProperties}>
          <div aria-hidden="true" className="absolute -top-24 left-1/2 size-72 -translate-x-1/2 rounded-full bg-champagne/40 blur-3xl" />
          <div className="relative">
            <span className="mx-auto grid size-14 place-items-center rounded-2xl bg-brand-soft text-brand"><Plus className="size-6" /></span>
            <p className="display mt-6 text-3xl">No events yet</p>
            <p className="mx-auto mt-2 max-w-sm text-[15px] text-muted">Create an event, share the link on WhatsApp, and watch the RSVPs come in.</p>
            {canManage && (
              <Link href="/dashboard/events/new" className="btn-primary mt-7">
                Create your first event <ArrowRight />
              </Link>
            )}
          </div>
        </div>
      ) : (
        <ul className="grid grid-cols-1 gap-3">
          {events.map((e, i) => {
            const pct = e.capacity ? Math.min(100, Math.round((counts[i] / e.capacity) * 100)) : null;
            const when = countdown(e.starts_at);
            return (
              <li key={e.id} className="reveal" style={{ "--d": 2 + Math.min(i, 5) } as React.CSSProperties}>
                <Link href={`/dashboard/events/${e.id}`} className="card group flex items-center gap-5 p-4 pr-5 transition duration-300 hover:-translate-y-0.5 hover:border-brand/30 hover:shadow-lift">
                  <div className="grid size-16 shrink-0 place-items-center rounded-2xl bg-ivory text-center leading-none ring-1 ring-line">
                    <div>
                      <p className="text-xs font-bold uppercase tracking-[0.18em] text-gold">{part(e.starts_at, { month: "short" })}</p>
                      <p className="display mt-1 text-2xl">{part(e.starts_at, { day: "numeric" })}</p>
                    </div>
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="line-clamp-2 text-lg font-semibold leading-snug tracking-tight sm:line-clamp-1">{e.title}</p>
                    <p className="truncate text-sm text-muted">
                      {EVENT_KINDS.find((k) => k.value === e.kind)?.label} · {formatEventDate(e.starts_at)}
                      {e.city && ` · ${e.city}`}
                    </p>
                    {/* On a phone the status and guest count sit under the title, so the title gets the full width */}
                    <p className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm sm:hidden">
                      <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ring-1 ${STATUS_STYLES[e.status as keyof typeof STATUS_STYLES]}`}>{e.status}</span>
                      {when && e.status !== "cancelled" && <span className="font-semibold text-gold">{when}</span>}
                      <span className="text-muted">
                        {counts[i]}
                        {e.capacity ? ` / ${e.capacity}` : ""} guests
                      </span>
                    </p>
                    {pct !== null && <div className="mt-2.5 h-1 max-w-56 overflow-hidden rounded-full bg-ink/10"><div className="h-full rounded-full bg-gradient-to-r from-brand to-brand-bright" style={{ width: `${pct}%` }} /></div>}
                  </div>
                  <div className="hidden shrink-0 flex-col items-end gap-2 text-sm sm:flex">
                    <span className="flex items-center gap-2.5">
                      {when && e.status !== "cancelled" && <span className="font-semibold text-gold">{when}</span>}
                      <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ring-1 ${STATUS_STYLES[e.status as keyof typeof STATUS_STYLES]}`}>{e.status}</span>
                    </span>
                    <span className="text-muted">
                      {counts[i]}
                      {e.capacity ? ` / ${e.capacity}` : ""} guests
                    </span>
                  </div>
                  <ArrowRight className="hidden size-5 shrink-0 text-ink/25 transition group-hover:translate-x-1 group-hover:text-brand sm:block" />
                </Link>
              </li>
            );
          })}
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
