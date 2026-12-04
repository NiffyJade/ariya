import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { loadCeremonies } from "@/lib/ceremonies";
import { env } from "@/lib/env";
import { formatEventDate, formatPhone } from "@/lib/format";
import { getEventAccess } from "@/lib/workspace";
import { setInviteOnly } from "./actions";
import { AddInvitationsForm, InvitationList, type InvitationRow } from "./Invitations";

export const metadata: Metadata = { title: "Invitations" };

// Same hold as invitation_seats_taken in the database: a checkout keeps its place for 30 minutes
const HOLD_MS = 30 * 60_000;

// Places used per invitation. Server-rendered on every request, so "now" is the request time.
function placesTaken(regs: { invitation_id: string | null; status: string; created_at: string }[]) {
  const now = Date.now();
  const taken = new Map<string, number>();
  for (const r of regs) {
    const holds = r.status === "confirmed" || (r.status === "pending" && now - new Date(r.created_at).getTime() < HOLD_MS);
    if (holds && r.invitation_id) taken.set(r.invitation_id, (taken.get(r.invitation_id) ?? 0) + 1);
  }
  return taken;
}

export default async function InvitationsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { supabase, canManage } = await getEventAccess(id);
  if (!canManage) redirect(`/dashboard/events/${id}`);

  const { data: event } = await supabase.from("events").select("id, title, slug, starts_at, invite_only").eq("id", id).single();
  if (!event) notFound();
  const [{ data: invitations }, { data: regs }] = await Promise.all([
    supabase.from("invitations").select("id, token, name, phone, seats, revoked_at, created_at, ceremony_ids").eq("event_id", id).order("created_at", { ascending: false }),
    supabase.from("registrations").select("invitation_id, status, created_at").eq("event_id", id).not("invitation_id", "is", null),
  ]);

  const taken = placesTaken(regs ?? []);
  const ceremonies = await loadCeremonies(supabase, event.id);
  const ceremonyOptions = ceremonies.map((c) => ({ id: c.id, name: c.name }));
  // An invitation naming some ceremonies: their names, and the date of the first one it covers
  const coverage = (ids: string[] | null) => {
    const covered = ids && ceremonies.length ? ceremonies.filter((c) => ids.includes(c.id)) : [];
    return {
      invitedTo: covered.length ? covered.map((c) => c.name).join(" · ") : null,
      when: formatEventDate(covered[0]?.starts_at ?? event.starts_at),
    };
  };
  const rows: InvitationRow[] = (invitations ?? []).map((i) => ({
    id: i.id,
    name: i.name,
    phone: i.phone ? formatPhone(i.phone) : null,
    waPhone: i.phone ? i.phone.replace(/\D/g, "") : null,
    seats: i.seats,
    taken: taken.get(i.id) ?? 0,
    revoked: !!i.revoked_at,
    url: `${env.appUrl()}/e/${event.slug}?invite=${i.token}`,
    ceremonyIds: (i.ceremony_ids as string[] | null) ?? null,
    ...coverage((i.ceremony_ids as string[] | null) ?? null),
  }));
  const live = rows.filter((r) => !r.revoked);
  const people = live.reduce((n, r) => n + r.seats, 0);
  const registered = live.reduce((n, r) => n + Math.min(r.taken, r.seats), 0);

  return (
    <div className="mx-auto max-w-2xl">
      <Link href={`/dashboard/events/${event.id}`} className="tap text-sm text-muted hover:text-ink">← {event.title}</Link>
      <h1 className="mt-2 text-3xl">Invitations</h1>
      <p className="mt-1 text-[15px] text-muted">Give each guest their own link. It knows who they are and how many people they can bring.</p>

      <section className={`mt-6 rounded-2xl p-5 ${event.invite_only ? "bg-brand-soft" : "card"}`}>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-semibold">{event.invite_only ? "Invite only is on" : "Invite only is off"}</h2>
            <p className="mt-1 text-sm text-ink/75">
              {event.invite_only
                ? "Only guests with a personal link can RSVP. The public event page shows the date and says it's by invitation; the venue stays hidden."
                : "Anyone with the event link can RSVP. Turn this on so only the guests below can."}
            </p>
          </div>
          <form action={setInviteOnly.bind(null, event.id, !event.invite_only)} className="shrink-0">
            <button className={event.invite_only ? "btn-ghost" : "btn-primary"}>{event.invite_only ? "Turn off" : "Turn on invite only"}</button>
          </form>
        </div>
      </section>

      {!!rows.length && (
        <dl className="mt-6 grid grid-cols-3 gap-3">
          {[
            ["Invitations", live.length],
            ["People", people],
            ["Registered", registered],
          ].map(([label, value]) => (
            <div key={label} className="card px-3.5 py-4">
              <dt className="text-[13px] font-medium text-muted">{label}</dt>
              <dd className="display mt-1 text-3xl">{value}</dd>
            </div>
          ))}
        </dl>
      )}

      <section className="card mt-6 p-5">
        <h2 className="mb-3 font-semibold">Add guests</h2>
        <AddInvitationsForm eventId={event.id} ceremonies={ceremonyOptions} />
      </section>

      <section className="card mt-6 overflow-hidden">
        <div className="flex items-center justify-between border-b border-line p-4">
          <h2 className="font-semibold">Guest list</h2>
          <span className="text-sm text-muted">{rows.length} {rows.length === 1 ? "invitation" : "invitations"}</span>
        </div>
        {!rows.length ? (
          <p className="p-6 text-center text-sm text-muted">No guests yet. Add them above, then send each one their link on WhatsApp.</p>
        ) : (
          <InvitationList eventId={event.id} eventTitle={event.title} rows={rows} ceremonies={ceremonyOptions} />
        )}
      </section>
    </div>
  );
}
