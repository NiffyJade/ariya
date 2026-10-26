import type { Metadata } from "next";
import { Logo } from "@/components/Logo";
import { Scanner } from "@/app/dashboard/events/[id]/checkin/Scanner";
import { createAdminClient } from "@/lib/supabase/server";
import { gateCheckIn, gateGetRoster, gateSyncCheckIns } from "./actions";

// A gate link is a secret: keep it out of search engines and link previews.
export const metadata: Metadata = { title: "Gate check-in", robots: { index: false, follow: false } };

export default async function GatePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const { data } = /^[a-f0-9]{36}$/.test(token)
    ? await createAdminClient().rpc("gate_link_event", { p_token: token })
    : { data: null };
  const link = (data as { event_title: string; label: string }[] | null)?.[0];

  return (
    <main className="mx-auto max-w-md px-4 py-8">
      <div className="mb-6 text-center">
        <Logo href="/" />
      </div>
      {link ? (
        <>
          <p className="text-sm text-muted">{link.label}</p>
          <h1 className="mb-4 text-2xl font-bold">{link.event_title}</h1>
          <Scanner
            deps={{
              scope: `gate:${token}`,
              checkOnline: gateCheckIn.bind(null, token),
              fetchRoster: gateGetRoster.bind(null, token),
              syncBatch: gateSyncCheckIns.bind(null, token),
            }}
          />
        </>
      ) : (
        <div className="card p-6 text-center">
          <h1 className="text-lg font-bold">This gate link isn&apos;t active</h1>
          <p className="mt-2 text-sm text-muted">It was turned off, it expired, or the event was cancelled. Ask the organizer for a new link.</p>
        </div>
      )}
    </main>
  );
}
