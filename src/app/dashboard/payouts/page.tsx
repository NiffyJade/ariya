import type { Metadata } from "next";
import { listBanks, type Bank } from "@/lib/flutterwave";
import { formatEventDate, formatNaira } from "@/lib/format";
import { getWorkspace } from "@/lib/workspace";
import { BankAccountForm, RequestPayoutForm } from "./PayoutForms";

export const metadata: Metadata = { title: "Payouts" };

type Balance = { cleared_kobo: number; clearing_kobo: number; in_progress_kobo: number; paid_kobo: number; available_kobo: number };

const STATUS_STYLES: Record<string, string> = {
  requested: "bg-amber-50 text-amber-800",
  processing: "bg-blue-50 text-blue-800",
  paid: "bg-brand-soft text-brand-dark",
  rejected: "bg-red-50 text-danger",
};

export default async function PayoutsPage() {
  const { supabase, org, role } = await getWorkspace();
  if (role !== "owner") {
    return <p className="card p-6 text-center text-sm text-muted">Only the workspace owner can manage payouts.</p>;
  }

  const [{ data: balanceData }, { data: account }, { data: payouts }] = await Promise.all([
    supabase.rpc("my_org_balance", { p_org: org.id }),
    supabase.from("payout_accounts").select("bank_code, bank_name, account_number, account_name").eq("org_id", org.id).maybeSingle(),
    supabase.from("payouts").select("id, amount_kobo, status, bank_name, account_number, note, created_at").eq("org_id", org.id).order("created_at", { ascending: false }),
  ]);
  const balance = (balanceData ?? { cleared_kobo: 0, clearing_kobo: 0, in_progress_kobo: 0, paid_kobo: 0, available_kobo: 0 }) as Balance;

  let banks: Bank[] = [];
  let banksError = false;
  try {
    banks = await listBanks();
  } catch (err) {
    console.error(err);
    banksError = true;
  }

  return (
    <div className="mx-auto max-w-3xl">
      <h1 className="text-2xl font-bold">Payouts</h1>
      <p className="text-sm text-muted">Ticket earnings after booking fees. Money clears 24 hours after each payment.</p>

      <section className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Available" value={formatNaira(Number(balance.available_kobo))} strong />
        <Stat label="Clearing" value={formatNaira(Number(balance.clearing_kobo))} />
        <Stat label="In progress" value={formatNaira(Number(balance.in_progress_kobo))} />
        <Stat label="Paid out" value={formatNaira(Number(balance.paid_kobo))} />
      </section>

      <section className="card mt-6 p-5">
        <h2 className="font-semibold">Bank account</h2>
        {account && (
          <p className="mb-3 mt-1 text-sm">
            <strong>{account.account_name}</strong> · {account.bank_name} · <span className="font-mono">{account.account_number}</span>
          </p>
        )}
        {banksError ? (
          <p className="text-sm text-danger">Couldn&apos;t load the bank list. Refresh to try again.</p>
        ) : (
          <BankAccountForm banks={banks} current={account ?? undefined} />
        )}
      </section>

      {account && (
        <section className="card mt-6 p-5">
          <h2 className="mb-3 font-semibold">Withdraw</h2>
          <RequestPayoutForm availableNaira={Math.floor(Number(balance.available_kobo) / 100)} />
        </section>
      )}

      <section className="card mt-6 overflow-hidden">
        <h2 className="border-b border-line p-4 font-semibold">History</h2>
        {!payouts?.length ? (
          <p className="p-6 text-center text-sm text-muted">No payouts yet.</p>
        ) : (
          <ul className="divide-y divide-line text-sm">
            {payouts.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <div>
                  <p className="font-semibold">{formatNaira(p.amount_kobo)}</p>
                  <p className="text-muted">
                    {p.bank_name} ····{p.account_number.slice(-4)} · {formatEventDate(p.created_at)}
                  </p>
                  {p.note && <p className="text-muted">{p.note}</p>}
                </div>
                <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${STATUS_STYLES[p.status]}`}>{p.status}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function Stat({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`card p-4 ${strong ? "border-brand/40" : ""}`}>
      <p className="text-xs font-medium uppercase tracking-wide text-muted">{label}</p>
      <p className={`mt-1 text-xl font-bold ${strong ? "text-brand" : ""}`}>{value}</p>
    </div>
  );
}
