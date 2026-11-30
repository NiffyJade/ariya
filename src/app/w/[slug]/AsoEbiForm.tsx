"use client";

import { PrivacyNote } from "@/components/PrivacyNote";
import { startTransition, useActionState, useEffect, useState } from "react";
import { formatNaira, weddingTotals } from "@/lib/format";
import type { CheckoutResult } from "@/lib/wedding";
import { orderAsoEbi } from "./actions";

export type AsoEbiChoice = { id: string; name: string; description: string; priceKobo: number; left: number | null };

export function AsoEbiForm({ eventId, options, feeMode }: { eventId: string; options: AsoEbiChoice[]; feeMode: "absorb" | "pass" }) {
  const [state, action, pending] = useActionState<CheckoutResult | null, FormData>(orderAsoEbi.bind(null, eventId), null);
  const available = options.filter((o) => o.left === null || o.left > 0);
  const [selected, setSelected] = useState(available[0]?.id ?? "");
  const [quantity, setQuantity] = useState(1);
  const option = options.find((o) => o.id === selected);
  const base = (option?.priceKobo ?? 0) * quantity;
  const { fee, total } = weddingTotals(base, feeMode);

  useEffect(() => {
    if (state?.ok) window.location.assign(state.url);
  }, [state]);

  if (!available.length) return <p className="rounded-xl bg-red-50 p-4 text-center font-semibold text-danger">All aso-ebi options are sold out.</p>;
  const errorFor = (field: string) => (state && !state.ok && state.field === field ? state.error : null);
  const maxQty = Math.min(20, option?.left ?? 20);

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        startTransition(() => action(data));
      }}
    >
      <fieldset className="space-y-2">
        <legend className="label">Choose your aso-ebi</legend>
        {options.map((o) => {
          const out = o.left !== null && o.left <= 0;
          return (
            <label
              key={o.id}
              className={`flex cursor-pointer items-start justify-between gap-3 rounded-xl border p-3 ${selected === o.id ? "border-brand bg-brand-soft" : "border-line bg-white"} ${out ? "cursor-not-allowed opacity-50" : ""}`}
            >
              <span className="flex items-start gap-2">
                <input className="mt-1" type="radio" name="optionId" value={o.id} checked={selected === o.id} disabled={out} onChange={() => { setSelected(o.id); setQuantity((q) => Math.min(q, o.left ?? 20)); }} />
                <span>
                  <span className="block font-medium">{o.name}</span>
                  {o.description && <span className="block text-sm text-muted">{o.description}</span>}
                  {o.left !== null && o.left > 0 && o.left <= 10 && <span className="block text-xs font-semibold text-gold">Only {o.left} left</span>}
                </span>
              </span>
              <span className="whitespace-nowrap text-sm font-semibold">{out ? "Sold out" : formatNaira(o.priceKobo)}</span>
            </label>
          );
        })}
        {errorFor("optionId") && <p className="text-sm text-danger">{errorFor("optionId")}</p>}
      </fieldset>

      <div>
        <label className="label" htmlFor="aso-qty">How many?</label>
        <input className="field" id="aso-qty" name="quantity" type="number" min={1} max={maxQty} value={quantity} onChange={(e) => setQuantity(Math.max(1, Math.min(maxQty, Number(e.target.value) || 1)))} required />
        {errorFor("quantity") && <p className="mt-1 text-sm text-danger">{errorFor("quantity")}</p>}
      </div>
      <div>
        <label className="label" htmlFor="aso-name">Full name</label>
        <input className="field" id="aso-name" name="fullName" autoComplete="name" required minLength={2} maxLength={100} />
        {errorFor("fullName") && <p className="mt-1 text-sm text-danger">{errorFor("fullName")}</p>}
      </div>
      <div>
        <label className="label" htmlFor="aso-phone">Phone number <span className="font-normal text-muted">(so the couple can reach you)</span></label>
        <input className="field" id="aso-phone" name="phone" type="tel" inputMode="tel" autoComplete="tel" placeholder="0803 123 4567" required />
        {errorFor("phone") && <p className="mt-1 text-sm text-danger">{errorFor("phone")}</p>}
      </div>
      <div>
        <label className="label" htmlFor="aso-email">Email <span className="font-normal text-muted">(for your receipt)</span></label>
        <input className="field" id="aso-email" name="email" type="email" inputMode="email" autoComplete="email" required />
        {errorFor("email") && <p className="mt-1 text-sm text-danger">{errorFor("email")}</p>}
      </div>
      <div>
        <label className="label" htmlFor="aso-note">Sizes or notes <span className="font-normal text-muted">(optional)</span></label>
        <textarea className="field" id="aso-note" name="note" rows={2} maxLength={300} placeholder="e.g. one size 12 and one size 14" />
        {errorFor("note") && <p className="mt-1 text-sm text-danger">{errorFor("note")}</p>}
      </div>

      <div className="rounded-xl bg-canvas p-3 text-sm" data-testid="aso-summary">
        <div className="flex justify-between"><span>{option?.name ?? "Aso-ebi"} × {quantity}</span><span>{formatNaira(base)}</span></div>
        {feeMode === "pass" && <div className="flex justify-between text-muted"><span>Service fee</span><span>{formatNaira(fee)}</span></div>}
        <div className="mt-1 flex justify-between border-t border-line pt-1 font-semibold"><span>Total</span><span>{formatNaira(total)}</span></div>
        <p className="mt-2 text-xs text-muted">Pay with card, bank transfer or USSD on the next screen.</p>
      </div>

      {state && !state.ok && !state.field && <p className="text-sm font-medium text-danger" role="alert">{state.error}</p>}
      <button type="submit" className="btn-primary w-full py-3 text-base" disabled={pending || (state?.ok ?? false)}>
        {pending || state?.ok ? "Please wait…" : `Pay ${formatNaira(total)}`}
      </button>
      <PrivacyNote>The couple sees your order, sizes and notes so they can get your fabric to you.</PrivacyNote>
    </form>
  );
}
