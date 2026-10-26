export type CheckinResult =
  | { ok: true; alreadyCheckedIn: boolean; checkedInAt: string; code: string; guest: { name: string; phone: string }; answers: Record<string, string> }
  | { ok: false; reason: "NOT_FOUND" | "FORBIDDEN" | "ERROR" };

// Accepts a ticket URL (from the QR), a raw token, or a short code like ARY-7K3P9Q
export function extractLookup(input: string) {
  const trimmed = input.trim();
  const fromUrl = trimmed.match(/\/t\/([a-f0-9]{36})/i);
  if (fromUrl) return fromUrl[1].toLowerCase();
  const code = trimmed.toUpperCase().replace(/\s+/g, "");
  if (/^[23456789A-HJ-NP-Z]{6}$/.test(code)) return `ARY-${code}`;
  return trimmed;
}

// Shape returned by the check_in / gate_check_in SQL functions
type CheckinRow = {
  ok: boolean;
  already_checked_in: boolean;
  checked_in_at: string;
  code: string;
  guest: { name: string; phone: string };
  answers: Record<string, string> | null;
};

export function toCheckinResult(data: unknown, opts: { maskPhone?: boolean } = {}): CheckinResult {
  const r = data as CheckinRow;
  if (!r?.ok) return { ok: false, reason: "NOT_FOUND" };
  return {
    ok: true,
    alreadyCheckedIn: r.already_checked_in,
    checkedInAt: r.checked_in_at,
    code: r.code,
    guest: { name: r.guest.name, phone: opts.maskPhone ? maskPhone(r.guest.phone) : r.guest.phone },
    answers: r.answers ?? {},
  };
}

// Volunteers need to recognise a guest, not collect their number: "••••4567"
export function maskPhone(e164: string) {
  return `••••${e164.slice(-4)}`;
}
