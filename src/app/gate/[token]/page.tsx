import type { Metadata } from "next";
import { Logo } from "@/components/Logo";
import { CeremonyBanner, CeremonyPicker } from "@/app/dashboard/events/[id]/checkin/CeremonyPicker";
import { Scanner } from "@/app/dashboard/events/[id]/checkin/Scanner";
import { loadCeremonies } from "@/lib/ceremonies";
import { createAdminClient } from "@/lib/supabase/server";
import { gateCheckIn, gateGetRoster, gateSyncCheckIns } from "./actions";

// A gate link is a secret: keep it out of search engines and link previews.
export const metadata: Metadata = { title: "Gate check-in", robots: { index: false, follow: false } };

export default async function GatePage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ ceremony?: string }> }) {
  const [{ token }, { ceremony: wanted }] = await Promise.all([params, searchParams]);
  const admin = createAdminClient();
  const { data } = /^[a-f0-9]{36}$/.test(token) ? await admin.rpc("gate_link_event", { p_token: token }) : { data: null };
  const link = (data as { event_id: string; event_title: string; label: string }[] | null)?.[0];
  const ceremonies = link ? await loadCeremonies(admin, link.event_id) : [];
  const ceremony = ceremonies.find((c) => c.id === wanted) ?? null;
  const basePath = `/gate/${token}`;
  const cid = ceremony?.id ?? null;

  return (
    <main className="mx-auto max-w-md px-4 py-8">
      <div className="mb-6 text-center">
        <Logo href="/" />
      </div>
      {link ? (
        <>
          <p className="text-sm text-muted">{link.label}</p>
          <h1 className="mb-4 text-2xl">{link.event_title}</h1>
          {ceremonies.length > 0 && !ceremony ? (
            <CeremonyPicker ceremonies={ceremonies} basePath={basePath} />
          ) : (
            <>
              {ceremony && <CeremonyBanner ceremony={ceremony} basePath={basePath} />}
              <Scanner
                key={cid ?? "event"}
                deps={{
                  scope: cid ? `gate:${token}:${cid}` : `gate:${token}`,
                  checkOnline: gateCheckIn.bind(null, token, cid),
                  fetchRoster: gateGetRoster.bind(null, token, cid),
                  syncBatch: gateSyncCheckIns.bind(null, token, cid),
                }}
              />
            </>
          )}
        </>
      ) : (
        <div className="card p-6 text-center">
          <h1 className="text-lg">This gate link isn&apos;t active</h1>
          <p className="mt-2 text-sm text-muted">It was turned off, it expired, or the event was cancelled. Ask the organizer for a new link.</p>
        </div>
      )}
    </main>
  );
}
