import { NextResponse } from "next/server";

// Phones are stored as validated E.164 (database constraint), so they can't hold a formula.
// The cell ="+234…" (CSV-escaped) makes Excel keep the leading + instead of turning the
// number into 2.35E+12.
export function phoneCell(e164: string | null) {
  if (!e164) return "";
  return /^\+[1-9][0-9]{7,14}$/.test(e164) ? `"=""${e164}"""` : cell(e164);
}

export function cell(value: unknown) {
  let s = value == null ? "" : String(value);
  // Stop spreadsheet formula injection from guest-entered text
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// BOM so Excel opens UTF-8 names (e.g. Ọlá, Chukwuemeka) correctly
export function csvResponse(filename: string, header: string[], lines: string[][]) {
  const csv = "﻿" + [header.map(cell).join(","), ...lines.map((l) => l.join(","))].join("\r\n");
  return new NextResponse(csv, {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${filename}"` },
  });
}
