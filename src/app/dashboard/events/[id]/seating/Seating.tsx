"use client";

import { startTransition, useActionState, useMemo, useRef, useState, useTransition } from "react";
import { ConfirmButton } from "@/components/ConfirmButton";
import { MAX_TABLE_SEATS, type SeatingTable, type UnseatedGuest } from "@/lib/seating";
import { addTables, autoSeat, changeSeat, deleteTable, moveTablesToCeremony, seatGuests, unseatGuest, updateTable, type SeatingState } from "./actions";

const Message = ({ state }: { state: SeatingState }) => (
  <>
    {state.error && <p className="text-sm text-danger" role="alert">{state.error}</p>}
    {state.message && !state.error && <p className="text-sm font-medium text-brand-dark" role="status">{state.message}</p>}
  </>
);

export function AddTablesForm({ eventId, ceremonyId }: { eventId: string; ceremonyId: string | null }) {
  const [state, action, pending] = useActionState<SeatingState, FormData>(addTables.bind(null, eventId, ceremonyId), {});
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
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-[1fr_7rem_7rem]">
        <div className="col-span-2 sm:col-span-1">
          <label className="label" htmlFor="table-name">Name</label>
          <input className="field" id="table-name" name="name" defaultValue="Table" maxLength={40} />
        </div>
        <div>
          <label className="label" htmlFor="table-count">How many</label>
          <input className="field" id="table-count" name="count" type="number" inputMode="numeric" min={1} max={100} defaultValue={1} />
        </div>
        <div>
          <label className="label" htmlFor="table-seats">Seats each</label>
          <input className="field" id="table-seats" name="seats" type="number" inputMode="numeric" min={1} max={MAX_TABLE_SEATS} defaultValue={10} required />
        </div>
      </div>
      <p className="text-sm text-muted">“Table” with 10 makes Table 1 to Table 10. For a special table, give it a name such as “Bride&apos;s family”.</p>
      <button className="btn-primary" disabled={pending}>{pending ? "Adding…" : "Add tables"}</button>
      <Message state={state} />
    </form>
  );
}

export function Unseated({ eventId, ceremonyId, guests, tables }: { eventId: string; ceremonyId: string | null; guests: UnseatedGuest[]; tables: SeatingTable[] }) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [tableId, setTableId] = useState("");
  const [q, setQ] = useState("");
  const [state, setState] = useState<SeatingState>({});
  const [pending, start] = useTransition();

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return needle ? guests.filter((g) => g.name.toLowerCase().includes(needle)) : guests;
  }, [q, guests]);
  // Guests who have since been seated drop out of the selection
  const selected = guests.filter((g) => picked.has(g.id));

  const toggle = (ids: string[], on: boolean) =>
    setPicked((prev) => {
      const next = new Set(prev);
      for (const id of ids) if (on) next.add(id); else next.delete(id);
      return next;
    });

  if (!guests.length) return <p className="p-6 text-center text-sm text-muted">Everyone confirmed has a seat.</p>;

  return (
    <div>
      <div className="space-y-3 border-b border-line p-4">
        {tables.length > 0 && (
          <>
            <button type="button" className="btn-ghost w-full sm:w-auto" disabled={pending} onClick={() => start(async () => setState(await autoSeat(eventId, ceremonyId)))}>
              Seat everyone automatically
            </button>
            <p className="text-sm text-muted">Keeps each invited guest with their plus-ones. Or tick guests below and choose a table.</p>
          </>
        )}
        {guests.length > 8 && <input className="field" type="search" placeholder="Find a guest" aria-label="Find a guest" value={q} onChange={(e) => setQ(e.target.value)} />}
        <Message state={state} />
      </div>
      <ul className="max-h-96 divide-y divide-line overflow-y-auto">
        {shown.map((g, i) => {
          const firstOfParty = g.partySize > 1 && shown[i - 1]?.party !== g.party;
          return (
            <li key={g.id}>
              {firstOfParty && (
                <div className="flex items-center justify-between gap-3 bg-canvas px-4 py-1.5 text-xs font-semibold text-muted">
                  <span>Party of {g.partySize}</span>
                  <button type="button" className="tap font-semibold text-brand" onClick={() => toggle(guests.filter((x) => x.party === g.party).map((x) => x.id), true)}>Select all {g.partySize}</button>
                </div>
              )}
              <label className="flex cursor-pointer items-center gap-3 px-4 py-3 has-[:checked]:bg-brand-soft">
                <input type="checkbox" checked={picked.has(g.id)} onChange={(e) => toggle([g.id], e.target.checked)} />
                <span className="min-w-0 flex-1 break-words font-medium">{g.name}</span>
                <span className="shrink-0 text-sm text-muted">{g.ticket}</span>
              </label>
            </li>
          );
        })}
        {!shown.length && <li className="p-6 text-center text-sm text-muted">No guest matches “{q}”.</li>}
      </ul>
      {tables.length > 0 && (
        <div className="flex flex-col gap-2 border-t border-line p-4 sm:flex-row">
          <select className="field" aria-label="Table" value={tableId} onChange={(e) => setTableId(e.target.value)}>
            <option value="">Choose a table…</option>
            {tables.map((t) => {
              const free = t.seats - t.guests.length;
              return <option key={t.id} value={t.id} disabled={free === 0}>{t.name} ({free === 0 ? "full" : `${free} free`})</option>;
            })}
          </select>
          <button
            type="button"
            className="btn-primary shrink-0"
            disabled={pending || !selected.length || !tableId}
            onClick={() =>
              start(async () => {
                const res = await seatGuests(eventId, tableId, selected.map((g) => g.id));
                setState(res);
                if (!res.error) setPicked(new Set());
              })
            }
          >
            {pending ? "Seating…" : selected.length ? `Seat ${selected.length} ${selected.length === 1 ? "guest" : "guests"}` : "Seat guests"}
          </button>
        </div>
      )}
    </div>
  );
}

