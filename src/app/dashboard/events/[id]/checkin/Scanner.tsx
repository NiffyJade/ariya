"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, useTransition } from "react";
import { formatEventDate, formatPhone } from "@/lib/format";
import type { CheckinResult } from "@/lib/checkin";

// Minimal typing for the Barcode Detection API (Chrome on Android, Edge, recent Safari)
type Detector = { detect: (source: CanvasImageSource) => Promise<{ rawValue: string }[]> };
declare global {
  interface Window {
    BarcodeDetector?: new (opts: { formats: string[] }) => Detector;
  }
}

// `check` is a server action already bound to an event (organizer login) or a gate link.
export function Scanner({ check }: { check: (input: string) => Promise<CheckinResult> }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const lastScan = useRef<{ value: string; at: number }>({ value: "", at: 0 });
  const [cameraOn, setCameraOn] = useState(false);
  const [result, setResult] = useState<CheckinResult | null>(null);
  const [manual, setManual] = useState("");
  const [pending, startTransition] = useTransition();

  // null during server render, then whether this browser can decode QR codes natively
  const supported = useSyncExternalStore<boolean | null>(
    () => () => {},
    () => "BarcodeDetector" in window,
    () => null,
  );

  const submit = useCallback(
    (value: string) => {
      startTransition(async () => {
        const res = await check(value);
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
        <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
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
        <input className="field font-mono uppercase" placeholder="Ticket code, e.g. ARY-7K3P9Q" value={manual} onChange={(e) => setManual(e.target.value)} autoCapitalize="characters" />
        <button className="btn-primary" disabled={pending}>Check in</button>
      </form>

      {pending && <p className="text-center text-sm text-muted">Checking…</p>}
      {result && !pending && <ResultCard result={result} />}
    </div>
  );
}

function ResultCard({ result }: { result: CheckinResult }) {
  if (!result.ok) {
    return (
      <div className="rounded-xl bg-danger p-5 text-white">
        <p className="text-xl font-bold">{result.reason === "NOT_FOUND" ? "Ticket not found" : result.reason === "FORBIDDEN" ? "No access" : "Couldn't check in"}</p>
        <p className="text-sm opacity-90">
          {result.reason === "NOT_FOUND"
            ? "This ticket isn't for this event, or the code is wrong."
            : result.reason === "FORBIDDEN"
              ? "This gate link was turned off or has expired. Ask the organizer for a new one."
              : "Something went wrong. Check your connection and try again."}
        </p>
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
