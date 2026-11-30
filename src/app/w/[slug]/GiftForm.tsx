"use client";

import { PrivacyNote } from "@/components/PrivacyNote";
import { startTransition, useActionState, useEffect, useState } from "react";
import { GIFT_MAX_KOBO, GIFT_MIN_KOBO, GIFT_QUICK_PICKS_KOBO } from "@/lib/config";
import { formatNaira, nairaToKobo, weddingTotals } from "@/lib/format";
import type { CheckoutResult } from "@/lib/wedding";
import { sendGift } from "./actions";

export function GiftForm({ eventId, feeMode, couple }: { eventId: string; feeMode: "absorb" | "pass"; couple: string }) {
  const [state, action, pending] = useActionState<CheckoutResult | null, FormData>(sendGift.bind(null, eventId), null);
  const [amount, setAmount] = useState("");
  const [message, setMessage] = useState("");
  const kobo = nairaToKobo(amount);
  const valid = kobo !== null && kobo >= GIFT_MIN_KOBO && kobo <= GIFT_MAX_KOBO;
  const { fee, total } = weddingTotals(valid ? kobo : 0, feeMode);

  useEffect(() => {
    if (state?.ok) window.location.assign(state.url);
  }, [state]);

  const errorFor = (field: string) => (state && !state.ok && state.field === field ? state.error : null);

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        startTransition(() => action(data));
      }}
    >
      <div>
        <label className="label" htmlFor="gift-amount">Gift amount (₦)</label>
        <div className="mb-2 flex flex-wrap gap-2">
          {GIFT_QUICK_PICKS_KOBO.map((k) => (
            <button
              key={k}
              type="button"
              className={`rounded-full border px-3.5 py-2.5 text-sm font-medium ${kobo === k ? "border-brand bg-brand-soft text-brand-dark" : "border-line bg-white"}`}
              onClick={() => setAmount(String(k / 100))}
            >
              {formatNaira(k)}
            </button>
          ))}
        </div>
        <input className="field" id="gift-amount" name="amount" inputMode="decimal" placeholder="e.g. 20000" value={amount} onChange={(e) => setAmount(e.target.value)} required />
        {errorFor("amount") && <p className="mt-1 text-sm text-danger">{errorFor("amount")}</p>}
      </div>
      <div>
        <label className="label" htmlFor="gift-name">Your name</label>
        <input className="field" id="gift-name" name="fullName" autoComplete="name" required minLength={2} maxLength={100} />
        {errorFor("fullName") && <p className="mt-1 text-sm text-danger">{errorFor("fullName")}</p>}
      </div>
      <div>
        <label className="label" htmlFor="gift-email">Email <span className="font-normal text-muted">(for your receipt)</span></label>
        <input className="field" id="gift-email" name="email" type="email" inputMode="email" autoComplete="email" required />
        {errorFor("email") && <p className="mt-1 text-sm text-danger">{errorFor("email")}</p>}
      </div>
      <div>
        <label className="label" htmlFor="gift-phone">Phone <span className="font-normal text-muted">(optional)</span></label>
        <input className="field" id="gift-phone" name="phone" type="tel" inputMode="tel" autoComplete="tel" placeholder="0803 123 4567" />
        {errorFor("phone") && <p className="mt-1 text-sm text-danger">{errorFor("phone")}</p>}
      </div>
      <div>
        <label className="label" htmlFor="gift-message">A message for {couple} <span className="font-normal text-muted">(optional)</span></label>
        <textarea className="field" id="gift-message" name="message" rows={3} maxLength={500} value={message} onChange={(e) => setMessage(e.target.value)} />
        {errorFor("message") && <p className="mt-1 text-sm text-danger">{errorFor("message")}</p>}
      </div>
      <div className="space-y-2 text-sm">
        <label className="flex items-start gap-2">
          <input className="mt-1" type="checkbox" name="showMessage" disabled={!message.trim()} />
          <span>Show my message on the couple&apos;s page <span className="text-muted">(the amount is never shown)</span></span>
        </label>
        <label className="flex items-start gap-2">
          <input className="mt-1" type="checkbox" name="anonymous" />
          <span>Don&apos;t show my name on the page <span className="text-muted">(the couple still sees who sent it)</span></span>
        </label>
      </div>

      <div className="rounded-xl bg-canvas p-3 text-sm" data-testid="gift-summary">
        <div className="flex justify-between"><span>Gift</span><span>{valid ? formatNaira(kobo) : "—"}</span></div>
        {feeMode === "pass" && <div className="flex justify-between text-muted"><span>Service fee</span><span>{valid ? formatNaira(fee) : "—"}</span></div>}
        <div className="mt-1 flex justify-between border-t border-line pt-1 font-semibold"><span>Total</span><span>{valid ? formatNaira(total) : "—"}</span></div>
        <p className="mt-2 text-xs text-muted">Pay with card, bank transfer or USSD on the next screen.</p>
      </div>

      {state && !state.ok && !state.field && <p className="text-sm font-medium text-danger" role="alert">{state.error}</p>}
      <button type="submit" className="btn-primary w-full py-3 text-base" disabled={pending || (state?.ok ?? false)}>
        {pending || state?.ok ? "Please wait…" : valid ? `Send ${formatNaira(total)}` : "Send gift"}
      </button>
      <PrivacyNote>The couple sees your name, gift and message. The page only shows what you choose to show, never the amount.</PrivacyNote>
    </form>
  );
}
