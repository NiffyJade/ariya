"use client";

import { PrivacyNote } from "@/components/PrivacyNote";
import { useRouter } from "next/navigation";
import { startTransition, useActionState, useEffect, useState } from "react";
import { formatNaira } from "@/lib/format";
import type { RegisterResult } from "@/lib/registration";
import { register } from "./actions";

export type PublicTicketType = { id: string; name: string; priceKobo: number; feeKobo: number; totalKobo: number; soldOut: boolean };
export type PublicQuestion = { id: string; label: string; kind: "text" | "select" | "checkbox"; options: string[]; required: boolean };
// A personal invitation: the token goes back with the form; name and phone pre-fill for the invited guest
export type FormInvite = { token: string; name: string; phone: string };
export type FormCeremony = { id: string; name: string; when: string };

export function RegisterForm({
  eventId,
  ticketTypes,
  questions,
  feeMode,
  invite,
  ceremonies = [],
}: {
  eventId: string;
  ticketTypes: PublicTicketType[];
  questions: PublicQuestion[];
  feeMode: "absorb" | "pass";
  invite?: FormInvite;
  ceremonies?: FormCeremony[];
}) {
  const router = useRouter();
  const [state, action, pending] = useActionState<RegisterResult | null, FormData>(register.bind(null, eventId), null);
  const firstAvailable = ticketTypes.find((t) => !t.soldOut);
  const [selected, setSelected] = useState(firstAvailable?.id ?? "");
  const ticket = ticketTypes.find((t) => t.id === selected);
  const paid = (ticket?.priceKobo ?? 0) > 0;

  useEffect(() => {
    if (!state?.ok) return;
    if (state.kind === "ticket") router.push(`/t/${state.token}?welcome=1`);
    else window.location.assign(state.url);
  }, [state, router]);

  if (!firstAvailable) {
    return <p className="rounded-xl bg-red-50 p-4 text-center font-semibold text-danger">Sold out</p>;
  }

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
      {invite && <input type="hidden" name="invite" value={invite.token} />}
      {ticketTypes.length > 1 || paid ? (
        <fieldset className="space-y-2">
          <legend className="label">Ticket</legend>
          {ticketTypes.map((t) => (
            <label
              key={t.id}
              className={`flex cursor-pointer items-center justify-between rounded-xl border p-3 ${selected === t.id ? "border-brand bg-brand-soft" : "border-line bg-white"} ${t.soldOut ? "cursor-not-allowed opacity-50" : ""}`}
            >
              <span className="flex items-center gap-2">
                <input type="radio" name="ticketTypeId" value={t.id} checked={selected === t.id} disabled={t.soldOut} onChange={() => setSelected(t.id)} />
                <span className="font-medium">{t.name}</span>
              </span>
              <span className="text-sm font-semibold">{t.soldOut ? "Sold out" : t.priceKobo ? formatNaira(t.priceKobo) : "Free"}</span>
            </label>
          ))}
        </fieldset>
      ) : (
        <input type="hidden" name="ticketTypeId" value={selected} />
      )}

      {ceremonies.length > 1 ? (
        <fieldset className="space-y-2">
          <legend className="label">Which will you attend?</legend>
          {ceremonies.map((c) => (
            <label key={c.id} className="flex cursor-pointer items-start gap-3 rounded-xl border border-line bg-white p-3 has-[:checked]:border-brand has-[:checked]:bg-brand-soft">
              <input type="checkbox" name="ceremony" value={c.id} defaultChecked className="mt-1" />
              <span>
                <span className="block font-medium">{c.name}</span>
                <span className="block text-sm text-muted">{c.when}</span>
              </span>
            </label>
          ))}
          {errorFor("ceremony") && <p className="text-sm text-danger">{errorFor("ceremony")}</p>}
        </fieldset>
      ) : (
        ceremonies.map((c) => <input key={c.id} type="hidden" name="ceremony" value={c.id} />)
      )}

      <div>
        <label className="label" htmlFor="fullName">Full name</label>
        <input className="field" id="fullName" name="fullName" autoComplete="name" required minLength={2} defaultValue={invite?.name} />
        {errorFor("fullName") && <p className="mt-1 text-sm text-danger">{errorFor("fullName")}</p>}
      </div>
      <div>
        <label className="label" htmlFor="phone">Phone number <span className="font-normal text-muted">(WhatsApp if possible)</span></label>
        <input className="field" id="phone" name="phone" type="tel" inputMode="tel" autoComplete="tel" placeholder="0803 123 4567" required defaultValue={invite?.phone} />
        {errorFor("phone") && <p className="mt-1 text-sm text-danger">{errorFor("phone")}</p>}
      </div>
      <div>
        <label className="label" htmlFor="email">
          Email {!paid && <span className="font-normal text-muted">(optional)</span>}
        </label>
        <input className="field" id="email" name="email" type="email" inputMode="email" autoComplete="email" required={paid} />
        {errorFor("email") && <p className="mt-1 text-sm text-danger">{errorFor("email")}</p>}
      </div>

      {questions.map((q) => (
        <div key={q.id}>
          <label className="label" htmlFor={`q_${q.id}`}>
            {q.label} {!q.required && <span className="font-normal text-muted">(optional)</span>}
          </label>
          {q.kind === "select" ? (
            <select className="field" id={`q_${q.id}`} name={`q_${q.id}`} required={q.required} defaultValue="">
              <option value="" disabled>Choose…</option>
              {q.options.map((o) => <option key={o}>{o}</option>)}
            </select>
          ) : q.kind === "checkbox" ? (
            <div className="space-y-1">
              {q.options.map((o) => (
                <label key={o} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name={`q_${q.id}`} value={o} /> {o}
                </label>
              ))}
            </div>
          ) : (
            <input className="field" id={`q_${q.id}`} name={`q_${q.id}`} required={q.required} maxLength={500} />
          )}
          {errorFor(`q_${q.id}`) && <p className="mt-1 text-sm text-danger">{errorFor(`q_${q.id}`)}</p>}
        </div>
      ))}

      {paid && ticket && (
        <div className="rounded-xl bg-canvas p-3 text-sm">
          <div className="flex justify-between"><span>{ticket.name}</span><span>{formatNaira(ticket.priceKobo)}</span></div>
          {feeMode === "pass" && (
            <div className="flex justify-between text-muted"><span>Booking fee</span><span>{formatNaira(ticket.feeKobo)}</span></div>
          )}
          <div className="mt-1 flex justify-between border-t border-line pt-1 font-semibold"><span>Total</span><span>{formatNaira(ticket.totalKobo)}</span></div>
          <p className="mt-2 text-xs text-muted">Pay with card, bank transfer or USSD on the next screen.</p>
        </div>
      )}

      {state && !state.ok && !state.field && <p className="text-sm font-medium text-danger" role="alert">{state.error}</p>}
      <button type="submit" className="btn-primary w-full py-3 text-base" disabled={pending || (state?.ok ?? false)}>
        {pending || state?.ok ? "Please wait…" : paid ? `Pay ${formatNaira(ticket?.totalKobo ?? 0)}` : "RSVP"}
      </button>
      <PrivacyNote>Your details go to the host so they can manage the guest list and contact you about this event.</PrivacyNote>
    </form>
  );
}
