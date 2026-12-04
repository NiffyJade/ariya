// Unit tests for src/lib/offline-roster.ts (no browser needed). Usage: npm run test:offline
import {
  applySyncResults,
  checkInLocally,
  emptyState,
  extractLookup,
  loadState,
  mergeRoster,
  saveState,
  wipeRoster,
} from "../src/lib/offline-roster.ts";

let passed = 0;
const failures = [];
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ok   ${name}`);
  } catch (err) {
    failures.push(name);
    console.log(`  FAIL ${name}\n       ${err.message}`);
  }
}
function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const T1 = "a".repeat(36);
const T2 = "b".repeat(36);
const T3 = "c".repeat(36);
const roster = [
  { code: "ARY-AAAAAA", token: T1, name: "Ada Eze", phone: "••••0001", type: "Regular", answers: { Transport: "Yes" }, checked_in_at: null },
  { code: "ARY-BBBBBB", token: T2, name: "Bola Lawal", phone: "••••0002", type: "VIP", answers: {}, checked_in_at: null },
  { code: "ARY-CCCCCC", token: T3, name: "Chidi Nwosu", phone: "••••0003", type: "Regular", answers: {}, checked_in_at: "2026-10-26T10:00:00.000Z" },
];
const fresh = () => ({ roster: structuredClone(roster), rosterAt: "2026-10-26T09:00:00.000Z", queue: [] });
const NOW = "2026-10-26T12:00:00.000Z";

test("lookup understands QR URLs, tokens, full codes, bare codes and sloppy typing", () => {
  assert(extractLookup(`https://ariya-pied.vercel.app/t/${T1}?welcome=1`) === T1, "url");
  assert(extractLookup(T1) === T1, "token");
  assert(extractLookup("  ary-aaaaaa ") === "ary-aaaaaa", "lowercase code is matched case-insensitively later");
  assert(extractLookup("aaaaaa") === "aaaaaa" || extractLookup("aaaaaa") === "ARY-AAAAAA", "bare code");
  assert(extractLookup("a a a a a a ".replace(/a/g, "7")) === "ARY-777777", "spaces inside a bare code are ignored");
});

test("a QR scan, a typed code and a lowercase code all find the same guest", () => {
  for (const input of [`https://x.app/t/${T1}`, T1, "ARY-AAAAAA", "ary-aaaaaa"]) {
    const { result } = checkInLocally(fresh(), input, NOW);
    assert(result?.ok && result.guest.name === "Ada Eze" && !result.alreadyCheckedIn, `failed for ${input}`);
  }
});

test("checking in offline queues the scan with its device timestamp and marks the guest in", () => {
  const { state, result } = checkInLocally(fresh(), "ARY-AAAAAA", NOW);
  assert(result.ok && result.checkedInAt === NOW && result.onDevice === true && result.answers.Transport === "Yes", JSON.stringify(result));
  assert(state.queue.length === 1 && state.queue[0].lookup === T1 && state.queue[0].at === NOW, JSON.stringify(state.queue));
  assert(state.roster.find((e) => e.token === T1).checked_in_at === NOW, "roster not updated");
});

test("scanning the same ticket twice offline is flagged and queued only once", () => {
  const first = checkInLocally(fresh(), "ARY-AAAAAA", NOW);
  const second = checkInLocally(first.state, T1, "2026-10-26T12:00:30.000Z");
  assert(second.result.ok && second.result.alreadyCheckedIn && second.result.checkedInAt === NOW, JSON.stringify(second.result));
  assert(second.state.queue.length === 1, "duplicate scan was queued twice");
});

test("a guest already checked in when the list was downloaded is flagged, not queued", () => {
  const { state, result } = checkInLocally(fresh(), "ARY-CCCCCC", NOW);
  assert(result.ok && result.alreadyCheckedIn && result.checkedInAt === "2026-10-26T10:00:00.000Z" && state.queue.length === 0, JSON.stringify(result));
});

test("an unknown ticket returns null so the caller can ask the server or explain", () => {
  const { state, result } = checkInLocally(fresh(), "ARY-ZZZZZZ", NOW);
  assert(result === null && state.queue.length === 0, "should not match or queue");
  assert(checkInLocally(emptyState(), "ARY-AAAAAA", NOW).result === null, "an empty device list matches nothing");
});

