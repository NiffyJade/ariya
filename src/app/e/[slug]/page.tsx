import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { Logo } from "@/components/Logo";
import { Sparkles } from "@/components/Sparkles";
import { APP_NAME, EVENT_KINDS, TIMEZONE } from "@/lib/config";
import { formatEventDate, isLongTitle } from "@/lib/format";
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

const part = (iso: string, opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-NG", { timeZone: TIMEZONE, ...opts }).format(new Date(iso));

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
  const kind = EVENT_KINDS.find((k) => k.value === event.kind)?.label;

  return (
    <div className="min-h-dvh pb-20">
      <section className="surface-night relative overflow-hidden pb-32 pt-5 sm:pb-40">
        <Sparkles />
        <div aria-hidden="true" className="absolute -right-32 -top-32 size-[420px] rounded-full border border-champagne/15" />
        <div aria-hidden="true" className="absolute -right-12 -top-12 size-[260px] rounded-full border border-champagne/15" />
        <div className="relative mx-auto max-w-5xl px-5 sm:px-8">
          <Logo tone="light" />
          <div className="mt-14 flex flex-wrap items-end gap-x-10 gap-y-6 sm:mt-20">
            <div className="reveal grid size-20 shrink-0 place-items-center rounded-2xl border border-champagne/30 bg-paper/5 text-center leading-none backdrop-blur sm:size-24">
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.2em] text-champagne">{part(event.starts_at, { month: "short" })}</p>
                <p className="display mt-1.5 text-4xl sm:text-5xl">{part(event.starts_at, { day: "numeric" })}</p>
              </div>
            </div>
            <div className="min-w-0 flex-1 basis-80">
              <p className="reveal eyebrow !text-champagne" style={{ "--d": 1 } as React.CSSProperties}>
                {[kind, event.organizations?.name].filter(Boolean).join(" · ")}
              </p>
              <h1 className={`reveal mt-3 text-balance text-paper ${isLongTitle(event.title) ? "text-[1.9rem] leading-[1.12] sm:text-5xl" : "text-4xl sm:text-6xl"}`} style={{ "--d": 2 } as React.CSSProperties}>{event.title}</h1>
            </div>
          </div>
        </div>
      </section>

      <main className="relative mx-auto -mt-24 grid max-w-5xl gap-8 px-5 sm:-mt-28 sm:px-8 md:grid-cols-[1fr_22.5rem]">
        <section className="reveal order-2 pt-2 md:order-1 md:pt-32" style={{ "--d": 3 } as React.CSSProperties}>
          <dl className="grid gap-5 text-[15px] sm:grid-cols-2">
            <div className="card p-5">
              <dt className="eyebrow">When</dt>
              <dd className="mt-2 font-semibold">{formatEventDate(event.starts_at)}</dd>
              <dd><a className="tap mt-1 inline-block text-sm font-semibold text-brand hover:underline" href={gcal.toString()} target="_blank" rel="noopener">Add to calendar</a></dd>
            </div>
            {(event.venue_name || event.city) && (
              <div className="card p-5">
                <dt className="eyebrow">Where</dt>
                <dd className="mt-2 font-semibold">{[event.venue_name, event.city].filter(Boolean).join(", ")}</dd>
                {event.venue_address && <dd className="text-muted">{event.venue_address}</dd>}
                <dd><a className="tap mt-1 inline-block text-sm font-semibold text-brand hover:underline" href={mapsUrl} target="_blank" rel="noopener">Open in Maps</a></dd>
              </div>
            )}
          </dl>
          {event.description && (
            <div className="mt-10">
              <p className="eyebrow">About</p>
              <div className="mt-3 whitespace-pre-line text-[17px] leading-relaxed text-ink/85">{event.description}</div>
            </div>
          )}
        </section>

        <aside className="reveal card order-1 h-fit p-6 shadow-lift md:sticky md:top-6 md:order-2" style={{ "--d": 2 } as React.CSSProperties}>
          {payment === "cancelled" && <Notice tone="warn">Payment cancelled. You can try again below.</Notice>}
          {payment === "failed" && <Notice tone="warn">Your payment didn&apos;t go through. Please try again.</Notice>}
          {payment === "pending" && (
            <Notice tone="info">We&apos;re confirming your payment. Your ticket will be sent to you shortly — please don&apos;t pay again.</Notice>
          )}
          {ended ? (
            <>
              <h2 className="display text-2xl">This event has ended</h2>
              <p className="mt-2 text-sm text-muted">Registration is closed. If you already registered, your ticket link still works.</p>
            </>
          ) : (
            <>
              <h2 className="display text-3xl">Register</h2>
              {spotsLeft !== null && spotsLeft > 0 && spotsLeft <= 20 && (
                <p className="mt-1 inline-flex rounded-full bg-gold-soft px-3 py-1 text-xs font-bold text-gold">Only {spotsLeft} spots left</p>
              )}
              <div className="mt-5">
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
  return <p className={`mb-4 rounded-xl p-3 text-sm ${tone === "warn" ? "bg-amber-50 text-amber-900" : "bg-brand-soft text-brand-dark"}`}>{children}</p>;
}
