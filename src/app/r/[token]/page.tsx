import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Logo } from "@/components/Logo";
import { formatEventDate, formatNaira } from "@/lib/format";
import { createAdminClient } from "@/lib/supabase/server";
import { PrintButton } from "../../t/[token]/PrintButton";

// A receipt is a private link: keep it out of search engines and link previews.
export const metadata: Metadata = { title: "Your receipt", robots: { index: false, follow: false } };

type Receipt = {
  kind: "aso_ebi" | "gift";
  name: string;
  status: string;
  amountKobo: number;
  paidAt: string | null;
  title: string;
  detail: string;
  collected?: boolean;
  event: { slug: string; title: string; starts_at: string };
  couple: string;
};

async function loadReceipt(token: string): Promise<Receipt | null> {
  const admin = createAdminClient();
  const event = "events(slug, title, starts_at, wedding_pages(couple_names))";
  const [order, gift] = await Promise.all([
    admin.from("aso_ebi_orders").select(`option_name, quantity, note, full_name, status, amount_kobo, paid_at, collected, ${event}`).eq("receipt_token", token).maybeSingle(),
    admin.from("gifts").select(`giver_name, message, status, amount_kobo, paid_at, ${event}`).eq("receipt_token", token).maybeSingle(),
  ]);
  type Ev = { slug: string; title: string; starts_at: string; wedding_pages: { couple_names: string } | null };
  if (order.data) {
    const o = order.data as unknown as { option_name: string; quantity: number; note: string; full_name: string; status: string; amount_kobo: number; paid_at: string | null; collected: boolean; events: Ev };
    return {
      kind: "aso_ebi",
      name: o.full_name,
      status: o.status,
      amountKobo: o.amount_kobo,
      paidAt: o.paid_at,
      title: `${o.option_name} × ${o.quantity}`,
      detail: o.note,
      collected: o.collected,
      event: o.events,
      couple: o.events.wedding_pages?.couple_names || o.events.title,
    };
  }
  if (gift.data) {
    const g = gift.data as unknown as { giver_name: string; message: string; status: string; amount_kobo: number; paid_at: string | null; events: Ev };
    return {
      kind: "gift",
      name: g.giver_name,
      status: g.status,
      amountKobo: g.amount_kobo,
      paidAt: g.paid_at,
      title: "Cash gift",
      detail: g.message,
      event: g.events,
      couple: g.events.wedding_pages?.couple_names || g.events.title,
    };
  }
  return null;
}

export default async function ReceiptPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ welcome?: string }> }) {
  const [{ token }, { welcome }] = await Promise.all([params, searchParams]);
  if (!/^[a-f0-9]{36}$/.test(token)) notFound();
  const r = await loadReceipt(token);
  if (!r) notFound();
  const paid = r.status === "paid";

  return (
    <main className="mx-auto max-w-sm px-4 py-8">
      <div className="mb-6 text-center print:hidden"><Logo /></div>
      {welcome && paid && (
        <p className="mb-4 rounded-xl bg-brand-soft p-3 text-center text-sm font-medium text-brand-dark print:hidden">
          {r.kind === "gift" ? `Thank you, ${r.name.split(" ")[0]}! Your gift is on its way to ${r.couple}.` : "Thank you! Your order is confirmed."}
        </p>
      )}
      <article className="reveal overflow-hidden rounded-3xl border border-line bg-paper shadow-lift">
        <div className="surface-night p-6">
          <p className="eyebrow !text-champagne">{r.kind === "gift" ? "Gift receipt" : "Aso-ebi receipt"}</p>
          <h1 className="mt-2 text-3xl leading-tight text-paper">{r.couple}</h1>
          <p className="mt-3 text-sm text-paper/75">{formatEventDate(r.event.starts_at)}</p>
        </div>
        <div className="p-5">
          {!paid && (
            <p className="mb-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-900" role="status">
              {r.status === "pending" ? "We haven't received this payment yet. If you've just paid, refresh in a minute." : "This order was cancelled."}
            </p>
          )}
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <div><dt className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted">From</dt><dd className="font-semibold">{r.name}</dd></div>
            <div><dt className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted">{paid ? "Paid" : "Amount"}</dt><dd className="font-semibold">{formatNaira(r.amountKobo)}</dd></div>
            <div className="col-span-2"><dt className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted">For</dt><dd className="font-semibold">{r.title}</dd></div>
            {r.detail && <div className="col-span-2"><dt className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted">{r.kind === "gift" ? "Your message" : "Notes"}</dt><dd className="whitespace-pre-line">{r.detail}</dd></div>}
            {r.paidAt && <div className="col-span-2"><dt className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted">Paid on</dt><dd>{formatEventDate(r.paidAt)}</dd></div>}
          </dl>
          {r.kind === "aso_ebi" && paid && (
            <p className="mt-4 rounded-md bg-canvas p-3 text-sm">
              {r.collected ? "You've collected this order." : `${r.couple} will contact you about collecting your aso-ebi.`}
            </p>
          )}
        </div>
      </article>
      <div className="mt-4 grid grid-cols-2 gap-2 print:hidden">
        <Link href={`/w/${r.event.slug}`} className="btn-ghost !px-3 !text-sm">Back to the wedding</Link>
        <PrintButton />
      </div>
    </main>
  );
}
