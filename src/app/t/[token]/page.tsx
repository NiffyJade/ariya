import type { Metadata } from "next";
import { notFound } from "next/navigation";
import QRCode from "qrcode";
import { Logo } from "@/components/Logo";
import { env } from "@/lib/env";
import { formatEventDate, formatNaira, whatsappShareUrl } from "@/lib/format";
import { createAdminClient } from "@/lib/supabase/server";
import { PrintButton } from "./PrintButton";

// Tickets are private links; keep them out of search engines and link previews.
export const metadata: Metadata = { title: "Your ticket", robots: { index: false, follow: false } };

type TicketRow = {
  code: string;
  token: string;
  checked_in_at: string | null;
  registrations: {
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
    .select("code, token, checked_in_at, registrations(full_name, amount_kobo, status, ticket_types(name)), events(title, slug, starts_at, venue_name, venue_address, city, status)")
    .eq("token", token)
    .maybeSingle();
  const ticket = data as unknown as TicketRow | null;
  if (!ticket?.events || !ticket.registrations) notFound();

  const ticketUrl = `${env.appUrl()}/t/${ticket.token}`;
  const qrSvg = await QRCode.toString(ticketUrl, { type: "svg", margin: 1, errorCorrectionLevel: "M", color: { dark: "#17201b", light: "#ffffff" } });
  const { events: event, registrations: reg } = ticket;
  const cancelled = event.status === "cancelled" || reg.status === "cancelled";

  return (
    <main className="mx-auto max-w-sm px-4 py-8">
      <div className="mb-6 text-center print:hidden">
        <Logo />
      </div>
      {welcome && !cancelled && (
        <p className="mb-4 rounded-lg bg-brand-soft p-3 text-center text-sm font-medium text-brand-dark print:hidden">
          You&apos;re in! Save this page or screenshot your QR code.
        </p>
      )}

      <article className="card overflow-hidden">
        <div className="bg-ink p-5 text-white">
          <p className="text-xs font-semibold uppercase tracking-widest text-white/70">{reg.ticket_types?.name ?? "Ticket"}</p>
          <h1 className="mt-1 text-xl font-bold leading-snug">{event.title}</h1>
          <p className="mt-2 text-sm text-white/80">{formatEventDate(event.starts_at)}</p>
          {(event.venue_name || event.city) && <p className="text-sm text-white/80">{[event.venue_name, event.city].filter(Boolean).join(", ")}</p>}
        </div>

        <div className="p-5 text-center">
          {cancelled ? (
            <p className="rounded-lg bg-red-50 p-6 font-semibold text-danger">This ticket is no longer valid.</p>
          ) : (
            <div className="mx-auto w-56" dangerouslySetInnerHTML={{ __html: qrSvg }} aria-label="Ticket QR code" role="img" />
          )}
          <p className="mt-3 font-mono text-lg font-bold tracking-wider">{ticket.code}</p>
          <p className="text-sm text-muted">Show this at the gate. The code works if your phone can&apos;t scan.</p>
          <dl className="mt-4 grid grid-cols-2 gap-2 border-t border-dashed border-line pt-4 text-left text-sm">
            <div>
              <dt className="text-muted">Guest</dt>
              <dd className="font-semibold">{reg.full_name}</dd>
            </div>
            <div>
              <dt className="text-muted">Paid</dt>
              <dd className="font-semibold">{reg.amount_kobo ? formatNaira(reg.amount_kobo) : "Free"}</dd>
            </div>
          </dl>
          {ticket.checked_in_at && <p className="mt-3 rounded-md bg-brand-soft p-2 text-sm text-brand-dark">Checked in {formatEventDate(ticket.checked_in_at)}</p>}
        </div>
      </article>

      <div className="mt-4 grid grid-cols-2 gap-2 print:hidden">
        <a className="btn-ghost" target="_blank" rel="noopener" href={whatsappShareUrl(`My ticket for ${event.title}: ${ticketUrl}`)}>
          Send to my WhatsApp
        </a>
        <PrintButton />
      </div>
    </main>
  );
}
