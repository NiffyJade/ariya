"use client";

import { useEffect, useState } from "react";

// Counts down to the wedding. Renders dashes until mounted so server and browser markup match.
export function Countdown({ to }: { to: string }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const id = setInterval(tick, 1000);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, []);

  const left = now === null ? null : Math.max(0, new Date(to).getTime() - now);
  if (left === 0) return null;
  const units = [
    ["Days", left === null ? null : Math.floor(left / 86_400_000)],
    ["Hours", left === null ? null : Math.floor((left / 3_600_000) % 24)],
    ["Minutes", left === null ? null : Math.floor((left / 60_000) % 60)],
    ["Seconds", left === null ? null : Math.floor((left / 1000) % 60)],
  ] as const;

  return (
    <div className="flex justify-center gap-2.5 sm:gap-4" role="timer" aria-label="Time until the wedding">
      {units.map(([label, value]) => (
        <div key={label} className="w-[4.5rem] rounded-2xl border border-champagne/25 bg-night/35 px-2 py-3 text-center backdrop-blur-md sm:w-24 sm:py-4">
          <p key={value ?? "x"} className="display text-3xl tabular-nums text-paper [animation:tick_0.45s_var(--ease-out-expo)] sm:text-5xl">{value === null ? "--" : String(value).padStart(2, "0")}</p>
          <p className="mt-1 text-[11px] font-semibold uppercase tracking-[0.1em] text-champagne sm:tracking-[0.2em]">{label}</p>
        </div>
      ))}
    </div>
  );
}
