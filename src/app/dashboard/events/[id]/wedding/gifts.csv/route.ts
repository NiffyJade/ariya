import { NextResponse, type NextRequest } from "next/server";
import { cell, csvResponse, phoneCell } from "@/lib/csv";
import { findEventAccess } from "@/lib/workspace";

type Row = {
  giver_name: string;
  phone: string | null;
  email: string;
  amount_kobo: number;
  fee_kobo: number;
  message: string;
  show_message: boolean;
  anonymous: boolean;
  status: string;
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
    .from("gifts")
    .select("giver_name, phone, email, amount_kobo, fee_kobo, message, show_message, anonymous, status, created_at, paid_at")
    .eq("event_id", id)
    .eq("status", "paid")
    .order("created_at");
  const rows = (data ?? []) as Row[];

  const header = ["From", "Phone", "Email", "Paid (NGN)", "Fee (NGN)", "You receive (NGN)", "Message", "Shown on page", "Name hidden", "Status", "Sent", "Paid on"];
  const lines = rows.map((r) => [
    cell(r.giver_name),
    phoneCell(r.phone),
    cell(r.email),
    cell((r.amount_kobo / 100).toFixed(2)),
    cell((r.fee_kobo / 100).toFixed(2)),
    cell(((r.amount_kobo - r.fee_kobo) / 100).toFixed(2)),
    cell(r.message),
    cell(r.show_message ? "Yes" : "No"),
    cell(r.anonymous ? "Yes" : "No"),
    cell(r.status),
    cell(r.created_at),
    cell(r.paid_at ?? ""),
  ]);
  return csvResponse(`${event.slug}-gifts.csv`, header, lines);
}
