"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, useTransition } from "react";
import { formatEventDate, formatPhone } from "@/lib/format";
import { useOfflineCheckin, type OfflineDeps, type OfflineSnapshot } from "@/lib/offline-checkin-store";
import type { CheckinResult } from "@/lib/offline-roster";

// Minimal typing for the Barcode Detection API (Chrome on Android, Edge, recent Safari)
type Detector = { detect: (source: CanvasImageSource) => Promise<{ rawValue: string }[]> };
declare global {
  interface Window {
    BarcodeDetector?: new (opts: { formats: string[] }) => Detector;
  }
}

const clock = (iso: string) => formatEventDate(iso, { weekday: undefined, year: undefined, month: undefined, day: undefined });

// `deps` are server actions already bound to an event (organizer login) or a gate link. The scanner
// keeps working without signal: it downloads the guest list while online, checks guests in against it
// when offline, and syncs the queue later.
export function Scanner({ deps }: { deps: OfflineDeps }) {
  const { snapshot, check, dismissNotices } = useOfflineCheckin(deps);
  const videoRef = useRef<HTMLVideoElement>(null);
  const lastScan = useRef<{ value: string; at: number }>({ value: "", at: 0 });
  const [cameraOn, setCameraOn] = useState(false);
  const [result, setResult] = useState<CheckinResult | null>(null);
  const lastInput = useRef(""); // what was scanned last, for "Let in anyway"
  const [manual, setManual] = useState("");
  const [pending, startTransition] = useTransition();

  // null during server render, then whether this browser can decode QR codes natively
  const supported = useSyncExternalStore<boolean | null>(
    () => () => {},
    () => "BarcodeDetector" in window,
    () => null,
  );

  // Lets the scanner page itself reload with no signal (production only: it would serve stale code in dev)
  useEffect(() => {
    if (process.env.NODE_ENV === "production" && "serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
  }, []);

  const submit = useCallback(
    (value: string, force = false) => {
      lastInput.current = value;
      startTransition(async () => {
        const res = await check(value, force);
        setResult(res);
        if ("vibrate" in navigator) navigator.vibrate(res.ok && !res.alreadyCheckedIn ? 80 : [60, 60, 60]);
      });
    },
    [check],
  );

  useEffect(() => {
    if (!cameraOn || !window.BarcodeDetector) return;
    let stream: MediaStream | null = null;
    let raf = 0;
    let stopped = false;
    const detector = new window.BarcodeDetector({ formats: ["qr_code"] });

    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        if (!videoRef.current || stopped) return;
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        const tick = async () => {
          if (stopped || !videoRef.current) return;
          try {
            const codes = await detector.detect(videoRef.current);
            const value = codes[0]?.rawValue;
            const now = Date.now();
            // Ignore the same QR for 3s so one ticket held up isn't scanned 30 times
            if (value && (value !== lastScan.current.value || now - lastScan.current.at > 3000)) {
              lastScan.current = { value, at: now };
              submit(value);
            }
          } catch {
            // Frame not ready yet
          }
          raf = window.setTimeout(tick, 250);
        };
        tick();
      } catch {
        setCameraOn(false);
        alert("Couldn't open the camera. Allow camera access, or type the ticket code instead.");
      }
    })();

    return () => {
      stopped = true;
      window.clearTimeout(raf);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [cameraOn, submit]);

  return (
    <div className="space-y-4">
      <StatusBar snapshot={snapshot} onDismiss={dismissNotices} />

      {supported && (
        <div className="card overflow-hidden">
          {cameraOn ? (
            <video ref={videoRef} className="aspect-square w-full bg-black object-cover" muted playsInline />
          ) : (
            <button type="button" className="flex aspect-[2/1] w-full items-center justify-center bg-ink text-lg font-semibold text-white" onClick={() => setCameraOn(true)}>
              Tap to start scanning
            </button>
          )}
        </div>
      )}
      {supported === false && (
        <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
          This browser can&apos;t scan QR codes. Use Chrome on Android, or type the code printed under the guest&apos;s QR.
        </p>
      )}

      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (manual.trim()) submit(manual);
          setManual("");
        }}
      >
        <input className="field min-w-0 font-mono uppercase placeholder:font-sans placeholder:normal-case" aria-label="Ticket code" placeholder="Ticket code, e.g. ARY-7K3P9Q" value={manual} onChange={(e) => setManual(e.target.value)} autoCapitalize="characters" />
        <button className="btn-primary whitespace-nowrap" disabled={pending}>Check in</button>
      </form>

      {pending && <p className="text-center text-sm text-muted">Checking…</p>}
      {result && !pending && <ResultCard result={result} rosterAt={snapshot.rosterAt} onLetIn={() => submit(lastInput.current, true)} />}
    </div>
  );
}

