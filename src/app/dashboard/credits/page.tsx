import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { CREDIT_PACKS, EMAIL_CREDITS, SMS_CREDITS_PER_SEGMENT } from "@/lib/config";
import { formatEventDate, formatNaira } from "@/lib/format";
import { getWorkspace } from "@/lib/workspace";
import { buyCredits } from "./actions";

export const metadata: Metadata = { title: "Messaging credits" };

const REASONS: Record<string, string> = { topup: "Top-up", blast: "Message blast", refund: "Refund", grant: "Adjustment" };
const TOPUP_NOTICES: Record<string, { tone: "ok" | "warn"; text: string }> = {
  success: { tone: "ok", text: "Payment received. Your credits have been added." },
  pending: { tone: "warn", text: "We're confirming your payment. Credits will appear here shortly." },
  failed: { tone: "warn", text: "That payment didn't go through. You haven't been charged." },
  cancelled: { tone: "warn", text: "Payment cancelled." },
};

export default async function CreditsPage({ searchParams }: { searchParams: Promise<{ topup?: string }> }) {
  const { topup } = await searchParams;
  const { supabase, org, canManage } = await getWorkspace();
  if (!canManage) redirect("/dashboard");

  const [{ data: balance }, { data: ledger }] = await Promise.all([
    supabase.rpc("my_credit_balance", { p_org: org.id }),
    supabase.from("credit_ledger").select("id, delta, reason, created_at").eq("org_id", org.id).order("created_at", { ascending: false }).limit(50),
  ]);
  const notice = topup ? TOPUP_NOTICES[topup] : undefined;

  return (
    <div className="mx-auto max-w-3xl">
      <h1 className="text-2xl font-bold">Messaging credits</h1>
      <p className="text-sm text-muted">
        Used for SMS and email blasts to your guests. Tickets, reminders and payment nudges are free.
      </p>

      {notice && (
        <p className={`mt-4 rounded-lg p-3 text-sm font-medium ${notice.tone === "ok" ? "bg-brand-soft text-brand-dark" : "bg-amber-50 text-amber-900"}`}>{notice.text}</p>
      )}

      <section className="card mt-6 flex items-center justify-between p-5">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-muted">Balance</p>
          <p className="text-3xl font-bold">{((balance as number) ?? 0).toLocaleString("en-NG")} credits</p>
        </div>
        <p className="text-right text-sm text-muted">
          SMS: {SMS_CREDITS_PER_SEGMENT} credits per 160 characters
          <br />
          Email: {EMAIL_CREDITS} credit each
        </p>
      </section>

      {canManage && (
        <section className="mt-6 grid gap-3 sm:grid-cols-3">
          {CREDIT_PACKS.map((pack) => (
            <form key={pack.id} action={buyCredits.bind(null, pack.id)} className="card flex flex-col p-5">
              <p className="text-2xl font-bold">{pack.credits.toLocaleString("en-NG")}</p>
              <p className="text-sm text-muted">credits · about {Math.floor(pack.credits / SMS_CREDITS_PER_SEGMENT).toLocaleString("en-NG")} SMS</p>
              <button className="btn-primary mt-4">Buy for {formatNaira(pack.priceKobo)}</button>
            </form>
          ))}
        </section>
      )}

      <section className="card mt-6 overflow-hidden">
        <h2 className="border-b border-line p-4 font-semibold">History</h2>
        {!ledger?.length ? (
          <p className="p-6 text-center text-sm text-muted">No credit activity yet.</p>
        ) : (
          <ul className="divide-y divide-line text-sm">
            {ledger.map((row) => (
              <li key={row.id} className="flex justify-between px-4 py-3">
                <span>
                  {REASONS[row.reason] ?? row.reason}
                  <span className="ml-2 text-muted">{formatEventDate(row.created_at)}</span>
                </span>
                <span className={`font-semibold ${row.delta > 0 ? "text-brand" : ""}`}>
                  {row.delta > 0 ? "+" : ""}
                  {row.delta.toLocaleString("en-NG")}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
