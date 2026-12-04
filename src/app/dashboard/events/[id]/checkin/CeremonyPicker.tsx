import Link from "next/link";
import { ceremonyPlace, ceremonyTime, type Ceremony } from "@/lib/ceremonies";

// Multi-part events: a gate scans for one ceremony at a time. Shown until one is chosen.
export function CeremonyPicker({ ceremonies, basePath }: { ceremonies: Ceremony[]; basePath: string }) {
  return (
    <section>
      <h2 className="text-lg font-semibold">Which ceremony are you checking guests in for?</h2>
      <p className="mt-1 text-sm text-muted">Each guest is let in once per ceremony they chose. You can switch at any time.</p>
      <ul className="mt-4 space-y-2">
        {ceremonies.map((c) => (
          <li key={c.id}>
            <Link href={`${basePath}?ceremony=${c.id}`} className="card flex items-center justify-between gap-3 p-4 transition hover:border-brand/40">
              <span className="min-w-0">
                <span className="block font-semibold">{c.name}</span>
                <span className="block text-sm text-muted">{ceremonyTime(c)}{ceremonyPlace(c) ? ` · ${ceremonyPlace(c)}` : ""}</span>
              </span>
              <span aria-hidden="true" className="text-brand">→</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

// The ceremony a scanner is working on, with a way back to the list
export function CeremonyBanner({ ceremony, basePath }: { ceremony: Ceremony; basePath: string }) {
  return (
    <div className="mb-4 flex items-center justify-between gap-3 rounded-xl bg-ink p-3.5 text-paper">
      <p className="min-w-0 text-sm">
        Checking in for <strong className="font-semibold">{ceremony.name}</strong>
      </p>
      <Link href={basePath} className="tap shrink-0 text-sm font-semibold text-champagne hover:underline">Switch</Link>
    </div>
  );
}