test("refreshing the list keeps unsynced scans checked in (no un-checking)", () => {
  const scanned = checkInLocally(fresh(), "ARY-AAAAAA", NOW).state;
  const merged = mergeRoster(scanned, structuredClone(roster), "2026-10-26T12:05:00.000Z");
  assert(merged.roster.find((e) => e.token === T1).checked_in_at === NOW, "local scan was lost on refresh");
  assert(merged.rosterAt === "2026-10-26T12:05:00.000Z" && merged.queue.length === 1, "queue or timestamp changed");
});

test("refreshing adopts check-ins made at other gates, and picks up new guests", () => {
  const other = structuredClone(roster);
  other[1].checked_in_at = "2026-10-26T11:30:00.000Z";
  other.push({ code: "ARY-DDDDDD", token: "d".repeat(36), name: "Late Registrant", phone: "••••0004", type: "Regular", answers: {}, checked_in_at: null });
  const merged = mergeRoster(fresh(), other, NOW);
  assert(checkInLocally(merged, "ARY-BBBBBB", NOW).result.alreadyCheckedIn, "other gate's check-in not adopted");
  assert(checkInLocally(merged, "ARY-DDDDDD", NOW).result.ok, "new guest not found");
});

test("sync success empties the queue", () => {
  const scanned = checkInLocally(checkInLocally(fresh(), "ARY-AAAAAA", NOW).state, "ARY-BBBBBB", NOW).state;
  const sent = scanned.queue;
  const { state, conflicts, unknown } = applySyncResults(scanned, sent, [
    { lookup: T1, status: "CHECKED_IN", code: "ARY-AAAAAA", checked_in_at: NOW },
    { lookup: T2, status: "CHECKED_IN", code: "ARY-BBBBBB", checked_in_at: NOW },
  ]);
  assert(state.queue.length === 0 && conflicts.length === 0 && unknown.length === 0, JSON.stringify({ state: state.queue, conflicts, unknown }));
});

test("a ticket another gate checked in first is reported as a conflict, with the winner's time kept", () => {
  const scanned = checkInLocally(fresh(), "ARY-AAAAAA", NOW).state;
  const theirs = "2026-10-26T11:58:00.000Z";
  const { state, conflicts } = applySyncResults(scanned, scanned.queue, [{ lookup: T1, status: "ALREADY", code: "ARY-AAAAAA", checked_in_at: theirs }]);
  assert(conflicts.length === 1 && conflicts[0].name === "Ada Eze" && conflicts[0].checkedInAt === theirs, JSON.stringify(conflicts));
  assert(state.queue.length === 0 && state.roster.find((e) => e.token === T1).checked_in_at === theirs, "winner's time not adopted");
});

test("a retry after a lost reply (same time) is not a conflict", () => {
  const scanned = checkInLocally(fresh(), "ARY-AAAAAA", NOW).state;
  const { conflicts, state } = applySyncResults(scanned, scanned.queue, [{ lookup: T1, status: "ALREADY", code: "ARY-AAAAAA", checked_in_at: "2026-10-26T12:00:01.000Z" }]);
  assert(conflicts.length === 0 && state.queue.length === 0, JSON.stringify(conflicts));
});

test("scans made while a sync was in flight stay queued", () => {
  const first = checkInLocally(fresh(), "ARY-AAAAAA", NOW).state;
  const inFlight = first.queue;
  const during = checkInLocally(first, "ARY-BBBBBB", "2026-10-26T12:00:05.000Z").state;
  const { state } = applySyncResults(during, inFlight, [{ lookup: T1, status: "CHECKED_IN", code: "ARY-AAAAAA", checked_in_at: NOW }]);
  assert(state.queue.length === 1 && state.queue[0].lookup === T2, JSON.stringify(state.queue));
});

test("tickets the server doesn't recognise are reported", () => {
  const scanned = checkInLocally(fresh(), "ARY-AAAAAA", NOW).state;
  const { unknown } = applySyncResults(scanned, scanned.queue, [{ lookup: T1, status: "NOT_FOUND", code: null, checked_in_at: null }]);
  assert(unknown.join() === "ARY-AAAAAA", JSON.stringify(unknown));
});

