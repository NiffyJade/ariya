import { NextResponse, type NextRequest } from "next/server";
import { cell, csvResponse, phoneCell } from "@/lib/csv";
import { findEventAccess } from "@/lib/workspace";

type Row = {
  full_name: string;
  phone: string;
  email: string;
  option_name: string;
  quantity: number;
  note: string;
  amount_kobo: number;
  fee_kobo: number;
  status: string;
  collected: boolean;
  created_at: string;
  paid_at: string | null;
};

export async function GET(_: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await findEventAccess(id);
  if (!access) return NextResponse.json({ error: "not found" }, { status: 404 });
  if (!access.canManage) return NextResponse.json({ error: "owners and admins only" }, { status: 403 });

  const { supabase } = access;
  const { data: event } = await supabase.from("events").select("slug").eq("id", id).single();
  if (!event) return NextResponse.json({ error: "not found" }, { status: 404 });
  const { data } = await supabase
    .from("aso_ebi_orders")
    .select("full_name, phone, email, option_name, quantity, note, amount_kobo, fee_kobo, status, collected, created_at, paid_at")
    .eq("event_id", id)
    .eq("status", "paid")
    .order("created_at");
  const rows = (data ?? []) as Row[];

  const header = ["Name", "Phone", "Email", "Aso-ebi", "Quantity", "Notes", "Paid (NGN)", "Fee (NGN)", "You receive (NGN)", "Status", "Collected", "Ordered", "Paid on"];
  const lines = rows.map((r) => [
    cell(r.full_name),
    phoneCell(r.phone),
    cell(r.email),
    cell(r.option_name),
    cell(r.quantity),
    cell(r.note),
    cell((r.amount_kobo / 100).toFixed(2)),
    cell((r.fee_kobo / 100).toFixed(2)),
    cell(((r.amount_kobo - r.fee_kobo) / 100).toFixed(2)),
    cell(r.status),
    cell(r.collected ? "Yes" : "No"),
    cell(r.created_at),
    cell(r.paid_at ?? ""),
  ]);
  return csvResponse(`${event.slug}-aso-ebi.csv`, header, lines);
}
