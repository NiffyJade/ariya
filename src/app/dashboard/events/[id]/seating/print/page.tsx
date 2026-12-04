import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PrintButton } from "@/app/t/[token]/PrintButton";
import { ceremonyPlace, ceremonyTime, loadCeremonies } from "@/lib/ceremonies";
import { formatEventDate } from "@/lib/format";
import { loadSeating } from "@/lib/seating";
import { getEventAccess } from "@/lib/workspace";

export const metadata: Metadata = { title: "Seating chart" };

// For the door and the ushers: every table with its seats, then an A to Z list to find a name fast.
export default async function SeatingChartPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ceremony?: string }> }) {
  const [{ id }, { ceremony: wanted }] = await Promise.all([params, searchParams]);
  const { supabase } = await getEventAccess(id);
  const { data: event } = await supabase.from("events").select("id, title, starts_at, venue_name, city").eq("id", id).single();
  if (!event) notFound();
  const ceremonies = await loadCeremonies(supabase, event.id);
  const ceremony = ceremonies.length ? (ceremonies.find((c) => c.id === wanted) ?? ceremonies[0]) : null;
  const { tables, unseated } = await loadSeating(supabase, event.id, ceremony?.id ?? null);
  const index = tables
    .flatMap((t) => t.guests.map((g) => ({ ...g, table: t.name })))
    .sort((a, b) => a.name.localeCompare(b.name));
  const query = ceremony ? `?ceremony=${ceremony.id}` : "";

  return (
    <div className="mx-auto max-w-4xl print:max-w-none">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link href={`/dashboard/events/${event.id}/seating${query}`} className="tap text-sm text-muted hover:text-ink">← Seating</Link>
        <div className="w-40"><PrintButton /></div>
      </div>
      <header className="text-center">
        <h1 className="text-3xl">{event.title}</h1>
        <p className="mt-1 text-sm text-muted">
          {ceremony ? `${ceremony.name} · ${ceremonyTime(ceremony)}${ceremonyPlace(ceremony) ? ` · ${ceremonyPlace(ceremony)}` : ""}` : [formatEventDate(event.starts_at), event.venue_name, event.city].filter(Boolean).join(" · ")}
        </p>
      </header>

      <section className="mt-8 grid gap-4 sm:grid-cols-2 print:grid-cols-3 print:gap-3">
        {tables.map((t) => (
          <div key={t.id} className="break-inside-avoid rounded-xl border border-ink/20 p-4 print:p-3">
            <h2 className="display text-xl">{t.name}</h2>
            <ol className="mt-2 space-y-0.5 text-sm">
              {t.guests.map((g) => (
                <li key={g.id} className="flex gap-2">
                  <span className="w-6 shrink-0 tabular-nums text-muted">{g.seat}</span>
                  <span className="min-w-0 break-words">{g.name}</span>
                </li>
              ))}
              {!t.guests.length && <li className="text-muted">Empty</li>}
            </ol>
          </div>
        ))}
      </section>

      {index.length > 0 && (
        <section className="mt-10 break-before-page">
          <h2 className="display text-2xl">Find your seat</h2>
          <ul className="mt-3 text-sm sm:columns-2 sm:gap-8 print:columns-2">
            {index.map((g) => (
              <li key={g.id} className="flex break-inside-avoid justify-between gap-3 border-b border-ink/10 py-1.5">
                <span className="min-w-0 break-words">{g.name}</span>
                <span className="shrink-0 font-semibold">{g.table}, seat {g.seat}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {unseated.length > 0 && (
        <p className="mt-6 text-sm text-muted print:hidden">{unseated.length} confirmed {unseated.length === 1 ? "guest has" : "guests have"} no seat yet, so {unseated.length === 1 ? "isn't" : "aren't"} on this chart.</p>
      )}
    </div>
  );
}
