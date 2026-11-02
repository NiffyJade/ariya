import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { WeddingTabs } from "@/components/WeddingTabs";
import { formatEventDate, formatNaira, formatPhone } from "@/lib/format";
import { getEventAccess } from "@/lib/workspace";

export const metadata: Metadata = { title: "Cash gifts" };

type Gift = {
  id: string;
  giver_name: string;
  phone: string | null;
  email: string;
  amount_kobo: number;
  fee_kobo: number;
  message: string;
  show_message: boolean;
  anonymous: boolean;
  status: "pending" | "paid" | "cancelled";
  paid_at: string | null;
};

export default async function GiftsAdminPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { supabase, canManage } = await getEventAccess(id);
  if (!canManage) redirect(`/dashboard/events/${id}`);

  const [{ data: event }, { data: page }, { data }] = await Promise.all([
    supabase.from("events").select("id, title").eq("id", id).single(),
    supabase.from("wedding_pages").select("gifts_enabled").eq("event_id", id).maybeSingle(),
    supabase.from("gifts").select("id, giver_name, phone, email, amount_kobo, fee_kobo, message, show_message, anonymous, status, paid_at").eq("event_id", id).eq("status", "paid").order("paid_at", { ascending: false }).limit(1000),
  ]);
  if (!event) notFound();
  const gifts = (data ?? []) as Gift[];
  const received = gifts.reduce((s, g) => s + g.amount_kobo - g.fee_kobo, 0);

  return (
    <div className="mx-auto max-w-3xl">
      <WeddingTabs eventId={event.id} eventTitle={event.title} active="gifts" />
      <div className="mb-4 flex items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl">Cash gifts</h1>
          <p className="text-sm text-muted">Everything guests send you. You see every amount; the public page never does.</p>
        </div>
        {gifts.length > 0 && <a href={`/dashboard/events/${event.id}/wedding/gifts.csv`} className="btn-ghost">Export CSV</a>}
      </div>

      {!page?.gifts_enabled && (
        <p className="mb-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">Cash gifts are switched off. Turn them on (and show the page) on the Page tab when you&apos;re ready.</p>
      )}

      <section className="grid grid-cols-2 gap-3" data-testid="gift-stats">
        <div className="card p-3"><p className="text-xs text-muted">Gifts received</p><p className="mt-1 text-lg font-bold">{gifts.length}</p></div>
        <div className="card p-3"><p className="text-xs text-muted">You receive</p><p className="mt-1 text-lg font-extrabold text-brand">{formatNaira(received)}</p></div>
      </section>
      <p className="mt-2 text-xs text-muted">Gifts join your balance on the Payouts page and can be withdrawn after the usual 24 hours.</p>

      <section className="mt-6">
        {gifts.length ? (
          <ul className="space-y-3" data-testid="gifts">
            {gifts.map((g) => (
              <li key={g.id} className="card p-4 text-sm">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="font-semibold">{g.giver_name}{g.anonymous && <span className="ml-2 rounded bg-canvas px-1.5 py-0.5 text-xs font-medium text-muted">name hidden on page</span>}</p>
                    <p className="text-muted">
                      {g.phone ? <><a className="tap text-brand" href={`tel:${g.phone}`}>{formatPhone(g.phone)}</a> · </> : null}
                      <a className="tap" href={`mailto:${g.email}`}>{g.email}</a>
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-lg font-bold">{formatNaira(g.amount_kobo - g.fee_kobo)}</p>
                    {g.fee_kobo > 0 && <p className="text-xs text-muted">{formatNaira(g.amount_kobo)} paid, {formatNaira(g.fee_kobo)} fee</p>}
                  </div>
                </div>
                {g.message && (
                  <p className="mt-2 whitespace-pre-line rounded bg-canvas p-2">
                    {g.message}
                    <span className="mt-1 block text-xs text-muted">{g.show_message ? "Shown on your page" : "Private: only you can see this"}</span>
                  </p>
                )}
                {g.paid_at && <p className="mt-2 text-xs text-muted">{formatEventDate(g.paid_at)}</p>}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">No gifts yet.</p>
        )}
      </section>
    </div>
  );
}
