import { NextResponse, type NextRequest } from "next/server";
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
};

// Phones are stored as validated E.164 (database constraint), so they can't hold a formula.
// The cell ="+234…" (CSV-escaped) makes Excel keep the leading + instead of turning the
// number into 2.35E+12.
function phoneCell(e164: string) {
  return /^\+[1-9][0-9]{7,14}$/.test(e164) ? `"=""${e164}"""` : cell(e164);
}

function cell(value: unknown) {
  let s = value == null ? "" : String(value);
  // Stop spreadsheet formula injection from guest-entered text
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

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
    .select("full_name, phone, email, status, amount_kobo, answers, created_at, ticket_types(name), tickets(code, checked_in_at)")
    .eq("event_id", id)
    .order("created_at");
  const rows = (data ?? []) as unknown as Row[];

  const questionLabels = [...new Set(rows.flatMap((r) => Object.keys(r.answers ?? {})))];
  const header = ["Name", "Phone", "Email", "Ticket", "Code", "Status", "Amount (NGN)", "Checked in", "Registered", ...questionLabels];
  const lines = rows.map((r) =>
    [
      cell(r.full_name),
      phoneCell(r.phone),
      cell(r.email),
      cell(r.ticket_types?.name),
      cell(r.tickets?.code),
      cell(r.status),
      cell((r.amount_kobo / 100).toFixed(2)),
      cell(r.tickets?.checked_in_at ?? ""),
      cell(r.created_at),
      ...questionLabels.map((q) => cell(r.answers?.[q] ?? "")),
    ].join(","),
  );

  // BOM so Excel opens UTF-8 names (e.g. Ọlá, Chukwuemeka) correctly
  const csv = "﻿" + [header.map(cell).join(","), ...lines].join("\r\n");
  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${event.slug}-guests.csv"`,
    },
  });
}
