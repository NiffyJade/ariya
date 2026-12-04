import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { Logo } from "@/components/Logo";
import { Sparkles } from "@/components/Sparkles";
import { ceremonyPlace, ceremonyTime, loadCeremonies, mapsUrl as ceremonyMapsUrl } from "@/lib/ceremonies";
import { APP_NAME, EVENT_KINDS, TIMEZONE } from "@/lib/config";
import { formatEventDate, formatPhone, greetingName, isLongTitle } from "@/lib/format";
import { guestTotalKobo } from "@/lib/registration";
import { createAdminClient } from "@/lib/supabase/server";
import { RegisterForm, type FormCeremony, type FormInvite, type PublicQuestion, type PublicTicketType } from "./RegisterForm";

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
  invite_only: boolean;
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
    .select("id, slug, title, description, kind, venue_name, venue_address, city, starts_at, ends_at, capacity, fee_mode, status, invite_only, organizations(name), ticket_types(id, name, price_kobo, quantity, sort), questions(id, label, kind, options, required, sort)")
    .eq("slug", slug)
    .eq("status", "published")
    .maybeSingle();
  return data as unknown as EventRow | null;
});

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const event = await getEvent((await params).slug);
  if (!event) return { title: "Event not found" };
  const when = formatEventDate(event.starts_at);
  // Invite-only: link previews (WhatsApp fetches every link) never carry the venue, and search engines stay out
  if (event.invite_only) {
    const description = `${when}. By invitation only.`;
    return { title: event.title, description, robots: { index: false }, openGraph: { title: event.title, description, type: "website" } };
  }
  const description = `${when}${event.venue_name ? ` · ${event.venue_name}` : ""}${event.city ? `, ${event.city}` : ""}. RSVP on ${APP_NAME}.`;
  return { title: event.title, description, openGraph: { title: event.title, description, type: "website" } };
}

// A personal invitation for this event, or null when the token is unknown, for another event, or turned off
async function getInvitation(eventId: string, token: string) {
  if (!/^[0-9a-f]{24}$/.test(token)) return null;
  const admin = createAdminClient();
  const { data } = await admin.from("invitations").select("id, name, phone, seats, revoked_at, ceremony_ids").eq("event_id", eventId).eq("token", token).maybeSingle();
  if (!data || data.revoked_at) return null;
  const { data: taken } = await admin.rpc("invitation_seats_taken", { p_invitation: data.id });
  return { token, name: data.name as string, phone: data.phone as string | null, seats: data.seats as number, taken: (taken as number) ?? 0, ceremonyIds: (data.ceremony_ids as string[] | null) ?? null };
}

const part = (iso: string, opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-NG", { timeZone: TIMEZONE, ...opts }).format(new Date(iso));

export default async function PublicEventPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ payment?: string; invite?: string }>;
}) {
  const [{ slug }, { payment, invite }] = await Promise.all([params, searchParams]);
  const event = await getEvent(slug);
  if (!event) notFound();
  const invitation = event.invite_only && invite ? await getInvitation(event.id, invite) : null;
  // Uninvited visitors to an invite-only event see the title and date, nothing else
  const locked = event.invite_only && !invitation;
  // The invited guest registers first (their details pre-filled); later places are their plus-ones
  const formInvite: FormInvite | undefined = invitation
    ? { token: invitation.token, name: invitation.taken === 0 ? invitation.name : "", phone: invitation.taken === 0 && invitation.phone ? formatPhone(invitation.phone) : "" }
    : undefined;

  const admin = createAdminClient();
  // An invitation that names some ceremonies only shows (and offers) those
  const ceremonies = (await loadCeremonies(admin, event.id)).filter((c) => !invitation?.ceremonyIds || invitation.ceremonyIds.includes(c.id));
  const formCeremonies: FormCeremony[] = ceremonies.map((c) => ({ id: c.id, name: c.name, when: ceremonyTime(c) }));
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
          {ceremonies.length > 0 ? (
            <ul className="grid gap-5 text-[15px] sm:grid-cols-2">
              {ceremonies.map((c) => (
                <li key={c.id} className="card p-5">
                  <p className="eyebrow">{c.name}</p>
                  <p className="mt-2 font-semibold">{ceremonyTime(c)}</p>
                  {!locked && ceremonyPlace(c) && <p className="mt-1 font-medium">{ceremonyPlace(c)}</p>}
                  {!locked && c.venue_address && <p className="text-muted">{c.venue_address}</p>}
                  {!locked && ceremonyPlace(c) && (
                    <a className="tap mt-1 inline-block text-sm font-semibold text-brand hover:underline" href={ceremonyMapsUrl(c)} target="_blank" rel="noopener">Open in Maps</a>
                  )}
                </li>
              ))}
            </ul>
          ) : (
          <dl className="grid gap-5 text-[15px] sm:grid-cols-2">
            <div className="card p-5">
              <dt className="eyebrow">When</dt>
              <dd className="mt-2 font-semibold">{formatEventDate(event.starts_at)}</dd>
              <dd><a className="tap mt-1 inline-block text-sm font-semibold text-brand hover:underline" href={gcal.toString()} target="_blank" rel="noopener">Add to calendar</a></dd>
            </div>
            {!locked && (event.venue_name || event.city) && (
              <div className="card p-5">
                <dt className="eyebrow">Where</dt>
                <dd className="mt-2 font-semibold">{[event.venue_name, event.city].filter(Boolean).join(", ")}</dd>
                {event.venue_address && <dd className="text-muted">{event.venue_address}</dd>}
                <dd><a className="tap mt-1 inline-block text-sm font-semibold text-brand hover:underline" href={mapsUrl} target="_blank" rel="noopener">Open in Maps</a></dd>
              </div>
            )}
          </dl>
          )}
          {!locked && event.description && (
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
          {locked ? (
            <>
              <h2 className="display text-3xl">By invitation only</h2>
              <p className="mt-2 text-[15px] leading-relaxed text-muted">
                {invite
                  ? "This invitation link isn't valid any more. Please ask the host to send you a new one."
                  : "This event is for invited guests. If you were invited, open the personal link the host sent you, usually on WhatsApp."}
              </p>
            </>
          ) : ended ? (
            <>
              <h2 className="display text-2xl">This event has ended</h2>
              <p className="mt-2 text-sm text-muted">Registration is closed. If you already registered, your ticket link still works.</p>
            </>
          ) : (
            <>
              {invitation ? (
                <>
                  <h2 className="display text-3xl">
                    {invitation.taken === 0 ? `You're invited, ${greetingName(invitation.name)}` : invitation.taken < invitation.seats ? "Register your plus-one" : "You're all registered"}
                  </h2>
                  {invitation.seats > 1 && (
                    <p className="mt-1 text-sm text-muted">This invitation is for {invitation.seats} people · {invitation.taken} registered</p>
                  )}
                  {invitation.taken >= invitation.seats && (
                    <p className="mt-3 rounded-xl bg-brand-soft p-3 text-sm text-brand-dark">Lost a ticket? Enter the same phone number below to get it back.</p>
                  )}
                </>
              ) : (
                <h2 className="display text-3xl">Register</h2>
              )}
              {!event.invite_only && spotsLeft !== null && spotsLeft > 0 && spotsLeft <= 20 && (
                <p className="mt-1 inline-flex rounded-full bg-gold-soft px-3 py-1 text-xs font-bold text-gold">Only {spotsLeft} spots left</p>
              )}
              <div className="mt-5">
                <RegisterForm eventId={event.id} ticketTypes={ticketTypes} questions={questions} feeMode={event.fee_mode} invite={formInvite} ceremonies={formCeremonies} />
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
