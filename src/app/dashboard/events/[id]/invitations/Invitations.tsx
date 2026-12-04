"use client";

import { startTransition, useActionState, useMemo, useRef, useState } from "react";
import { ConfirmButton } from "@/components/ConfirmButton";
import { greetingName } from "@/lib/format";
import { addInvitations, revokeInvitation, setInvitationCeremonies, type AddInvitesState } from "./actions";

export type CeremonyOption = { id: string; name: string };

// "Invited to" checkboxes for multi-part events; nothing for an event without ceremonies
function CeremonyChoice({ ceremonies, checked, idPrefix }: { ceremonies: CeremonyOption[]; checked: (id: string) => boolean; idPrefix: string }) {
  if (ceremonies.length < 2) return null;
  return (
    <fieldset>
      <legend className="label">Invited to</legend>
      <div className="flex flex-wrap gap-2">
        {ceremonies.map((c) => (
          <label key={c.id} htmlFor={`${idPrefix}-${c.id}`} className="flex cursor-pointer items-center gap-2 rounded-full border border-line bg-white px-3.5 py-2 text-sm has-[:checked]:border-brand has-[:checked]:bg-brand-soft">
            <input id={`${idPrefix}-${c.id}`} type="checkbox" name="ceremony" value={c.id} defaultChecked={checked(c.id)} />
            {c.name}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function AddInvitationsForm({ eventId, ceremonies = [] }: { eventId: string; ceremonies?: CeremonyOption[] }) {
  const [state, action, pending] = useActionState<AddInvitesState, FormData>(addInvitations.bind(null, eventId), {});
  const formRef = useRef<HTMLFormElement>(null);
  return (
    <form
      ref={formRef}
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        startTransition(async () => {
          await action(data);
          formRef.current?.reset();
        });
      }}
    >
      <div>
        <label className="label" htmlFor="guests">Guests, one per line</label>
        <textarea
          className="field min-h-36 font-sans"
          id="guests"
          name="guests"
          required
          aria-describedby="guests-format"
          placeholder={"Aunty Bisi, 0803 123 4567, 2\nUncle Femi, 0812 555 0101\nTayo and family, 0905 222 3344, 4"}
        />
        <p id="guests-format" className="mt-1.5 text-sm text-muted">
          Name, then their phone number and how many people the invitation covers, counting them (1 to 10). Both are optional. You can paste a column from a spreadsheet.
        </p>
      </div>
      <CeremonyChoice ceremonies={ceremonies} checked={() => true} idPrefix="add" />
      <button className="btn-primary" disabled={pending}>{pending ? "Adding…" : "Add guests"}</button>
      {state.error && <p className="text-sm text-danger" role="alert">{state.error}</p>}
      {!!state.added && <p className="text-sm font-medium text-brand-dark" role="status">Added {state.added} {state.added === 1 ? "guest" : "guests"}. Send each one their link below.</p>}
      {!!state.skipped?.length && (
        <div className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
          <p className="font-semibold">Not added ({state.skipped.length})</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">{state.skipped.slice(0, 20).map((s) => <li key={s}>{s}</li>)}</ul>
        </div>
      )}
    </form>
  );
}

export type InvitationRow = {
  id: string;
  name: string;
  phone: string | null; // formatted for display
  waPhone: string | null; // digits only, for wa.me
  seats: number;
  taken: number;
  revoked: boolean;
  url: string;
  ceremonyIds: string[] | null; // null: all of the event's ceremonies
  invitedTo: string | null; // "Reception" or "Traditional wedding · Reception" when limited
  when: string; // date of the event, or of the first ceremony the invitation covers
};

export function InvitationList({ eventId, eventTitle, rows, ceremonies = [] }: { eventId: string; eventTitle: string; rows: InvitationRow[]; ceremonies?: CeremonyOption[] }) {
  const [q, setQ] = useState("");
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return needle ? rows.filter((r) => r.name.toLowerCase().includes(needle) || (r.phone ?? "").replace(/\s/g, "").includes(needle.replace(/\s/g, ""))) : rows;
  }, [q, rows]);

  return (
    <>
      {rows.length > 8 && (
        <div className="border-b border-line p-4">
          <input className="field" type="search" placeholder="Find a guest by name or phone" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find a guest" />
        </div>
      )}
      <ul className="divide-y divide-line">
        {shown.map((r) => (
          <InvitationItem key={r.id} eventId={eventId} eventTitle={eventTitle} row={r} ceremonies={ceremonies} />
        ))}
        {!shown.length && <li className="p-6 text-center text-sm text-muted">No guest matches “{q}”.</li>}
      </ul>
    </>
  );
}

function InvitationItem({ eventId, eventTitle, row, ceremonies }: { eventId: string; eventTitle: string; row: InvitationRow; ceremonies: CeremonyOption[] }) {
  const [copied, setCopied] = useState(false);
  const [editState, editAction, editing] = useActionState<AddInvitesState, FormData>(setInvitationCeremonies.bind(null, eventId, row.id), {});
  const first = greetingName(row.name);
  const what = row.invitedTo ? `the ${row.invitedTo} for ${eventTitle}` : eventTitle;
  const message = `Hi ${first}, you're invited to ${what} on ${row.when}.${row.seats > 1 ? ` This invitation is for ${row.seats} people.` : ""} Please RSVP with your personal link: ${row.url}`;
  const wa = `https://wa.me/${row.waPhone ?? ""}?text=${encodeURIComponent(message)}`;
  const status = row.revoked
    ? { text: "Turned off", tone: "bg-red-50 text-danger" }
    : row.taken >= row.seats
      ? { text: row.seats > 1 ? `All ${row.seats} registered` : "Registered", tone: "bg-brand-soft text-brand-dark" }
      : row.taken > 0
        ? { text: `${row.taken} of ${row.seats} registered`, tone: "bg-gold-soft text-gold" }
        : { text: "Not registered yet", tone: "bg-ink/5 text-ink/60" };

  return (
    <li className="p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="break-words font-semibold">{row.name}</p>
          <p className="text-sm text-muted">
            {row.phone ?? "No phone"} · {row.seats === 1 ? "1 person" : `${row.seats} people`}
          </p>
          {row.invitedTo && <p className="text-sm font-medium text-gold">{row.invitedTo} only</p>}
        </div>
        <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ${status.tone}`}>{status.text}</span>
      </div>
      {!row.revoked && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
          <a className="btn-primary !px-3.5 !py-2 !text-sm" target="_blank" rel="noopener" href={wa}>Send on WhatsApp</a>
          <button
            type="button"
            className="btn-ghost !px-3.5 !py-2 !text-sm"
            onClick={async () => {
              await navigator.clipboard.writeText(row.url);
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            }}
          >
            {copied ? "Copied" : "Copy link"}
          </button>
          {ceremonies.length > 1 && (
            <details className="w-full sm:order-last">
              <summary className="tap cursor-pointer list-none text-sm font-semibold text-brand [&::-webkit-details-marker]:hidden">Change ceremonies</summary>
              <form
                className="mt-3 space-y-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  const data = new FormData(e.currentTarget);
                  startTransition(() => editAction(data));
                }}
              >
                <CeremonyChoice ceremonies={ceremonies} checked={(id) => !row.ceremonyIds || row.ceremonyIds.includes(id)} idPrefix={row.id} />
                <button className="btn-ghost !px-3.5 !py-2 !text-sm" disabled={editing}>{editing ? "Saving…" : "Save"}</button>
                {editState.error && <p className="text-sm text-danger" role="alert">{editState.error}</p>}
              </form>
            </details>
          )}
          <form action={revokeInvitation.bind(null, eventId, row.id)} className="ml-auto">
            <ConfirmButton
              message={`Turn off ${row.name}'s link? It stops working straight away. Anyone who already registered with it keeps their ticket.`}
              className="tap text-sm font-medium text-danger hover:underline"
            >
              Turn off
            </ConfirmButton>
          </form>
        </div>
      )}
    </li>
  );
}
