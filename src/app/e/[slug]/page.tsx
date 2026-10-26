import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { Logo } from "@/components/Logo";
import { APP_NAME } from "@/lib/config";
import { formatEventDate } from "@/lib/format";
import { guestTotalKobo } from "@/lib/registration";
import { createAdminClient } from "@/lib/supabase/server";
import { RegisterForm, type PublicQuestion, type PublicTicketType } from "./RegisterForm";

type EventRow = {
  id: string;
  slug: string;
  title: string;
  description: string;
  kind: string;
  venue_name: string;
  venue_address: string;
  city: string;
  starts_at: string;
  ends_at: string | null;
  capacity: number | null;
  fee_mode: "absorb" | "pass";
  status: string;
  organizations: { name: string } | null;
  ticket_types: { id: string; name: string; price_kobo: number; quantity: number | null; sort: number }[];
  questions: (PublicQuestion & { sort: number })[];
};

// Only published events are ever shown; reads use the service client so we can also
// count remaining seats, which anon users can't query directly.
const getEvent = cache(async (slug: string) => {
  const admin = createAdminClient();
  const { data } = await admin
    .from("events")
    .select("id, slug, title, description, kind, venue_name, venue_address, city, starts_at, ends_at, capacity, fee_mode, status, organizations(name), ticket_types(id, name, price_kobo, quantity, sort), questions(id, label, kind, options, required, sort)")
    .eq("slug", slug)
    .eq("status", "published")
    .maybeSingle();
  return data as unknown as EventRow | null;
});

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const event = await getEvent((await params).slug);
  if (!event) return { title: "Event not found" };
  const when = formatEventDate(event.starts_at);
  const description = `${when}${event.venue_name ? ` · ${event.venue_name}` : ""}${event.city ? `, ${event.city}` : ""}. RSVP on ${APP_NAME}.`;
  return { title: event.title, description, openGraph: { title: event.title, description, type: "website" } };
}

export default async function PublicEventPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ payment?: string }>;
}) {
  const [{ slug }, { payment }] = await Promise.all([params, searchParams]);
  const event = await getEvent(slug);
  if (!event) notFound();

  const admin = createAdminClient();
  const sortedTypes = [...event.ticket_types].sort((a, b) => a.sort - b.sort);
  const [eventTaken, ...typeTaken] = await Promise.all([
    admin.rpc("seats_taken", { p_event: event.id }).then((r) => (r.data as number) ?? 0),
    ...sortedTypes.map((t) => admin.rpc("seats_taken", { p_event: event.id, p_ticket_type: t.id }).then((r) => (r.data as number) ?? 0)),
  ]);
  const ended = hasEnded(event.starts_at, event.ends_at);
  const eventFull = event.capacity !== null && eventTaken >= event.capacity;
  const spotsLeft = event.capacity !== null ? Math.max(event.capacity - eventTaken, 0) : null;

  const ticketTypes: PublicTicketType[] = sortedTypes.map((t, i) => {
    const { fee, total } = guestTotalKobo(t.price_kobo, event.fee_mode);
    return {
      id: t.id,
      name: t.name,
      priceKobo: t.price_kobo,
      feeKobo: fee,
      totalKobo: total,
      soldOut: eventFull || (t.quantity !== null && typeTaken[i] >= t.quantity),
    };
  });
  const questions = [...event.questions].sort((a, b) => a.sort - b.sort);

  const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([event.venue_name, event.venue_address, event.city].filter(Boolean).join(", "))}`;
  const gcal = new URL("https://calendar.google.com/calendar/render");
  gcal.searchParams.set("action", "TEMPLATE");
  gcal.searchParams.set("text", event.title);
  const toGcal = (iso: string) => iso.replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const end = event.ends_at ?? new Date(new Date(event.starts_at).getTime() + 4 * 3600_000).toISOString();
  gcal.searchParams.set("dates", `${toGcal(new Date(event.starts_at).toISOString())}/${toGcal(new Date(end).toISOString())}`);
  gcal.searchParams.set("location", [event.venue_name, event.venue_address, event.city].filter(Boolean).join(", "));

  return (
    <div className="min-h-dvh">
      <header className="mx-auto flex max-w-3xl items-center px-4 py-4">
        <Logo />
      </header>
      <main className="mx-auto grid max-w-3xl gap-6 px-4 pb-16 md:grid-cols-[1fr_22rem]">
        <section>
          {event.organizations?.name && <p className="text-sm font-medium text-brand">{event.organizations.name}</p>}
          <h1 className="mt-1 text-3xl font-extrabold tracking-tight">{event.title}</h1>
          <dl className="mt-4 space-y-2 text-[15px]">
            <div>
              <dt className="sr-only">When</dt>
              <dd className="font-medium">{formatEventDate(event.starts_at)}</dd>
              <dd><a className="text-sm font-medium text-brand" href={gcal.toString()} target="_blank" rel="noopener">Add to calendar</a></dd>
            </div>
            {(event.venue_name || event.city) && (
              <div>
                <dt className="sr-only">Where</dt>
                <dd className="font-medium">{[event.venue_name, event.city].filter(Boolean).join(", ")}</dd>
                {event.venue_address && <dd className="text-muted">{event.venue_address}</dd>}
                <dd><a className="text-sm font-medium text-brand" href={mapsUrl} target="_blank" rel="noopener">Open in Maps</a></dd>
              </div>
            )}
          </dl>
          {event.description && <div className="mt-6 whitespace-pre-line leading-relaxed text-ink/90">{event.description}</div>}
        </section>

        <aside className="card h-fit p-5 md:sticky md:top-6">
          {payment === "cancelled" && <Notice tone="warn">Payment cancelled. You can try again below.</Notice>}
          {payment === "failed" && <Notice tone="warn">Your payment didn&apos;t go through. Please try again.</Notice>}
          {payment === "pending" && (
            <Notice tone="info">We&apos;re confirming your payment. Your ticket will be sent to you shortly — please don&apos;t pay again.</Notice>
          )}
          {ended ? (
            <>
              <h2 className="text-lg font-bold">This event has ended</h2>
              <p className="mt-2 text-sm text-muted">Registration is closed. If you already registered, your ticket link still works.</p>
            </>
          ) : (
            <>
              <h2 className="text-lg font-bold">Register</h2>
              {spotsLeft !== null && spotsLeft > 0 && spotsLeft <= 20 && (
                <p className="text-sm font-semibold text-gold">Only {spotsLeft} spots left</p>
              )}
              <div className="mt-4">
                <RegisterForm eventId={event.id} ticketTypes={ticketTypes} questions={questions} feeMode={event.fee_mode} />
              </div>
            </>
          )}
        </aside>
      </main>
    </div>
  );
}

// Mirrors create_registration: closed once the event ends, or 12h after it starts if no end is set
function hasEnded(startsAt: string, endsAt: string | null) {
  const end = endsAt ? new Date(endsAt).getTime() : new Date(startsAt).getTime() + 12 * 3600_000;
  return Date.now() >= end;
}

function Notice({ tone, children }: { tone: "warn" | "info"; children: React.ReactNode }) {
  return <p className={`mb-4 rounded-lg p-3 text-sm ${tone === "warn" ? "bg-amber-50 text-amber-900" : "bg-brand-soft text-brand-dark"}`}>{children}</p>;
}
