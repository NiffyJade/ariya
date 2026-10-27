import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { PlanTabs } from "@/components/PlanTabs";
import { COST_CATEGORIES } from "@/lib/config";
import { formatDay, formatNaira, todayLagos } from "@/lib/format";
import { getEventAccess } from "@/lib/workspace";
import { addCost, addPayment, deleteCost, deletePayment, setAgreedPrice, setEventBudget } from "./actions";

export const metadata: Metadata = { title: "Budget" };

type Payment = { id: string; amount_kobo: number; paid_on: string; note: string };
type Item = {
  id: string;
  name: string;
  category: string;
  estimated_kobo: number;
  actual_kobo: number | null;
  notes: string;
  vendors: { name: string } | null;
  budget_payments: Payment[];
};

const naira = (kobo: number | null) => (kobo === null ? "" : String(kobo / 100));

export default async function BudgetPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string }> }) {
  const [{ id }, { error }] = await Promise.all([params, searchParams]);
  const { supabase, canManage } = await getEventAccess(id);
  if (!canManage) redirect(`/dashboard/events/${id}/tasks`);

  const [{ data: event }, { data }, { data: vendors }, { data: regs }] = await Promise.all([
    supabase.from("events").select("id, title, budget_kobo").eq("id", id).single(),
    supabase.from("budget_items").select("id, name, category, estimated_kobo, actual_kobo, notes, vendors(name), budget_payments(id, amount_kobo, paid_on, note)").eq("event_id", id).order("created_at"),
    supabase.from("vendors").select("id, name, category").order("name"),
    supabase.from("registrations").select("amount_kobo, fee_kobo").eq("event_id", id).eq("status", "confirmed"),
  ]);
  if (!event) notFound();
  const items = (data ?? []) as unknown as Item[];

  const committedOf = (i: Item) => i.actual_kobo ?? i.estimated_kobo;
  const paidOf = (i: Item) => i.budget_payments.reduce((s, p) => s + p.amount_kobo, 0);
  const committed = items.reduce((s, i) => s + committedOf(i), 0);
  const paid = items.reduce((s, i) => s + paidOf(i), 0);
  const stillToPay = items.reduce((s, i) => s + Math.max(0, committedOf(i) - paidOf(i)), 0);
  const income = (regs ?? []).reduce((s, r) => s + (r.amount_kobo > 0 ? r.amount_kobo - r.fee_kobo : 0), 0);
  const cap = event.budget_kobo as number | null;
  const overBy = cap !== null && committed > cap ? committed - cap : 0;

  return (
    <div className="mx-auto max-w-3xl">
      <PlanTabs eventId={event.id} eventTitle={event.title} active="budget" canManage />
      <h1 className="text-2xl font-bold">Budget</h1>
      <p className="mb-6 text-sm text-muted">Track what each vendor costs, what you&apos;ve paid, and what&apos;s still owed. Only owners and admins can see this page.</p>

      {error && <p className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-danger" role="alert">{error}</p>}

      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4" data-testid="summary">
        <Stat label="Budget" value={cap === null ? "Not set" : formatNaira(cap)} />
        <Stat label="Committed" value={formatNaira(committed)} hint="Agreed price, or your estimate" />
        <Stat label="Paid so far" value={formatNaira(paid)} />
        <Stat label="Still to pay" value={formatNaira(stillToPay)} strong />
      </section>
      {overBy > 0 && (
        <p className="mt-3 rounded-lg bg-red-50 p-3 text-sm font-medium text-danger" role="status">You&apos;re {formatNaira(overBy)} over your budget.</p>
      )}
      {income > 0 && (
        <p className="mt-3 rounded-lg bg-brand-soft p-3 text-sm text-brand-dark">
          Ticket income so far: <strong>{formatNaira(income)}</strong> after booking fees. After your committed costs that leaves{" "}
          <strong className={income - committed < 0 ? "text-danger" : ""}>{formatNaira(income - committed)}</strong>.
        </p>
      )}

      <form action={setEventBudget.bind(null, event.id)} className="card mt-4 flex flex-col gap-2 p-4 sm:flex-row sm:items-end">
        <div className="flex-1">
          <label className="label" htmlFor="budget">Overall budget for this event (₦)</label>
          <input className="field" id="budget" name="budget" inputMode="decimal" placeholder="e.g. 2500000" defaultValue={naira(cap)} />
        </div>
        <button className="btn-ghost">Save budget</button>
      </form>

      <section className="card mt-6 p-5">
        <h2 className="mb-3 font-semibold">Add a cost</h2>
        <form action={addCost.bind(null, event.id)} className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="name">What is it?</label>
            <input className="field" id="name" name="name" placeholder="Catering for 300 guests" maxLength={100} required />
          </div>
          <div>
            <label className="label" htmlFor="category">Category</label>
            <select className="field" id="category" name="category" defaultValue="Catering & drinks">
              {COST_CATEGORIES.map((c) => <option key={c}>{c}</option>)}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="estimate">Your estimate (₦)</label>
            <input className="field" id="estimate" name="estimate" inputMode="decimal" placeholder="500000" />
          </div>
          <div>
            <label className="label" htmlFor="agreed">Agreed price (₦) <span className="font-normal text-muted">(if known)</span></label>
            <input className="field" id="agreed" name="agreed" inputMode="decimal" placeholder="450000" />
          </div>
          <div className="sm:col-span-2">
            <label className="label" htmlFor="vendorId">Vendor <span className="font-normal text-muted">(optional; add them on the Vendors tab)</span></label>
            <select className="field" id="vendorId" name="vendorId" defaultValue="">
              <option value="">None</option>
              {(vendors ?? []).map((v) => <option key={v.id} value={v.id}>{v.name} · {v.category}</option>)}
            </select>
          </div>
          <div className="sm:col-span-2"><button className="btn-primary">Add cost</button></div>
        </form>
      </section>

      <section className="mt-6 space-y-3">
        {!items.length ? (
          <p className="card p-8 text-center text-sm text-muted">No costs yet. Add the venue, caterer, photographer and so on to see where the money goes.</p>
        ) : (
          items.map((i) => <CostCard key={i.id} item={i} eventId={event.id} committed={committedOf(i)} paid={paidOf(i)} />)
        )}
      </section>
    </div>
  );
}

function CostCard({ item: i, eventId, committed, paid }: { item: Item; eventId: string; committed: number; paid: number }) {
  const balance = committed - paid;
  const pct = committed > 0 ? Math.min(100, Math.round((paid / committed) * 100)) : paid > 0 ? 100 : 0;
  const payments = [...i.budget_payments].sort((a, b) => a.paid_on.localeCompare(b.paid_on));
  return (
    <article className="card p-4 text-sm" data-testid="cost">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold">{i.name}</p>
          <p className="text-muted">{i.category}{i.vendors?.name ? ` · ${i.vendors.name}` : ""}</p>
        </div>
        <div className="shrink-0 text-right">
          <p className="font-semibold">{formatNaira(committed)}</p>
          <p className="text-xs text-muted">{i.actual_kobo === null ? "estimate" : "agreed"}</p>
        </div>
      </div>
      <div className="mt-3 h-2 overflow-hidden rounded-full bg-canvas" aria-hidden>
        <div className={`h-full ${balance < 0 ? "bg-gold" : "bg-brand"}`} style={{ width: `${pct}%` }} />
      </div>
      <p className="mt-1 flex justify-between text-xs text-muted">
        <span>Paid {formatNaira(paid)}</span>
        <span className={balance < 0 ? "font-semibold text-gold" : balance === 0 && committed > 0 ? "font-semibold text-brand" : ""}>
          {balance < 0 ? `Overpaid by ${formatNaira(-balance)}` : balance === 0 && committed > 0 ? "Fully paid" : `${formatNaira(balance)} to pay`}
        </span>
      </p>

      {!!payments.length && (
        <ul className="mt-3 divide-y divide-line rounded-lg bg-canvas px-3">
          {payments.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-3 py-2">
              <span>
                <strong>{formatNaira(p.amount_kobo)}</strong> <span className="text-muted">· {formatDay(p.paid_on, true)}{p.note ? ` · ${p.note}` : ""}</span>
              </span>
              <form action={deletePayment.bind(null, eventId, p.id)}><button className="text-xs font-medium text-danger hover:underline">Remove</button></form>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-3 flex flex-wrap items-start gap-x-6 gap-y-2">
        <details>
          <summary className="cursor-pointer font-semibold text-brand">Record a payment</summary>
          <form action={addPayment.bind(null, eventId, i.id)} className="mt-2 grid gap-2 sm:grid-cols-3">
            <input className="field" name="amount" inputMode="decimal" placeholder="Amount (₦)" aria-label="Amount paid in naira" required />
            <input className="field" name="paidOn" type="date" defaultValue={todayLagos()} aria-label="Date paid" />
            <input className="field" name="note" placeholder="Deposit, balance…" maxLength={200} aria-label="Note" />
            <div className="sm:col-span-3"><button className="btn-primary px-3 py-1.5 text-sm">Save payment</button></div>
          </form>
        </details>
        <details>
          <summary className="cursor-pointer font-semibold text-muted hover:text-ink">Agreed price</summary>
          <form action={setAgreedPrice.bind(null, eventId, i.id)} className="mt-2 flex gap-2">
            <input className="field" name="agreed" inputMode="decimal" defaultValue={naira(i.actual_kobo)} placeholder="Leave empty to use the estimate" aria-label="Agreed price in naira" />
            <button className="btn-ghost px-3 py-1.5 text-sm">Save</button>
          </form>
        </details>
        <form action={deleteCost.bind(null, eventId, i.id)} className="ml-auto">
          <button className="text-sm font-medium text-danger hover:underline">Remove cost</button>
        </form>
      </div>
    </article>
  );
}

function Stat({ label, value, hint, strong }: { label: string; value: string; hint?: string; strong?: boolean }) {
  return (
    <div className={`card p-4 ${strong ? "border-brand/40" : ""}`}>
      <p className="text-xs font-medium uppercase tracking-wide text-muted">{label}</p>
      <p className={`mt-1 text-xl font-bold ${strong ? "text-brand" : ""}`}>{value}</p>
      {hint && <p className="text-xs text-muted">{hint}</p>}
    </div>
  );
}
