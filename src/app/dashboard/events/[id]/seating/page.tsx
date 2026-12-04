import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { loadCeremonies } from "@/lib/ceremonies";
import { loadSeating } from "@/lib/seating";
import { getEventAccess } from "@/lib/workspace";
import { AddTablesForm, MoveOldTables, TableCard, Unseated } from "./Seating";

export const metadata: Metadata = { title: "Seating" };

export default async function SeatingPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ceremony?: string }> }) {
  const [{ id }, { ceremony: wanted }] = await Promise.all([params, searchParams]);
  const { supabase, canManage } = await getEventAccess(id);
  const { data: event } = await supabase.from("events").select("id, title").eq("id", id).single();
  if (!event) notFound();

  const ceremonies = await loadCeremonies(supabase, event.id);
  const { data: tableScopes } = await supabase.from("seating_tables").select("ceremony_id").eq("event_id", event.id);
  // Multi-part events plan one ceremony at a time: the one asked for, else one that already has
  // tables, else the reception, else the first
  const ceremony = ceremonies.length
    ? (ceremonies.find((c) => c.id === wanted) ??
      ceremonies.find((c) => tableScopes?.some((t) => t.ceremony_id === c.id)) ??
      ceremonies.find((c) => /reception/i.test(c.name)) ??
      ceremonies[0])
    : null;
  const oldTables = ceremony ? (tableScopes ?? []).filter((t) => t.ceremony_id === null).length : 0;
  const { tables, unseated, attending } = await loadSeating(supabase, event.id, ceremony?.id ?? null);
  const capacity = tables.reduce((n, t) => n + t.seats, 0);
  const seated = tables.reduce((n, t) => n + t.guests.length, 0);
  const query = ceremony ? `?ceremony=${ceremony.id}` : "";

  return (
    <div className="mx-auto max-w-5xl">
      <Link href={`/dashboard/events/${event.id}`} className="tap text-sm text-muted hover:text-ink">← {event.title}</Link>
      <div className="mt-2 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl">Seating</h1>
          <p className="mt-1 text-[15px] text-muted">Guests see their table and seat on their ticket, and ushers see it when they scan.</p>
        </div>
        {tables.length > 0 && <Link href={`/dashboard/events/${event.id}/seating/print${query}`} className="btn-ghost !py-2.5 !text-sm">Print seating chart</Link>}
      </div>

      {ceremonies.length > 1 && (
        <nav className="mt-5 flex flex-wrap gap-2" aria-label="Ceremony">
          {ceremonies.map((c) => (
            <Link
              key={c.id}
              href={`/dashboard/events/${event.id}/seating?ceremony=${c.id}`}
              aria-current={c.id === ceremony?.id ? "page" : undefined}
              className={`rounded-full px-4 py-2.5 text-sm font-semibold transition ${c.id === ceremony?.id ? "bg-ink text-paper" : "border border-line bg-paper text-ink/70 hover:text-ink"}`}
            >
              {c.name}
            </Link>
          ))}
        </nav>
      )}

      {canManage && ceremony && oldTables > 0 && <MoveOldTables eventId={event.id} ceremonyId={ceremony.id} ceremonyName={ceremony.name} count={oldTables} />}

      <dl className="mt-6 grid grid-cols-3 gap-3">
        {[
          ["Seats", `${capacity}`],
          ["Seated", `${seated} of ${attending}`],
          ["No seat yet", `${unseated.length}`],
        ].map(([label, value]) => (
          <div key={label} className="card px-3.5 py-4">
            <dt className="text-[13px] font-medium text-muted">{label}</dt>
            <dd className="display mt-1 text-2xl sm:text-3xl">{value}</dd>
          </div>
        ))}
      </dl>

      <div className="mt-6 grid items-start gap-6 lg:grid-cols-[22rem_1fr]">
        {canManage && (
          <div className="space-y-6">
            <section className="card p-5">
              <h2 className="mb-3 font-semibold">Add tables</h2>
              <AddTablesForm key={ceremony?.id ?? "event"} eventId={event.id} ceremonyId={ceremony?.id ?? null} />
            </section>
            <section className="card overflow-hidden">
              <h2 className="border-b border-line p-4 font-semibold">Without a seat ({unseated.length})</h2>
              <Unseated key={ceremony?.id ?? "event"} eventId={event.id} ceremonyId={ceremony?.id ?? null} guests={unseated} tables={tables} />
            </section>
          </div>
        )}
        <div className={canManage ? "" : "lg:col-span-2"}>
          {!tables.length ? (
            <p className="card p-8 text-center text-sm text-muted">{canManage ? "No tables yet. Add some, then seat your guests." : "No seating plan yet."}</p>
          ) : (
            <div className="grid items-start gap-4 sm:grid-cols-2">
              {tables.map((t) => <TableCard key={t.id} eventId={event.id} table={t} canManage={canManage} />)}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