export function TableCard({ eventId, table, canManage }: { eventId: string; table: SeatingTable; canManage: boolean }) {
  const [state, setState] = useState<SeatingState>({});
  const [pending, start] = useTransition();
  const [editState, editAction, saving] = useActionState<SeatingState, FormData>(updateTable.bind(null, eventId, table.id), {});
  const free = table.seats - table.guests.length;

  return (
    <section className="card overflow-hidden" data-table={table.name}>
      <div className="flex items-baseline justify-between gap-3 border-b border-line p-4">
        <h3 className="min-w-0 break-words font-semibold">{table.name}</h3>
        <span className={`shrink-0 text-sm ${free === 0 ? "font-semibold text-brand" : "text-muted"}`}>{table.guests.length} of {table.seats}{free === 0 ? " · full" : ""}</span>
      </div>
      {table.guests.length === 0 ? (
        <p className="p-4 text-sm text-muted">Nobody here yet.</p>
      ) : (
        <ul className="divide-y divide-line">
          {table.guests.map((g) => (
            <li key={g.id} className="flex items-center gap-3 px-4 py-2">
              {canManage ? (
                <select
                  className="field !w-24 shrink-0 !px-2 !py-2"
                  aria-label={`Seat for ${g.name}`}
                  value={g.seat}
                  disabled={pending}
                  onChange={(e) => {
                    const seat = Number(e.target.value);
                    start(async () => setState(await changeSeat(eventId, table.id, g.id, seat)));
                  }}
                >
                  {Array.from({ length: table.seats }, (_, i) => i + 1).map((n) => <option key={n} value={n}>Seat {n}</option>)}
                </select>
              ) : (
                <span className="w-16 shrink-0 text-sm font-semibold text-muted">Seat {g.seat}</span>
              )}
              <span className="min-w-0 flex-1 break-words">{g.name}</span>
              {canManage && (
                <button type="button" className="tap shrink-0 text-sm font-medium text-danger hover:underline" disabled={pending} aria-label={`Remove ${g.name} from ${table.name}`} onClick={() => start(async () => setState(await unseatGuest(eventId, table.id, g.id)))}>
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {state.error && <p className="px-4 pb-3 text-sm text-danger" role="alert">{state.error}</p>}
      {canManage && (
        <div className="flex items-start justify-between gap-3 border-t border-line p-4">
          <details className="min-w-0 flex-1">
            <summary className="tap cursor-pointer list-none text-sm font-semibold text-brand [&::-webkit-details-marker]:hidden">Edit table</summary>
            <form
              className="mt-3 space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                const data = new FormData(e.currentTarget);
                startTransition(() => editAction(data));
              }}
            >
              <div className="grid grid-cols-[1fr_6rem] gap-2">
                <input className="field" name="name" defaultValue={table.name} maxLength={40} required aria-label="Table name" />
                <input className="field" name="seats" type="number" inputMode="numeric" min={1} max={MAX_TABLE_SEATS} defaultValue={table.seats} required aria-label="Seats" />
              </div>
              <button className="btn-ghost !px-3.5 !py-2 !text-sm" disabled={saving}>{saving ? "Saving…" : "Save"}</button>
              <Message state={editState} />
            </form>
          </details>
          <form action={deleteTable.bind(null, eventId, table.id)}>
            <ConfirmButton message={`Delete ${table.name}? Its ${table.guests.length} seated ${table.guests.length === 1 ? "guest" : "guests"} will need a new seat.`} className="tap text-sm font-medium text-danger hover:underline">
              Delete
            </ConfirmButton>
          </form>
        </div>
      )}
    </section>
  );
}

export function MoveOldTables({ eventId, ceremonyId, ceremonyName, count }: { eventId: string; ceremonyId: string; ceremonyName: string; count: number }) {
  const [state, setState] = useState<SeatingState>({});
  const [pending, start] = useTransition();
  return (
    <div className="mt-6 rounded-2xl bg-amber-50 p-4 text-sm text-amber-900">
      <p>
        <strong>{count} {count === 1 ? "table was" : "tables were"}</strong> set up before this event had ceremonies. Until you move {count === 1 ? "it" : "them"}, those seats show for every ceremony without its own plan.
      </p>
      <button type="button" className="btn-ghost mt-3 !py-2 !text-sm" disabled={pending} onClick={() => start(async () => setState(await moveTablesToCeremony(eventId, ceremonyId)))}>
        {pending ? "Moving…" : `Move to ${ceremonyName}`}
      </button>
      {state.error && <p className="mt-2 text-danger" role="alert">{state.error}</p>}
    </div>
  );
}