function StatusBar({ snapshot: s, onDismiss }: { snapshot: OfflineSnapshot; onDismiss: () => void }) {
  if (!s.ready) return null;
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  return (
    <div className="space-y-2" aria-live="polite">
      {s.revoked ? (
        <p className="rounded-xl bg-red-50 p-3 text-sm text-danger" role="status" data-testid="status">
          This link was turned off, so the guest list was removed from this device. Ask the organizer for a new link.
          {s.queued > 0 && ` ${plural(s.queued, "check-in")} made earlier could not be sent.`}
        </p>
      ) : s.reachable ? (
        <p className="rounded-xl bg-brand-soft p-3 text-sm text-brand-dark" role="status" data-testid="status">
          <strong>Online.</strong>{" "}
          {s.rosterAt ? `Guest list on this device: ${plural(s.rosterSize, "guest")}${s.rosterAt ? ` (updated ${clock(s.rosterAt)})` : ""}.` : "Downloading the guest list…"}
          {s.queued > 0 ? ` Sending ${plural(s.queued, "check-in")}…` : s.rosterAt ? " Everything is synced." : ""}
        </p>
      ) : (
        <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900" role="status" data-testid="status">
          <strong>Offline.</strong>{" "}
          {s.rosterAt
            ? `Checking guests in from the list on this device (${plural(s.rosterSize, "guest")}${s.rosterAt ? `, updated ${clock(s.rosterAt)}` : ""}).`
            : "There is no guest list on this device yet. Connect to the internet once to download it."}
          {s.queued > 0 && ` ${plural(s.queued, "check-in")} will be sent when you're back online.`}
        </p>
      )}
      {!s.storageOk && (
        <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">This browser couldn&apos;t save the guest list. Keep this page open, and don&apos;t switch to private browsing.</p>
      )}
      {(s.conflicts.length > 0 || s.unknown.length > 0) && (
        <div className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900" data-testid="notices">
          {s.conflicts.length > 0 && (
            <p>
              <strong>{plural(s.conflicts.length, "guest")}</strong> had already been checked in at another gate: {s.conflicts.map((c) => c.name).join(", ")}.
            </p>
          )}
          {s.unknown.length > 0 && <p>The server didn&apos;t recognise {s.unknown.join(", ")}.</p>}
          <button type="button" className="mt-1 font-semibold underline" onClick={onDismiss}>Dismiss</button>
        </div>
      )}
    </div>
  );
}

function ResultCard({ result, rosterAt, onLetIn }: { result: CheckinResult; rosterAt: string | null; onLetIn: () => void }) {
  if (!result.ok && result.reason === "WRONG_CEREMONY") {
    return (
      <div className="rounded-xl bg-danger p-5 text-white">
        <p className="text-sm font-semibold uppercase tracking-wide opacity-90">Not for this ceremony</p>
        <p className="text-2xl font-bold">{result.guest.name}</p>
        <p className="text-sm opacity-90">
          <span className="font-mono">{result.code}</span> · registered for {result.ceremonies.length ? result.ceremonies.join(", ") : "other ceremonies"}
        </p>
        <button type="button" onClick={onLetIn} className="mt-4 w-full rounded-xl bg-white/15 px-4 py-3 text-[15px] font-semibold ring-1 ring-white/40 transition hover:bg-white/25">
          Let in anyway
        </button>
      </div>
    );
  }
  if (!result.ok) {
    const title = { NOT_FOUND: "Ticket not found", NOT_ON_DEVICE: "Not on this device's list", FORBIDDEN: "No access", ERROR: "Couldn't check in" }[result.reason];
    const detail = {
      NOT_FOUND: "This ticket isn't for this event, or the code is wrong.",
      NOT_ON_DEVICE: `${rosterAt ? `This device's guest list is from ${clock(rosterAt)}. ` : ""}If they registered recently, connect once to refresh. Otherwise check the code and try again.`,
      FORBIDDEN: "This gate link was turned off or has expired. Ask the organizer for a new one.",
      ERROR: "Something went wrong. Check your connection and try again.",
    }[result.reason];
    return (
      <div className={`rounded-xl p-5 text-white ${result.reason === "NOT_ON_DEVICE" ? "bg-gold" : "bg-danger"}`}>
        <p className="text-xl font-bold">{title}</p>
        <p className="text-sm opacity-90">{detail}</p>
      </div>
    );
  }
  return (
    <div className={`rounded-xl p-5 text-white ${result.alreadyCheckedIn ? "bg-gold" : "bg-brand"}`}>
      <p className="text-sm font-semibold uppercase tracking-wide opacity-90">{result.alreadyCheckedIn ? "Already checked in" : "Welcome!"}</p>
      <p className="text-2xl font-bold">{result.guest.name}</p>
      <p className="text-sm opacity-90">
        {formatPhone(result.guest.phone)} · <span className="font-mono">{result.code}</span>
      </p>
      {result.seat && (
        <p className="mt-3 rounded-xl bg-white/15 px-4 py-3 text-lg font-bold ring-1 ring-white/30" data-testid="seat">
          {result.seat.table} · Seat {result.seat.seat}
        </p>
      )}
      {result.alreadyCheckedIn && <p className="mt-2 text-sm font-medium">First scanned {formatEventDate(result.checkedInAt, { weekday: undefined, year: undefined })}</p>}
      {Object.entries(result.answers).length > 0 && (
        <ul className="mt-3 space-y-0.5 border-t border-white/30 pt-3 text-sm">
          {Object.entries(result.answers).map(([q, a]) => (
            <li key={q}><span className="opacity-80">{q}</span> <strong>{a}</strong></li>
          ))}
        </ul>
      )}
    </div>
  );
}
