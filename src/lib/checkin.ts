// One definition shared by the server and the gate device (see offline-roster.ts)
export { extractLookup } from "./offline-roster";
export type { CheckinResult } from "./offline-roster";
import type { CheckinResult, Seat } from "./offline-roster";

// Shape returned by the check_in / gate_check_in SQL functions
type CheckinRow = {
  ok: boolean;
  reason?: string;
  ceremonies?: string[];
  already_checked_in: boolean;
  checked_in_at: string;
  code: string;
  guest: { name: string; phone: string };
  answers: Record<string, string> | null;
  seat?: Seat | null;
};

export function toCheckinResult(data: unknown, opts: { maskPhone?: boolean } = {}): CheckinResult {
  const r = data as CheckinRow;
  if (r?.reason === "WRONG_CEREMONY") return { ok: false, reason: "WRONG_CEREMONY", code: r.code, guest: { name: r.guest.name }, ceremonies: r.ceremonies ?? [] };
  if (!r?.ok) return { ok: false, reason: "NOT_FOUND" };
  return {
    ok: true,
    alreadyCheckedIn: r.already_checked_in,
    checkedInAt: r.checked_in_at,
    code: r.code,
    guest: { name: r.guest.name, phone: opts.maskPhone ? maskPhone(r.guest.phone) : r.guest.phone },
    answers: r.answers ?? {},
    seat: r.seat ?? null,
  };
}

// Volunteers need to recognise a guest, not collect their number: "••••4567"
export function maskPhone(e164: string) {
  return `••••${e164.slice(-4)}`;
}