test("the state survives a page reload (storage round trip) including the queue", () => {
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  const scanned = checkInLocally(fresh(), "ARY-AAAAAA", NOW).state;
  assert(saveState(storage, "gate:abc", scanned), "save failed");
  const back = loadState(storage, "gate:abc");
  assert(back.queue.length === 1 && back.roster.length === 3 && back.rosterAt === scanned.rosterAt, "state changed in storage");
  assert(loadState(storage, "gate:other").roster.length === 0, "scopes must be separate");
});

test("storage failures and corrupt data never throw", () => {
  const broken = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("quota"); }, removeItem: () => {} };
  assert(saveState(broken, "x", fresh()) === false, "save should report failure");
  assert(loadState(broken, "x").roster.length === 0, "load should return empty state");
  const junk = { getItem: () => "{not json", setItem() {}, removeItem() {} };
  assert(loadState(junk, "x").queue.length === 0, "corrupt data");
  const wrongShape = { getItem: () => JSON.stringify({ roster: "no" }), setItem() {}, removeItem() {} };
  assert(loadState(wrongShape, "x").roster.length === 0, "wrong shape");
});

test("revoking access wipes the guest list but keeps unsynced scans", () => {
  const scanned = checkInLocally(fresh(), "ARY-AAAAAA", NOW).state;
  const wiped = wipeRoster(scanned);
  assert(wiped.roster.length === 0 && wiped.rosterAt === null && wiped.queue.length === 1, JSON.stringify(wiped).slice(0, 200));
});

// Multi-part events: the list for a ceremony carries everyone, marked with whether they chose it
const ceremonyState = () => ({
  roster: [
    { ...structuredClone(roster[0]), allowed: true, ceremonies: ["Reception"] },
    { ...structuredClone(roster[1]), allowed: false, ceremonies: ["Traditional wedding"] },
  ],
  rosterAt: "2026-10-26T09:00:00.000Z",
  queue: [],
});

test("a guest who didn't choose this ceremony is turned away offline, with what they chose", () => {
  const { state, result } = checkInLocally(ceremonyState(), "ARY-BBBBBB", NOW);
  assert(result && !result.ok && result.reason === "WRONG_CEREMONY", JSON.stringify(result));
  assert(result.guest.name === "Bola Lawal" && result.ceremonies[0] === "Traditional wedding", JSON.stringify(result));
  assert(state.queue.length === 0, "a refused guest was queued");
});

test("letting a guest in anyway checks them in offline and queues the override", () => {
  const { state, result } = checkInLocally(ceremonyState(), "ARY-BBBBBB", NOW, true);
  assert(result?.ok && !result.alreadyCheckedIn, JSON.stringify(result));
  assert(state.queue.length === 1 && state.queue[0].force === true, JSON.stringify(state.queue));
  const again = checkInLocally(state, "ARY-BBBBBB", NOW);
  assert(again.result?.ok && again.result.alreadyCheckedIn, "a guest let in anyway was refused on a second scan");
});

test("guests who chose the ceremony are not queued as overrides", () => {
  const { state } = checkInLocally(ceremonyState(), "ARY-AAAAAA", NOW);
  assert(state.queue.length === 1 && !state.queue[0].force, JSON.stringify(state.queue));
});

test("a fresh list doesn't undo an override that hasn't synced yet", () => {
  const forced = checkInLocally(ceremonyState(), "ARY-BBBBBB", NOW, true).state;
  const merged = mergeRoster(forced, ceremonyState().roster, NOW);
  const bola = merged.roster.find((e) => e.code === "ARY-BBBBBB");
  assert(bola.checked_in_at === NOW && bola.allowed === true, JSON.stringify(bola));
});

test("a seat on the downloaded list is shown when checking in offline", () => {
  const state = fresh();
  state.roster[0].seat = { table: "Table 4", seat: 7 };
  const seated = checkInLocally(state, "ARY-AAAAAA", NOW).result;
  assert(seated?.ok && seated.seat?.table === "Table 4" && seated.seat.seat === 7, JSON.stringify(seated));
  const unseated = checkInLocally(state, "ARY-BBBBBB", NOW).result;
  assert(unseated?.ok && unseated.seat === null, JSON.stringify(unseated));
});

console.log(`\n${passed} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
