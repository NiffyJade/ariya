"use client";

import { startTransition, useActionState, useRef } from "react";
import { CEREMONY_PRESETS } from "@/lib/ceremonies";
import { saveCeremony, type CeremonyFormState } from "./actions";

export type CeremonyDefaults = { name: string; startsAt: string; endsAt: string; venueName: string; venueAddress: string; city: string };

// Add a ceremony, or edit one (`ceremonyId` set, fields pre-filled). Times are Lagos time.
export function CeremonyForm({ eventId, ceremonyId = null, defaults, submitLabel }: { eventId: string; ceremonyId?: string | null; defaults?: CeremonyDefaults; submitLabel: string }) {
  const [state, action, pending] = useActionState<CeremonyFormState, FormData>(saveCeremony.bind(null, eventId, ceremonyId), {});
  const formRef = useRef<HTMLFormElement>(null);
  const id = (field: string) => `${ceremonyId ?? "new"}-${field}`;

  return (
    <form
      ref={formRef}
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        startTransition(async () => {
          await action(data);
          if (!ceremonyId) formRef.current?.reset();
        });
      }}
    >
      <div>
        <label className="label" htmlFor={id("name")}>Name</label>
        <input className="field" id={id("name")} name="name" list="ceremony-presets" maxLength={60} required defaultValue={defaults?.name} placeholder="Traditional wedding, Church wedding, Reception…" />
        <datalist id="ceremony-presets">{CEREMONY_PRESETS.map((p) => <option key={p} value={p} />)}</datalist>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor={id("startsAt")}>Starts <span className="font-normal text-muted">(Lagos time)</span></label>
          <input className="field" id={id("startsAt")} name="startsAt" type="datetime-local" required defaultValue={defaults?.startsAt} />
        </div>
        <div>
          <label className="label" htmlFor={id("endsAt")}>Ends <span className="font-normal text-muted">(optional)</span></label>
          <input className="field" id={id("endsAt")} name="endsAt" type="datetime-local" defaultValue={defaults?.endsAt} />
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor={id("venueName")}>Venue <span className="font-normal text-muted">(optional)</span></label>
          <input className="field" id={id("venueName")} name="venueName" maxLength={120} defaultValue={defaults?.venueName} placeholder="Family compound, St. Mary's Church…" />
        </div>
        <div>
          <label className="label" htmlFor={id("city")}>City <span className="font-normal text-muted">(optional)</span></label>
          <input className="field" id={id("city")} name="city" maxLength={60} defaultValue={defaults?.city} placeholder="Lagos" />
        </div>
      </div>
      <div>
        <label className="label" htmlFor={id("venueAddress")}>Address <span className="font-normal text-muted">(optional)</span></label>
        <input className="field" id={id("venueAddress")} name="venueAddress" maxLength={200} defaultValue={defaults?.venueAddress} />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn-primary" disabled={pending}>{pending ? "Saving…" : submitLabel}</button>
        {state.error && <p className="text-sm text-danger" role="alert">{state.error}</p>}
        {state.saved && !state.error && <p className="text-sm font-medium text-brand-dark" role="status">Saved.</p>}
      </div>
    </form>
  );
}
