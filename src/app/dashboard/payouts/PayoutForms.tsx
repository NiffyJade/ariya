"use client";

import { startTransition, useActionState } from "react";
import type { Bank } from "@/lib/flutterwave";
import { requestPayout, saveBankAccount, type FormState } from "./actions";

function submitWithoutReset(action: (data: FormData) => void) {
  return (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    startTransition(() => action(data));
  };
}

function Feedback({ state }: { state: FormState }) {
  if (state.error) return <p className="text-sm text-danger" role="alert">{state.error}</p>;
  if (state.message) return <p className="text-sm font-medium text-brand-dark">{state.message}</p>;
  return null;
}

export function BankAccountForm({ banks, current }: { banks: Bank[]; current?: { bank_code: string; account_number: string } }) {
  const [state, action, pending] = useActionState<FormState, FormData>(saveBankAccount, {});
  return (
    <form className="space-y-3" onSubmit={submitWithoutReset(action)}>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="bankCode">Bank</label>
          <select className="field" id="bankCode" name="bankCode" defaultValue={current?.bank_code ?? ""} required>
            <option value="" disabled>Choose your bank…</option>
            {banks.map((b) => (
              <option key={b.code} value={b.code}>{b.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="accountNumber">Account number</label>
          <input className="field font-mono" id="accountNumber" name="accountNumber" inputMode="numeric" maxLength={10} pattern="\d{10}" defaultValue={current?.account_number} required />
        </div>
      </div>
      <Feedback state={state} />
      <button className="btn-ghost" disabled={pending}>{pending ? "Verifying…" : current ? "Update account" : "Verify & save"}</button>
    </form>
  );
}

export function RequestPayoutForm({ availableNaira }: { availableNaira: number }) {
  const [state, action, pending] = useActionState<FormState, FormData>(requestPayout, {});
  return (
    <form className="space-y-3" onSubmit={submitWithoutReset(action)}>
      <div>
        <label className="label" htmlFor="amount">Amount (₦)</label>
        <input className="field" id="amount" name="amount" inputMode="numeric" placeholder={availableNaira.toLocaleString("en-NG")} defaultValue={availableNaira || ""} required />
      </div>
      <Feedback state={state} />
      <button className="btn-primary" disabled={pending || availableNaira <= 0}>{pending ? "Requesting…" : "Request payout"}</button>
    </form>
  );
}
