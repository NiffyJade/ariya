import type { Metadata } from "next";
import { notFound } from "next/navigation";
import QRCode from "qrcode";
import { Logo } from "@/components/Logo";
import { ceremonyPlace, ceremonyTime, type Ceremony } from "@/lib/ceremonies";
import { env } from "@/lib/env";
import { formatEventDate, formatNaira, whatsappShareUrl, isLongTitle } from "@/lib/format";
import { createAdminClient } from "@/lib/supabase/server";
import { PrintButton } from "./PrintButton";

// Tickets are private links; keep them out of search engines and link previews.
export const metadata: Metadata = { title: "Your ticket", robots: { index: false, follow: false } };

type TicketRow = {
  code: string;
  token: string;
  checked_in_at: string | null;
  registrations: {
    id: string;
    full_name: string;
    amount_kobo: number;
    status: string;
    ticket_types: { name: string } | null;
  } | null;
  events: { title: string; slug: string; starts_at: string; venue_name: string; venue_address: string; city: string; status: string } | null;
};

export default async function TicketPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ welcome?: string }>;
}) {
  const [{ token }, { welcome }] = await Promise.all([params, searchParams]);
  if (!/^[a-f0-9]{36}$/.test(token)) notFound();

  const admin = createAdminClient();
  const { data } = await admin
    .from("tickets")
    .select("code, token, checked_in_at, registrations(id, full_name, amount_kobo, status, ticket_types(name)), events(title, slug, starts_at, venue_name, venue_address, city, status)")
    .eq("token", token)
    .maybeSingle();
  const ticket = data as unknown as TicketRow | null;
  if (!ticket?.events || !ticket.registrations) notFound();

  const ticketUrl = `${env.appUrl()}/t/${ticket.token}`;
  const qrSvg = await QRCode.toString(ticketUrl, { type: "svg", margin: 1, errorCorrectionLevel: "M", color: { dark: "#0f1a14", light: "#ffffff" } });
  const { events: event, registrations: reg } = ticket;
  const cancelled = event.status === "cancelled" || reg.status === "cancelled";
  // Multi-part events: the ceremonies this guest chose, in order
  const { data: chosen } = await admin
    .from("registration_ceremonies")
    .select("event_ceremonies(id, name, starts_at, ends_at, venue_name, venue_address, city)")
    .eq("registration_id", reg.id);
  const ceremonies = ((chosen ?? []) as unknown as { event_ceremonies: Ceremony | null }[])
    .map((c) => c.event_ceremonies)
    .filter((c): c is Ceremony => !!c)
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  // Table and seat, per ceremony; a plan for the whole event applies wherever a ceremony has none
  const { data: seatRows } = await admin.from("seat_assignments").select("ceremony_id, seat_no, seating_tables(name)").eq("registration_id", reg.id);
  const seats = (seatRows ?? []) as unknown as { ceremony_id: string | null; seat_no: number; seating_tables: { name: string } | null }[];
  const seatFor = (ceremonyId: string | null) => {
    const s = seats.find((x) => x.ceremony_id === ceremonyId) ?? seats.find((x) => x.ceremony_id === null);
    return s?.seating_tables ? { table: s.seating_tables.name, seat: s.seat_no } : null;
  };
  const eventSeat = ceremonies.length ? null : seatFor(null);

  return (
    <main className="mx-auto max-w-sm px-4 py-8">
      <div className="mb-6 text-center print:hidden">
        <Logo />
      </div>
      {welcome && !cancelled && (
        <p className="reveal mb-4 rounded-xl bg-brand-soft p-3 text-center text-sm font-semibold text-brand-dark print:hidden">
          You&apos;re in! Save this page or screenshot your QR code.
        </p>
      )}

      <article className="reveal overflow-hidden rounded-3xl shadow-lift">
        <div className="surface-night relative p-6">
          <div aria-hidden="true" className="absolute -right-10 -top-10 size-40 rounded-full border border-champagne/20" />
          <p className="eyebrow !text-champagne">{reg.ticket_types?.name ?? "Ticket"}</p>
          <h1 className={`relative mt-2 text-balance leading-tight text-paper ${isLongTitle(event.title) ? "text-2xl" : "text-3xl"}`}>{event.title}</h1>
          {ceremonies.length > 0 ? (
            <ul className="relative mt-4 space-y-3">
              {ceremonies.map((c) => (
                <li key={c.id}>
                  <p className="text-sm font-semibold text-champagne">{c.name}</p>
                  <p className="text-sm text-paper/80">{ceremonyTime(c)}</p>
                  {ceremonyPlace(c) && <p className="text-sm text-paper/60">{ceremonyPlace(c)}</p>}
                  {seatFor(c.id) && <p className="mt-1 text-sm font-semibold text-paper">{seatFor(c.id)!.table} · Seat {seatFor(c.id)!.seat}</p>}
                </li>
              ))}
            </ul>
          ) : (
            <>
              <p className="mt-3 text-sm text-paper/80">{formatEventDate(event.starts_at)}</p>
              {(event.venue_name || event.city) && <p className="text-sm text-paper/60">{[event.venue_name, event.city].filter(Boolean).join(", ")}</p>}
            </>
          )}
        </div>

        <div className="relative bg-paper">
          <span aria-hidden="true" className="absolute -left-3 -top-3 size-6 rounded-full bg-canvas" />
          <span aria-hidden="true" className="absolute -right-3 -top-3 size-6 rounded-full bg-canvas" />
          <div className="absolute inset-x-6 top-0 border-t border-dashed border-ink/20" />
          <div className="px-6 pb-6 pt-7 text-center">
            {cancelled ? (
              <p className="rounded-xl bg-red-50 p-6 font-semibold text-danger">This ticket is no longer valid.</p>
            ) : (
              <div className="mx-auto w-56 rounded-2xl border border-line bg-white p-2" dangerouslySetInnerHTML={{ __html: qrSvg }} aria-label="Ticket QR code" role="img" />
            )}
            <p className="mt-4 font-mono text-xl font-bold tracking-[0.18em]">{ticket.code}</p>
            <p className="text-sm text-muted">Show this at the gate. The code works if your phone can&apos;t scan.</p>
            {eventSeat && !cancelled && (
              <p className="mt-5 rounded-2xl bg-brand-soft px-4 py-3 text-lg font-bold text-brand-dark" data-testid="seat">
                {eventSeat.table} · Seat {eventSeat.seat}
              </p>
            )}
            <dl className="mt-5 grid grid-cols-2 gap-3 border-t border-dashed border-ink/15 pt-5 text-left text-sm">
              <div>
                <dt className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">Guest</dt>
                <dd className="mt-0.5 font-semibold">{reg.full_name}</dd>
              </div>
              <div>
                <dt className="text-xs font-semibold uppercase tracking-[0.16em] text-muted">Paid</dt>
                <dd className="mt-0.5 font-semibold">{reg.amount_kobo ? formatNaira(reg.amount_kobo) : "Free"}</dd>
              </div>
            </dl>
            {ticket.checked_in_at && <p className="mt-4 rounded-xl bg-brand-soft p-2.5 text-sm font-semibold text-brand-dark">Checked in {formatEventDate(ticket.checked_in_at)}</p>}
          </div>
        </div>
      </article>

      <div className="mt-5 grid grid-cols-2 gap-2 print:hidden">
        <a className="btn-ghost !px-3 !text-sm" target="_blank" rel="noopener" href={whatsappShareUrl(`My ticket for ${event.title}: ${ticketUrl}`)}>
          Send to WhatsApp
        </a>
        <PrintButton />
      </div>
    </main>
  );
}
