import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { loadCeremonies } from "@/lib/ceremonies";
import { env } from "@/lib/env";
import { formatEventDate, formatNaira, formatPhone, isLongTitle } from "@/lib/format";
import { getEventAccess } from "@/lib/workspace";
import { setEventStatus } from "./actions";
import { ShareBox } from "./ShareBox";

export const metadata: Metadata = { title: "Event" };

type Guest = {
  id: string;
  full_name: string;
  phone: string;
  email: string | null;
  answers: Record<string, string>;
  status: "pending" | "confirmed" | "cancelled";
  amount_kobo: number;
  fee_kobo: number;
  created_at: string;
  ticket_types: { name: string } | null;
  tickets: { code: string; checked_in_at: string | null } | null;
  registration_ceremonies: { ceremony_id: string }[];
};

export default async function EventPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ created?: string }>;
}) {
  const [{ id }, { created }] = await Promise.all([params, searchParams]);
  const { supabase, canManage } = await getEventAccess(id);

  const { data: event } = await supabase
    .from("events")
    .select("id, title, slug, kind, status, starts_at, venue_name, city, capacity, fee_mode, invite_only, ticket_types(id, name, price_kobo, quantity)")
    .eq("id", id)
    .single();
  if (!event) notFound();

  const { data } = await supabase
    .from("registrations")
    .select("id, full_name, phone, email, answers, status, amount_kobo, fee_kobo, created_at, ticket_types(name), tickets(code, checked_in_at), registration_ceremonies(ceremony_id)")
    .eq("event_id", id)
    .neq("status", "cancelled")
    .order("created_at", { ascending: false })
    .limit(1000);
  const guests = (data ?? []) as unknown as Guest[];

  const confirmed = guests.filter((g) => g.status === "confirmed");
  const checkedIn = confirmed.filter((g) => g.tickets?.checked_in_at).length;
  const netKobo = confirmed.reduce((sum, g) => sum + g.amount_kobo - g.fee_kobo, 0);
  const publicUrl = `${env.appUrl()}/e/${event.slug}`;

  // Multi-part events: who's coming to, and who has reached, each ceremony
  const ceremonies = await loadCeremonies(supabase, event.id);
  const { data: ceremonyCheckIns } = ceremonies.length
    ? await supabase.from("ceremony_check_ins").select("ceremony_id, override").in("ceremony_id", ceremonies.map((c) => c.id))
    : { data: [] as { ceremony_id: string; override: boolean }[] };
  const ceremonyName = new Map(ceremonies.map((c) => [c.id, c.name]));
  // "Traditional · Church" for a guest who chose some ceremonies; nothing when they chose them all
  const chosenNames = (g: Guest) =>
    ceremonies.length > 1 && g.registration_ceremonies.length < ceremonies.length
      ? ceremonies.filter((c) => g.registration_ceremonies.some((rc) => rc.ceremony_id === c.id)).map((c) => ceremonyName.get(c.id)).join(" · ") || "No ceremonies"
      : null;
  const bind = (status: "draft" | "published" | "cancelled") => setEventStatus.bind(null, event.id, status);

  return (
    <>
      <Link href="/dashboard" className="tap text-sm text-muted hover:text-ink">← Your events</Link>
      {created && (
        <p className="mt-3 rounded-xl bg-brand-soft p-3 text-sm font-medium text-brand-dark">
          Event created. {event.status === "published" ? "Share the link below to start taking RSVPs." : "Publish it when you're ready."}
        </p>
      )}

      <div className="mt-3 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className={`text-balance ${isLongTitle(event.title) ? "text-[1.7rem] leading-tight sm:text-4xl" : "text-3xl sm:text-4xl"}`}>{event.title}</h1>
          <p className="text-sm text-muted">
            {formatEventDate(event.starts_at)}
            {event.venue_name && ` · ${event.venue_name}`}
            {event.city && `, ${event.city}`}
          </p>
        </div>
        {/* Phones: check-in across the full width, everything else in an even two-column grid */}
        <div className="grid shrink-0 grid-cols-2 gap-2 text-sm sm:flex sm:max-w-md sm:flex-wrap sm:justify-end [&_.btn-ghost]:!px-4 [&_.btn-ghost]:!py-2.5 [&_.btn-ghost]:!text-sm [&_.btn-primary]:!px-4 [&_.btn-primary]:!py-2.5 [&_.btn-primary]:!text-sm [&_form_button]:w-full">
          <Link href={`/dashboard/events/${event.id}/checkin`} className="btn-primary col-span-2 !py-3 sm:!py-2.5">Check-in</Link>
          <Link href={`/dashboard/events/${event.id}/messages`} className="btn-ghost">Messages</Link>
          {canManage && <Link href={`/dashboard/events/${event.id}/invitations`} className="btn-ghost">Invitations</Link>}
          {canManage && <Link href={`/dashboard/events/${event.id}/gate`} className="btn-ghost">Gate links</Link>}
          <Link href={`/dashboard/events/${event.id}/tasks`} className="btn-ghost">Plan</Link>
          {canManage && <Link href={`/dashboard/events/${event.id}/ceremonies`} className="btn-ghost">Ceremonies</Link>}
          <Link href={`/dashboard/events/${event.id}/seating`} className="btn-ghost">Seating</Link>
          {canManage && event.kind === "wedding" && <Link href={`/dashboard/events/${event.id}/wedding`} className="btn-ghost">Couple&apos;s page</Link>}
          {canManage && <a href={`/dashboard/events/${event.id}/guests.csv`} className="btn-ghost">Export CSV</a>}
          {canManage && event.status !== "published" && event.status !== "cancelled" && (
            <form action={bind("published")}><button className="btn-ghost">Publish</button></form>
          )}
          {canManage && event.status === "published" && (
            <form action={bind("draft")}><button className="btn-ghost">Unpublish</button></form>
          )}
        </div>
      </div>

      {event.status === "published" && event.invite_only ? (
        <section className="mt-6 flex flex-col gap-3 rounded-2xl bg-brand-soft p-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-brand-dark">
            <strong>Invite only.</strong> Guests RSVP with their personal links; the public link just says the event is by invitation.
          </p>
          {canManage && <Link href={`/dashboard/events/${event.id}/invitations`} className="btn-primary shrink-0 !px-4 !py-2.5 !text-sm">Manage invitations</Link>}
        </section>
      ) : event.status === "published" ? (
        <section className="card mt-6 p-4">
          <p className="eyebrow mb-3">Registration link</p>
          <ShareBox url={publicUrl} title={event.title} />
        </section>
      ) : (
        <p className="mt-6 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
          This event is <strong>{event.status}</strong>. Guests can&apos;t register until it&apos;s published.
        </p>
      )}

      <section className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Confirmed guests" value={`${confirmed.length}${event.capacity ? ` / ${event.capacity}` : ""}`} />
        <Stat label="Checked in" value={`${checkedIn}`} hint={confirmed.length ? `${Math.round((checkedIn / confirmed.length) * 100)}% show-up` : undefined} />
        <Stat label="Awaiting payment" value={`${guests.length - confirmed.length}`} />
        {canManage && <Stat label="Your earnings" value={formatNaira(netKobo)} hint="After booking fees" />}
      </section>

      {ceremonies.length > 0 && (
        <section className="card mt-6 overflow-hidden">
          <h2 className="border-b border-line p-4 font-semibold">Ceremonies</h2>
          <ul className="divide-y divide-line">
            {ceremonies.map((c) => {
              const coming = confirmed.filter((g) => g.registration_ceremonies.some((rc) => rc.ceremony_id === c.id)).length;
              const here = (ceremonyCheckIns ?? []).filter((k) => k.ceremony_id === c.id);
              const inside = here.length;
              const overrides = here.filter((k) => k.override).length;
              return (
                <li key={c.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                  <span className="min-w-0">
                    <span className="block font-semibold">{c.name}</span>
                    <span className="block text-muted">{formatEventDate(c.starts_at)}</span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="font-semibold">{inside}</span> of {coming} checked in
                    {overrides > 0 && <span className="block text-xs text-gold">{overrides} let in anyway</span>}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section className="card mt-6 overflow-hidden">
        <div className="flex items-center justify-between border-b border-line p-4">
          <h2 className="font-semibold">Guests</h2>
          <span className="text-sm text-muted">{guests.length} total</span>
        </div>
        {!guests.length ? (
          <p className="p-8 text-center text-sm text-muted">No registrations yet. Share your link on WhatsApp to get started.</p>
        ) : (
          <>
          {/* Phones: one stacked row per guest, so nothing is cut off at the edge of the screen */}
          <ul className="divide-y divide-line md:hidden">
            {guests.map((g) => (
              <li key={g.id} className="px-4 py-3.5">
                <div className="flex items-start justify-between gap-3">
                  <p className="min-w-0 break-words font-medium">{g.full_name}</p>
                  <GuestStatus status={g.status} checkedInAt={g.tickets?.checked_in_at} />
                </div>
                <a className="tap mt-0.5 inline-block text-sm text-muted hover:text-brand" href={`tel:${g.phone}`}>{formatPhone(g.phone)}</a>
                {g.email && <p className="break-all text-sm text-muted">{g.email}</p>}
                <p className="mt-1.5 text-sm">
                  {g.ticket_types?.name}
                  {g.tickets && <span className="ml-2 font-mono text-xs text-muted">{g.tickets.code}</span>}
                  {canManage && g.amount_kobo > 0 && <span className="ml-2 text-muted">{formatNaira(g.amount_kobo)}</span>}
                </p>
                {chosenNames(g) && <p className="mt-0.5 text-sm font-medium text-gold">{chosenNames(g)}</p>}
                {Object.entries(g.answers ?? {}).map(([q, a]) => (
                  <p key={q} className="mt-0.5 text-sm text-muted"><span className="text-ink">{a}</span> <span className="text-xs">— {q}</span></p>
                ))}
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-160 text-left text-sm">
              <thead className="bg-canvas text-xs uppercase tracking-wide text-muted">
                <tr>
                  <th className="px-4 py-2.5">Guest</th>
                  <th className="px-4 py-2.5">Ticket</th>
                  <th className="px-4 py-2.5">Answers</th>
                  <th className="px-4 py-2.5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {guests.map((g) => (
                  <tr key={g.id} className="align-top">
                    <td className="px-4 py-3">
                      <p className="font-medium">{g.full_name}</p>
                      <a className="tap text-muted hover:text-brand" href={`tel:${g.phone}`}>{formatPhone(g.phone)}</a>
                      {g.email && <p className="text-muted">{g.email}</p>}
                    </td>
                    <td className="px-4 py-3">
                      <p>{g.ticket_types?.name}</p>
                      {g.tickets && <p className="font-mono text-xs text-muted">{g.tickets.code}</p>}
                      {canManage && g.amount_kobo > 0 && <p className="text-muted">{formatNaira(g.amount_kobo)}</p>}
                      {chosenNames(g) && <p className="font-medium text-gold">{chosenNames(g)}</p>}
                    </td>
                    <td className="px-4 py-3 text-muted">
                      {Object.entries(g.answers ?? {}).map(([q, a]) => (
                        <p key={q}><span className="text-ink">{a}</span> <span className="text-xs">— {q}</span></p>
                      ))}
                    </td>
                    <td className="px-4 py-3">
                      <GuestStatus status={g.status} checkedInAt={g.tickets?.checked_in_at} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}
      </section>

      {canManage && event.status !== "cancelled" && (
        <form action={bind("cancelled")} className="mt-8 text-right">
          <button className="tap text-sm font-medium text-danger hover:underline">Cancel this event</button>
        </form>
      )}
    </>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="card p-4">
      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">{label}</p>
      <p className="display mt-1 text-3xl">{value}</p>
      {hint && <p className="text-xs text-muted">{hint}</p>}
    </div>
  );
}

function GuestStatus({ status, checkedInAt }: { status: string; checkedInAt?: string | null }) {
  if (status === "pending") return <span className="shrink-0 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800">Payment pending</span>;
  if (checkedInAt) return <span className="shrink-0 rounded-full bg-brand px-2 py-0.5 text-xs font-semibold text-white">Checked in</span>;
  return <span className="shrink-0 rounded-full bg-brand-soft px-2 py-0.5 text-xs font-semibold text-brand-dark">Confirmed</span>;
}
