import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { ConfirmButton } from "@/components/ConfirmButton";
import { WeddingTabs } from "@/components/WeddingTabs";
import { formatEventDate, formatNaira, formatPhone } from "@/lib/format";
import { getEventAccess } from "@/lib/workspace";
import { addOption, deleteOption, setCollected, setOptionActive } from "../actions";

export const metadata: Metadata = { title: "Aso-ebi" };

type Option = { id: string; name: string; description: string; price_kobo: number; quantity: number | null; active: boolean };
type Order = {
  id: string;
  option_id: string | null;
  option_name: string;
  full_name: string;
  phone: string;
  email: string;
  quantity: number;
  note: string;
  amount_kobo: number;
  fee_kobo: number;
  status: "pending" | "paid" | "cancelled";
  collected: boolean;
  paid_at: string | null;
};

export default async function AsoEbiAdminPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string }> }) {
  const [{ id }, { error }] = await Promise.all([params, searchParams]);
  const { supabase, canManage } = await getEventAccess(id);
  if (!canManage) redirect(`/dashboard/events/${id}`);

  const [{ data: event }, { data: page }, { data: optionRows }, { data: orderRows }] = await Promise.all([
    supabase.from("events").select("id, title").eq("id", id).single(),
    supabase.from("wedding_pages").select("aso_ebi_enabled, published").eq("event_id", id).maybeSingle(),
    supabase.from("aso_ebi_options").select("id, name, description, price_kobo, quantity, active").eq("event_id", id).order("created_at"),
    supabase.from("aso_ebi_orders").select("id, option_id, option_name, full_name, phone, email, quantity, note, amount_kobo, fee_kobo, status, collected, paid_at").eq("event_id", id).order("created_at", { ascending: false }).limit(1000),
  ]);
  if (!event) notFound();
  const options = (optionRows ?? []) as Option[];
  const orders = (orderRows ?? []) as Order[];
  const paid = orders.filter((o) => o.status === "paid");
  const sold = (optionId: string) => paid.filter((o) => o.option_id === optionId).reduce((s, o) => s + o.quantity, 0);
  const received = paid.reduce((s, o) => s + o.amount_kobo - o.fee_kobo, 0);
  const pieces = paid.reduce((s, o) => s + o.quantity, 0);
  const collectedPieces = paid.filter((o) => o.collected).reduce((s, o) => s + o.quantity, 0);

  return (
    <div className="mx-auto max-w-3xl">
      <WeddingTabs eventId={event.id} eventTitle={event.title} active="aso-ebi" />
      <div className="mb-4 flex items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl">Aso-ebi</h1>
          <p className="text-sm text-muted">Sell outfit material to guests and track who has paid and collected.</p>
        </div>
        {paid.length > 0 && <a href={`/dashboard/events/${event.id}/wedding/aso-ebi.csv`} className="btn-ghost">Export CSV</a>}
      </div>

      {error && <p className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-danger" role="alert">{error}</p>}
      {!page?.aso_ebi_enabled && (
        <p className="mb-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">Aso-ebi orders are switched off. Turn them on (and show the page) on the Page tab when you&apos;re ready.</p>
      )}

      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4" data-testid="aso-stats">
        <Stat label="Paid orders" value={String(paid.length)} />
        <Stat label="Pieces sold" value={String(pieces)} />
        <Stat label="Collected" value={`${collectedPieces} of ${pieces}`} />
        <Stat label="You receive" value={formatNaira(received)} strong />
      </section>

      <section className="card mt-6 p-5">
        <h2 className="font-semibold">Options</h2>
        {options.length ? (
          <ul className="mb-4 mt-2 divide-y divide-line">
            {options.map((o) => (
              <li key={o.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className={o.active ? "" : "opacity-60"}>
                  <p className="font-medium">{o.name} <span className="font-normal text-muted">· {formatNaira(o.price_kobo)}</span></p>
                  {o.description && <p className="text-sm text-muted">{o.description}</p>}
                  <p className="text-xs text-muted">{sold(o.id)} sold{o.quantity !== null ? ` of ${o.quantity}` : ""}{o.active ? "" : " · hidden from guests"}</p>
                </div>
                <div className="flex gap-3 text-sm">
                  <form action={setOptionActive.bind(null, event.id, o.id, !o.active)}><button className="tap font-medium text-brand">{o.active ? "Hide" : "Show"}</button></form>
                  <form action={deleteOption.bind(null, event.id, o.id)}>
                    <ConfirmButton message={`Delete "${o.name}"? Past orders stay in your list.`} className="tap text-danger">Delete</ConfirmButton>
                  </form>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mb-4 mt-2 text-sm text-muted">No options yet. Add the fabric and set a price.</p>
        )}
        <form action={addOption.bind(null, event.id)} className="grid gap-2 border-t border-line pt-4 sm:grid-cols-2">
          <input className="field sm:col-span-2" name="name" placeholder="Ladies lace + gele" maxLength={80} required aria-label="Name" />
          <input className="field sm:col-span-2" name="description" placeholder="Short description (optional)" maxLength={500} aria-label="Description" />
          <input className="field" name="price" inputMode="decimal" placeholder="Price in naira, e.g. 15000" required aria-label="Price" />
          <input className="field" name="quantity" inputMode="numeric" placeholder="Stock (blank = unlimited)" aria-label="Stock" />
          <button className="btn-primary sm:col-span-2">Add option</button>
        </form>
      </section>

      <section className="mt-6">
        <h2 className="mb-2 font-semibold">Orders</h2>
        {paid.length ? (
          <ul className="space-y-3" data-testid="aso-orders">
            {paid.map((o) => (
              <li key={o.id} className="card flex flex-wrap items-start justify-between gap-3 p-4">
                <div className="text-sm">
                  <p className="font-semibold">{o.full_name} <span className="font-normal text-muted">· {o.option_name} × {o.quantity}</span></p>
                  <p><a className="tap text-brand" href={`tel:${o.phone}`}>{formatPhone(o.phone)}</a> · <a className="tap text-muted" href={`mailto:${o.email}`}>{o.email}</a></p>
                  {o.note && <p className="mt-1 rounded bg-canvas px-2 py-1">{o.note}</p>}
                  <p className="mt-1 text-xs text-muted">Paid {formatNaira(o.amount_kobo)}{o.paid_at ? ` on ${formatEventDate(o.paid_at)}` : ""}</p>
                </div>
                <form action={setCollected.bind(null, event.id, o.id, !o.collected)}>
                  <button className={o.collected ? "btn-ghost" : "btn-primary"}>{o.collected ? "Collected ✓ (undo)" : "Mark collected"}</button>
                </form>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">No paid orders yet.</p>
        )}
        {orders.some((o) => o.status === "pending") && (
          <p className="mt-3 text-xs text-muted">{orders.filter((o) => o.status === "pending").length} checkout(s) started but not paid. They count toward stock for 30 minutes.</p>
        )}
      </section>
    </div>
  );
}

function Stat({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="card p-3">
      <p className="text-xs text-muted">{label}</p>
      <p className={`mt-1 text-lg ${strong ? "font-extrabold text-brand" : "font-bold"}`}>{value}</p>
    </div>
  );
}
