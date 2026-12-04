"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import {
  applySyncResults,
  checkInLocally,
  emptyState,
  loadState,
  mergeRoster,
  saveState,
  wipeRoster,
  type CheckinResult,
  type Conflict,
  type OfflineState,
  type RosterResponse,
  type SyncItem,
  type SyncResponse,
} from "@/lib/offline-roster";

export type OfflineDeps = {
  scope: string; // separates devices' data per event / gate link
  checkOnline: (input: string, force?: boolean) => Promise<CheckinResult>; // server check for tickets not on the device list
  fetchRoster: () => Promise<RosterResponse>;
  syncBatch: (items: SyncItem[]) => Promise<SyncResponse>;
};

export type OfflineSnapshot = {
  ready: boolean; // false until the browser has loaded the saved state (and during server render)
  reachable: boolean; // did the last server call work?
  syncing: boolean;
  queued: number; // scans waiting to reach the server
  rosterSize: number;
  rosterAt: string | null;
  conflicts: Conflict[]; // tickets another gate checked in first
  unknown: string[]; // scans the server didn't recognise
  revoked: boolean; // access was withdrawn (gate link turned off)
  storageOk: boolean; // false if the browser refused to save the list
};

const SERVER_SNAPSHOT: OfflineSnapshot = { ready: false, reachable: true, syncing: false, queued: 0, rosterSize: 0, rosterAt: null, conflicts: [], unknown: [], revoked: false, storageOk: true };
const SYNC_EVERY_MS = 15_000;
const REFRESH_EVERY_MS = 60_000;
const BATCH = 200;

const withTimeout = <T,>(p: Promise<T>, ms: number) =>
  Promise.race([p, new Promise<T>((_, reject) => setTimeout(() => reject(new Error("timeout")), ms))]);

// Holds the device's guest list and queued scans; syncs in the background. Lives outside React so
// timers and network callbacks never fight with rendering.
class OfflineCheckinStore {
  private state: OfflineState = emptyState();
  private snap: OfflineSnapshot = SERVER_SNAPSHOT;
  private listeners = new Set<() => void>();
  private timers: ReturnType<typeof setInterval>[] = [];
  private syncing = false;
  private reachable = typeof navigator === "undefined" ? true : navigator.onLine;
  private conflicts: Conflict[] = [];
  private unknown: string[] = [];
  private revoked = false;
  private storageOk = true;
  private storage: Storage | null = null;

