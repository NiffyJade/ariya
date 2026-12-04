import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { loadCeremonies } from "@/lib/ceremonies";
import { getEventAccess } from "@/lib/workspace";
import { checkIn, getRoster, syncCheckIns } from "./actions";
import { CeremonyBanner, CeremonyPicker } from "./CeremonyPicker";
import { Scanner } from "./Scanner";

export const metadata: Metadata = { title: "Check-in" };

export default async function CheckinPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ceremony?: string }> }) {
  const [{ id }, { ceremony: wanted }] = await Promise.all([params, searchParams]);
  const { supabase } = await getEventAccess(id);
  const { data: event } = await supabase.from("events").select("id, title").eq("id", id).single();
  if (!event) notFound();
  const ceremonies = await loadCeremonies(supabase, event.id);
  const ceremony = ceremonies.find((c) => c.id === wanted) ?? null;
  const basePath = `/dashboard/events/${event.id}/checkin`;
  const cid = ceremony?.id ?? null;

  return (
    <div className="mx-auto max-w-md">
      <Link href={`/dashboard/events/${event.id}`} className="tap text-sm text-muted hover:text-ink">← {event.title}</Link>
      <h1 className="mb-4 mt-2 text-2xl">Check-in</h1>
      {ceremonies.length > 0 && !ceremony ? (
        <CeremonyPicker ceremonies={ceremonies} basePath={basePath} />
      ) : (
        <>
          {ceremony && <CeremonyBanner ceremony={ceremony} basePath={basePath} />}
          {/* One device list per ceremony: switching ceremonies starts a fresh scanner */}
          <Scanner
            key={cid ?? "event"}
            deps={{
              scope: cid ? `event:${event.id}:${cid}` : `event:${event.id}`,
              checkOnline: checkIn.bind(null, event.id, cid),
              fetchRoster: getRoster.bind(null, event.id, cid),
              syncBatch: syncCheckIns.bind(null, event.id, cid),
            }}
          />
        </>
      )}
    </div>
  );
}
