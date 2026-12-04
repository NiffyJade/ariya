import { NextResponse, type NextRequest } from "next/server";
import { cell, csvResponse, phoneCell } from "@/lib/csv";
import { createClient } from "@/lib/supabase/server";
import { findEventAccess } from "@/lib/workspace";

type Row = {
  full_name: string;
  phone: string;
  email: string | null;
  status: string;
  amount_kobo: number;
  answers: Record<string, string>;
  created_at: string;
  ticket_types: { name: string } | null;
  tickets: { code: string; checked_in_at: string | null } | null;
  registration_ceremonies: { event_ceremonies: { name: string; starts_at: string } | null }[];
  seat_assignments: { seat_no: number; seating_tables: { name: string; event_ceremonies: { name: string } | null } | null }[];
};

export async function GET(_: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const access = await findEventAccess(id);
  if (!access) return NextResponse.json({ error: "not found" }, { status: 404 });
  if (!access.canManage) return NextResponse.json({ error: "owners and admins only" }, { status: 403 });

  // RLS returns nothing for events outside the caller's workspace
  const { data: event } = await supabase.from("events").select("slug").eq("id", id).single();
  if (!event) return NextResponse.json({ error: "not found" }, { status: 404 });

  const { data } = await supabase
    .from("registrations")
    .select("full_name, phone, email, status, amount_kobo, answers, created_at, ticket_types(name), tickets(code, checked_in_at), registration_ceremonies(event_ceremonies(name, starts_at)), seat_assignments(seat_no, seating_tables(name, event_ceremonies(name)))")
    .eq("event_id", id)
    .order("created_at");
  const rows = (data ?? []) as unknown as Row[];

  const questionLabels = [...new Set(rows.flatMap((r) => Object.keys(r.answers ?? {})))];
  const hasCeremonies = rows.some((r) => r.registration_ceremonies?.length);
  const ceremoniesOf = (r: Row) =>
    (r.registration_ceremonies ?? [])
      .map((rc) => rc.event_ceremonies)
      .filter((c): c is { name: string; starts_at: string } => !!c)
      .sort((a, b) => a.starts_at.localeCompare(b.starts_at))
      .map((c) => c.name)
      .join("; ");
  const hasSeating = rows.some((r) => r.seat_assignments?.length);
  const seatingOf = (r: Row) =>
    (r.seat_assignments ?? [])
      .filter((a) => a.seating_tables)
      .map((a) => `${a.seating_tables!.event_ceremonies ? `${a.seating_tables!.event_ceremonies.name}: ` : ""}${a.seating_tables!.name}, seat ${a.seat_no}`)
      .sort()
      .join("; ");
  const header = ["Name", "Phone", "Email", "Ticket", ...(hasCeremonies ? ["Ceremonies"] : []), ...(hasSeating ? ["Seating"] : []), "Code", "Status", "Amount (NGN)", "Checked in", "Registered", ...questionLabels];
  const lines = rows.map((r) =>
    [
      cell(r.full_name),
      phoneCell(r.phone),
      cell(r.email),
      cell(r.ticket_types?.name),
      ...(hasCeremonies ? [cell(ceremoniesOf(r))] : []),
      ...(hasSeating ? [cell(seatingOf(r))] : []),
      cell(r.tickets?.code),
      cell(r.status),
      cell((r.amount_kobo / 100).toFixed(2)),
      cell(r.tickets?.checked_in_at ?? ""),
      cell(r.created_at),
      ...questionLabels.map((q) => cell(r.answers?.[q] ?? "")),
    ],
  );

  return csvResponse(`${event.slug}-guests.csv`, header, lines);
}
