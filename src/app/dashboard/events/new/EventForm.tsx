"use client";

import { startTransition, useActionState, useState } from "react";
import { EVENT_KINDS, PLATFORM_FEE_PERCENT, PRESET_QUESTIONS } from "@/lib/config";
import { createEvent, type CreateEventState } from "./actions";

type TicketRow = { key: number; name: string; price: string; qty: string };

export function EventForm() {
  const [state, action, pending] = useActionState<CreateEventState, FormData>(createEvent, {});
  const [tickets, setTickets] = useState<TicketRow[]>([{ key: 0, name: "Regular", price: "", qty: "" }]);
  const [customQuestions, setCustomQuestions] = useState<number[]>([]);
  const hasPaid = tickets.some((t) => Number(t.price.replace(/[,₦\s]/g, "")) > 0);

  const updateTicket = (key: number, patch: Partial<TicketRow>) =>
    setTickets((rows) => rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  return (
    <form
      className="space-y-6"
      onSubmit={(e) => {
        // Submit in a transition so a validation error doesn't clear the whole form
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        startTransition(() => action(data));
      }}
    >
      <section className="card space-y-4 p-5">
        <h2 className="font-semibold">The basics</h2>
        <div>
          <label className="label" htmlFor="title">Event name</label>
          <input className="field" id="title" name="title" placeholder="Tunde & Amaka's Wedding" required minLength={3} maxLength={120} />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="kind">Type of event</label>
            <select className="field" id="kind" name="kind" defaultValue="wedding">
              {EVENT_KINDS.map((k) => (
                <option key={k.value} value={k.value}>{k.label}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="capacity">Guest limit <span className="font-normal text-muted">(optional)</span></label>
            <input className="field" id="capacity" name="capacity" type="number" min={1} inputMode="numeric" placeholder="e.g. 300" />
          </div>
        </div>
        <div>
          <label className="label" htmlFor="description">Details for guests</label>
          <textarea className="field min-h-28" id="description" name="description" placeholder="Dress code, colours of the day, programme, parking…" maxLength={5000} />
        </div>
      </section>

      <section className="card space-y-4 p-5">
        <h2 className="font-semibold">When & where</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="startsAt">Starts (Lagos time)</label>
            <input className="field" id="startsAt" name="startsAt" type="datetime-local" required />
          </div>
          <div>
            <label className="label" htmlFor="endsAt">Ends <span className="font-normal text-muted">(optional)</span></label>
            <input className="field" id="endsAt" name="endsAt" type="datetime-local" />
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="venueName">Venue</label>
            <input className="field" id="venueName" name="venueName" placeholder="Eko Hotel, Expo Hall" />
          </div>
          <div>
            <label className="label" htmlFor="city">City</label>
            <input className="field" id="city" name="city" placeholder="Lagos" />
          </div>
        </div>
        <div>
          <label className="label" htmlFor="venueAddress">Address</label>
          <input className="field" id="venueAddress" name="venueAddress" placeholder="Plot 1415 Adetokunbo Ademola St, Victoria Island" />
        </div>
      </section>

      <section className="card space-y-4 p-5">
        <div>
          <h2 className="font-semibold">Tickets</h2>
          <p className="text-sm text-muted">Leave the price empty for free RSVPs. Add a row for VIP, table, early bird, etc.</p>
        </div>
        {tickets.map((t) => (
          <div key={t.key} className="grid grid-cols-[1fr_5.5rem_auto] items-end gap-2 rounded-xl border border-line p-3 sm:grid-cols-[1fr_7rem_6rem_auto] sm:border-0 sm:p-0">
            <div className="col-span-3 sm:col-span-1">
              <label className="label text-xs">Name</label>
              <input className="field" name="ticketName" value={t.name} onChange={(e) => updateTicket(t.key, { name: e.target.value })} required />
            </div>
            <div>
              <label className="label text-xs">Price (₦)</label>
              <input className="field" name="ticketPrice" inputMode="numeric" placeholder="Free" value={t.price} onChange={(e) => updateTicket(t.key, { price: e.target.value })} />
            </div>
            <div>
              <label className="label text-xs">Qty</label>
              <input className="field" name="ticketQty" inputMode="numeric" placeholder="∞" value={t.qty} onChange={(e) => updateTicket(t.key, { qty: e.target.value })} />
            </div>
            <button
              type="button"
              className="btn-ghost min-w-11 px-3"
              aria-label="Remove ticket type"
              disabled={tickets.length === 1}
              onClick={() => setTickets((rows) => rows.filter((r) => r.key !== t.key))}
            >
              ✕
            </button>
          </div>
        ))}
        <button
          type="button"
          className="tap text-sm font-semibold text-brand"
          onClick={() => setTickets((rows) => [...rows, { key: Date.now(), name: "", price: "", qty: "" }])}
        >
          + Add ticket type
        </button>

        {hasPaid && (
          <fieldset className="rounded-xl bg-canvas p-4">
            <legend className="sr-only">Who pays the platform fee?</legend>
            <p className="mb-2 text-sm font-medium">Who pays the {PLATFORM_FEE_PERCENT}% booking fee?</p>
            <label className="flex items-center gap-2 text-sm">
              <input type="radio" name="feeMode" value="pass" defaultChecked /> Guests pay it on top of the ticket price
            </label>
            <label className="mt-1 flex items-center gap-2 text-sm">
              <input type="radio" name="feeMode" value="absorb" /> I&apos;ll absorb it from my payout
            </label>
          </fieldset>
        )}
      </section>

      <section className="card space-y-3 p-5">
        <div>
          <h2 className="font-semibold">What do you need to know from guests?</h2>
          <p className="text-sm text-muted">Name and phone number are always collected.</p>
        </div>
        {PRESET_QUESTIONS.map((q) => (
          <label key={q.key} className="flex items-center gap-2 text-sm">
            <input type="checkbox" name={`preset_${q.key}`} /> {q.label}
          </label>
        ))}
        {customQuestions.map((key) => (
          <div key={key} className="flex gap-2">
            <input className="field" name="customQuestion" placeholder="Your question, e.g. Which family are you from?" maxLength={200} />
            <button type="button" className="btn-ghost min-w-11 px-3" aria-label="Remove question" onClick={() => setCustomQuestions((qs) => qs.filter((k) => k !== key))}>
              ✕
            </button>
          </div>
        ))}
        <button type="button" className="tap text-sm font-semibold text-brand" onClick={() => setCustomQuestions((qs) => [...qs, Date.now()])}>
          + Add your own question
        </button>
      </section>

      <div className="card flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
        <label className="flex items-center gap-2 text-sm font-medium">
          <input type="checkbox" name="publish" defaultChecked /> Publish now so guests can register
        </label>
        <div className="sm:w-48">
          <button type="submit" className="btn-primary w-full" disabled={pending}>
            {pending ? "Creating…" : "Create event"}
          </button>
        </div>
      </div>
      {state.error && <p className="text-sm font-medium text-danger" role="alert">{state.error}</p>}
    </form>
  );
}
