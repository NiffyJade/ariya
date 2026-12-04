import type { SupabaseClient } from "@supabase/supabase-js";

export const MAX_TABLE_SEATS = 50; // also a database constraint (0015_seating.sql)

export type SeatedGuest = { id: string; name: string; seat: number };
export type SeatingTable = { id: string; name: string; seats: number; sort: number; guests: SeatedGuest[] };
// `party` groups an invited guest with their plus-ones, so they can be seated together
export type UnseatedGuest = { id: string; name: string; ticket: string; party: string; partySize: number };

type PageResult = { data: unknown[] | null; error: { message: string } | null };

// The API returns at most 1,000 rows per request; a large wedding can have more guests than that
async function fetchAll<T>(page: (from: number, to: number) => PromiseLike<PageResult>): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await page(from, from + 999);
    if (error) throw new Error(error.message);
    rows.push(...((data ?? []) as T[]));
    if ((data?.length ?? 0) < 1000) return rows;
  }
}

type TableRow = { id: string; name: string; seats: number; sort: number };
type SeatRow = { table_id: string; seat_no: number; registration_id: string; registrations: { full_name: string } | null };
type RegRow = { id: string; full_name: string; invitation_id: string | null; ticket_types: { name: string } | null; registration_ceremonies: { ceremony_id: string }[] };

// The plan for one ceremony (or for the whole event when `ceremonyId` is null): its tables with who
// sits where, and the confirmed guests attending who have no seat yet
export async function loadSeating(client: SupabaseClient, eventId: string, ceremonyId: string | null) {
  const tables = await fetchAll<TableRow>((from, to) => {
    const q = client.from("seating_tables").select("id, name, seats, sort").eq("event_id", eventId);
    return (ceremonyId ? q.eq("ceremony_id", ceremonyId) : q.is("ceremony_id", null)).order("sort").order("created_at").order("id").range(from, to);
  });
  const seats = await fetchAll<SeatRow>((from, to) => {
    const q = client.from("seat_assignments").select("table_id, seat_no, registration_id, registrations(full_name), seating_tables!inner(event_id)").eq("seating_tables.event_id", eventId);
    return (ceremonyId ? q.eq("ceremony_id", ceremonyId) : q.is("ceremony_id", null)).order("table_id").order("seat_no").range(from, to);
  });
  const regs = await fetchAll<RegRow>((from, to) =>
    client
      .from("registrations")
      .select("id, full_name, invitation_id, ticket_types(name), registration_ceremonies(ceremony_id)")
      .eq("event_id", eventId)
      .eq("status", "confirmed")
      .order("created_at")
      .order("id")
      .range(from, to),
  );

  const attending = regs.filter((r) => !ceremonyId || r.registration_ceremonies.some((c) => c.ceremony_id === ceremonyId));
  const seatedIds = new Set(seats.map((s) => s.registration_id));
  const waiting = attending.filter((r) => !seatedIds.has(r.id));
  const partyKey = (r: RegRow) => r.invitation_id ?? r.id;
  const partySizes = new Map<string, number>();
  for (const r of waiting) partySizes.set(partyKey(r), (partySizes.get(partyKey(r)) ?? 0) + 1);
  // Keep parties next to each other, in the order the first of them registered
  const order = [...partySizes.keys()];
  const unseated: UnseatedGuest[] = waiting
    .map((r) => ({ id: r.id, name: r.full_name, ticket: r.ticket_types?.name ?? "", party: partyKey(r), partySize: partySizes.get(partyKey(r))! }))
    .sort((a, b) => order.indexOf(a.party) - order.indexOf(b.party));

  const plan: SeatingTable[] = tables.map((t) => ({
    ...t,
    guests: seats.filter((s) => s.table_id === t.id).map((s) => ({ id: s.registration_id, name: s.registrations?.full_name ?? "Guest", seat: s.seat_no })),
  }));
  return { tables: plan, unseated, attending: attending.length };
}