  constructor(private deps: OfflineDeps) {
    if (typeof window !== "undefined") {
      try {
        this.storage = window.localStorage;
        this.state = loadState(this.storage, deps.scope);
      } catch {
        this.storageOk = false; // private mode: still works for this page's lifetime
      }
      this.snap = this.compute();
    }
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  getSnapshot = () => this.snap;
  getServerSnapshot = () => SERVER_SNAPSHOT;

  private compute(): OfflineSnapshot {
    return {
      ready: true,
      reachable: this.reachable,
      syncing: this.syncing,
      queued: this.state.queue.length,
      // Guests this list is for (multi-part events also carry everyone else, to recognise them at the wrong ceremony)
      rosterSize: this.state.roster.filter((e) => e.allowed !== false).length,
      rosterAt: this.state.rosterAt,
      conflicts: this.conflicts,
      unknown: this.unknown,
      revoked: this.revoked,
      storageOk: this.storageOk,
    };
  }

  private commit(next?: OfflineState) {
    if (next) {
      this.state = next;
      if (this.storage) this.storageOk = saveState(this.storage, this.deps.scope, next);
    }
    this.snap = this.compute();
    this.listeners.forEach((l) => l());
  }

  private setReachable(value: boolean) {
    if (this.reachable !== value) {
      this.reachable = value;
      this.commit();
    }
  }

  private handleForbidden() {
    this.revoked = true;
    this.commit(wipeRoster(this.state));
    // A multi-part event keeps one list per ceremony ("gate:<token>:<ceremony>"): access ends for all of them
    if (!this.storage) return;
    const family = this.deps.scope.split(":").slice(0, 2).join(":");
    try {
      const prefix = `ariya:offline:${family}`;
      const keys = Array.from({ length: this.storage.length }, (_, i) => this.storage!.key(i)).filter((k): k is string => !!k && k.startsWith(prefix));
      for (const key of keys) {
        const scope = key.slice("ariya:offline:".length);
        if (scope !== this.deps.scope) saveState(this.storage, scope, wipeRoster(loadState(this.storage, scope)));
      }
    } catch {
      // Storage unavailable: nothing more to wipe
    }
  }

  start() {
    const goOnline = () => {
      this.reachable = true;
      this.commit();
      void this.refreshRoster();
      void this.syncNow();
    };
    const goOffline = () => this.setReachable(false);
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    this.timers.push(setInterval(() => void this.syncNow(), SYNC_EVERY_MS), setInterval(() => void this.refreshRoster(), REFRESH_EVERY_MS));
    void this.refreshRoster().then(() => this.syncNow());
    return () => {
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
      this.timers.forEach(clearInterval);
      this.timers = [];
    };
  }

  async refreshRoster() {
    try {
      const res = await withTimeout(this.deps.fetchRoster(), 20_000);
      this.reachable = true;
      if (res.ok) {
        this.revoked = false;
        this.commit(mergeRoster(this.state, res.roster, new Date().toISOString()));
      } else if (res.reason === "FORBIDDEN") this.handleForbidden();
      else this.commit();
    } catch {
      this.setReachable(false);
    }
  }

  async syncNow() {
    if (this.syncing || this.state.queue.length === 0) return;
    this.syncing = true;
    this.commit();
    try {
      while (this.state.queue.length > 0) {
        const batch = this.state.queue.slice(0, BATCH);
        const res = await withTimeout(this.deps.syncBatch(batch.map((q) => ({ lookup: q.lookup, at: q.at, ...(q.force ? { force: true } : {}) }))), 30_000);
        this.reachable = true;
        if (!res.ok) {
          if (res.reason === "FORBIDDEN") this.handleForbidden();
          break;
        }
        const applied = applySyncResults(this.state, batch, res.results);
        this.conflicts = [...this.conflicts, ...applied.conflicts];
        this.unknown = [...this.unknown, ...applied.unknown];
        this.commit(applied.state);
      }
    } catch {
      this.reachable = false;
    } finally {
      this.syncing = false;
      this.commit();
    }
  }

  dismissNotices() {
    this.conflicts = [];
    this.unknown = [];
    this.commit();
  }

  // Local list first (instant, works offline); the server only for tickets the list doesn't have,
  // such as someone who registered after the list was last downloaded.
  async check(input: string, force = false): Promise<CheckinResult> {
    const local = checkInLocally(this.state, input, new Date().toISOString(), force);
    if (local.result) {
      this.commit(local.state);
      if (local.result.ok && !local.result.alreadyCheckedIn) void this.syncNow();
      return local.result;
    }
    try {
      const res = await withTimeout(this.deps.checkOnline(input, force), 8_000);
      this.reachable = true;
      if (!res.ok && res.reason === "FORBIDDEN") this.handleForbidden();
      else {
        this.commit();
        void this.refreshRoster(); // pick up the new guest and what the server just recorded
      }
      return res;
    } catch {
      this.setReachable(false);
      return { ok: false, reason: "NOT_ON_DEVICE" };
    }
  }
}

// One store per scanner; `deps` are server actions already bound to an event or gate link.
export function useOfflineCheckin(deps: OfflineDeps) {
  const [store] = useState(() => new OfflineCheckinStore(deps));
  useEffect(() => store.start(), [store]);
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getServerSnapshot);
  return { snapshot, check: (input: string, force = false) => store.check(input, force), dismissNotices: () => store.dismissNotices(), syncNow: () => store.syncNow() };
}
