// Offline check-in logic that runs on the gate device. Pure functions over a plain state object, so
// it can be tested without a browser (scripts: npm run test:offline) and has no imports on purpose.

// Where a guest sits, when the host has made a seating plan
export type Seat = { table: string; seat: number };

export type RosterEntry = {
  code: string;
  token: string;
  name: string;
  phone: string; // masked ("••••1234") on gate links
  type: string;
  answers: Record<string, string>;
  checked_in_at: string | null;
  // Multi-part events: whether the guest chose the ceremony this list is for, and which they did choose
  allowed?: boolean;
  ceremonies?: string[];
  seat?: Seat | null;
};

// One scan waiting to be sent. `lookup` is always the ticket token (unambiguous).
// `force` marks a guest let in to a ceremony they didn't choose.
export type QueueItem = { lookup: string; at: string; code: string; name: string; force?: boolean };

export type OfflineState = { roster: RosterEntry[]; rosterAt: string | null; queue: QueueItem[] };

export type CheckinResult =
  | { ok: true; alreadyCheckedIn: boolean; checkedInAt: string; code: string; guest: { name: string; phone: string }; answers: Record<string, string>; seat?: Seat | null; onDevice?: boolean }
  | { ok: false; reason: "NOT_FOUND" | "FORBIDDEN" | "ERROR" | "NOT_ON_DEVICE" }
  // Multi-part events: a real ticket, but the guest didn't choose the ceremony this gate is scanning for
  | { ok: false; reason: "WRONG_CEREMONY"; code: string; guest: { name: string }; ceremonies: string[] };

export type SyncStatus = "CHECKED_IN" | "ALREADY" | "NOT_FOUND";
export type SyncResult = { lookup: string; status: SyncStatus; code: string | null; checked_in_at: string | null };

// What the server actions return to a gate device
export type RosterResponse = { ok: true; roster: RosterEntry[] } | { ok: false; reason: "FORBIDDEN" | "ERROR" };
export type SyncResponse = { ok: true; results: SyncResult[] } | { ok: false; reason: "FORBIDDEN" | "ERROR" };
export type SyncItem = { lookup: string; at: string; force?: boolean };

export const emptyState = (): OfflineState => ({ roster: [], rosterAt: null, queue: [] });

// Accepts a ticket URL (from the QR), a raw token, or a short code like ARY-7K3P9Q or just 7K3P9Q
export function extractLookup(input: string) {
  const trimmed = input.trim();
  const fromUrl = trimmed.match(/\/t\/([a-f0-9]{36})/i);
  if (fromUrl) return fromUrl[1].toLowerCase();
  const code = trimmed.toUpperCase().replace(/\s+/g, "");
  if (/^[23456789A-HJ-NP-Z]{6}$/.test(code)) return `ARY-${code}`;
  return trimmed;
}

function findEntry(roster: RosterEntry[], lookup: string) {
  const upper = lookup.toUpperCase();
  return roster.find((e) => e.token === lookup || e.code === upper);
}

const toOk = (e: RosterEntry, at: string, already: boolean): CheckinResult => ({
  ok: true,
  alreadyCheckedIn: already,
  checkedInAt: at,
  code: e.code,
  guest: { name: e.name, phone: e.phone },
  answers: e.answers ?? {},
  seat: e.seat ?? null,
  onDevice: true,
});

// Check a guest in against the downloaded list. Returns the new state and what to show.
// `null` means "not on this device's list": the caller should ask the server if it can.
// A guest who didn't choose this ceremony is turned away unless `force` (the gate let them in anyway).
export function checkInLocally(state: OfflineState, input: string, nowIso: string, force = false): { state: OfflineState; result: CheckinResult | null } {
  const entry = findEntry(state.roster, extractLookup(input));
  if (!entry) return { state, result: null };
  const notChosen = entry.allowed === false;
  if (notChosen && !force) {
    return { state, result: { ok: false, reason: "WRONG_CEREMONY", code: entry.code, guest: { name: entry.name }, ceremonies: entry.ceremonies ?? [] } };
  }
  if (entry.checked_in_at) return { state, result: toOk(entry, entry.checked_in_at, true) };
  const roster = state.roster.map((e) => (e === entry ? { ...e, checked_in_at: nowIso, allowed: true } : e));
  const queue = [...state.queue, { lookup: entry.token, at: nowIso, code: entry.code, name: entry.name, ...(notChosen ? { force: true } : {}) }];
  return { state: { ...state, roster, queue }, result: toOk(entry, nowIso, false) };
}

// A freshly downloaded list must not "un-check" scans that haven't reached the server yet.
export function mergeRoster(state: OfflineState, fresh: RosterEntry[], nowIso: string): OfflineState {
  const pending = new Map(state.queue.map((q) => [q.lookup, q.at]));
  const roster = fresh.map((e) => (!e.checked_in_at && pending.has(e.token) ? { ...e, checked_in_at: pending.get(e.token)!, allowed: true } : e));
  return { ...state, roster, rosterAt: nowIso };
}

export type Conflict = { code: string; name: string; checkedInAt: string };

// After a sync: drop what was sent, adopt the server's check-in times, and report tickets that
// someone else had already checked in (a different time from our scan means another gate got there first).
export function applySyncResults(state: OfflineState, sent: QueueItem[], results: SyncResult[]): { state: OfflineState; conflicts: Conflict[]; unknown: string[] } {
  const sentKeys = new Set(sent.map((q) => `${q.lookup}|${q.at}`));
  const byLookup = new Map(results.map((r) => [r.lookup, r]));
  const conflicts: Conflict[] = [];
  const unknown: string[] = [];
  let roster = state.roster;
  for (const item of sent) {
    const r = byLookup.get(item.lookup);
    if (!r) continue;
    if (r.status === "NOT_FOUND") unknown.push(item.code);
    if (r.status === "ALREADY" && r.checked_in_at) {
      // Same moment (within 2s) means our own earlier attempt got through and only the reply was lost
      const other = Math.abs(new Date(r.checked_in_at).getTime() - new Date(item.at).getTime()) > 2000;
      if (other) conflicts.push({ code: item.code, name: item.name, checkedInAt: r.checked_in_at });
      roster = roster.map((e) => (e.token === item.lookup ? { ...e, checked_in_at: r.checked_in_at } : e));
    }
  }
  const queue = state.queue.filter((q) => !sentKeys.has(`${q.lookup}|${q.at}`));
  return { state: { ...state, roster, queue }, conflicts, unknown };
}

// Storage is injected (localStorage in the browser, a Map in tests). Never throws: private modes and
// full disks must not break check-in.
export type KeyValueStorage = { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void };
const KEY = (scope: string) => `ariya:offline:${scope}`;

export function loadState(storage: KeyValueStorage, scope: string): OfflineState {
  try {
    const raw = storage.getItem(KEY(scope));
    if (!raw) return emptyState();
    const parsed = JSON.parse(raw) as Partial<OfflineState>;
    if (!Array.isArray(parsed.roster) || !Array.isArray(parsed.queue)) return emptyState();
    return { roster: parsed.roster, rosterAt: parsed.rosterAt ?? null, queue: parsed.queue };
  } catch {
    return emptyState();
  }
}

export function saveState(storage: KeyValueStorage, scope: string, state: OfflineState): boolean {
  try {
    storage.setItem(KEY(scope), JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

// When access is withdrawn (gate link turned off) the guest list must not linger on the device,
// but scans that haven't synced are kept so nothing is silently lost.
export function wipeRoster(state: OfflineState): OfflineState {
  return { roster: [], rosterAt: null, queue: state.queue };
}
