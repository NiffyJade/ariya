import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ConfirmButton } from "@/components/ConfirmButton";
import { ceremonyPlace, ceremonyTime, loadCeremonies, MAX_CEREMONIES } from "@/lib/ceremonies";
import { isoToLagosLocal } from "@/lib/format";
import { getEventAccess } from "@/lib/workspace";
import { deleteCeremony } from "./actions";
import { CeremonyForm } from "./CeremonyForm";

export const metadata: Metadata = { title: "Ceremonies" };

export default async function CeremoniesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { supabase, canManage } = await getEventAccess(id);
  if (!canManage) redirect(`/dashboard/events/${id}`);

  const { data: event } = await supabase.from("events").select("id, title").eq("id", id).single();
  if (!event) notFound();
  const ceremonies = await loadCeremonies(supabase, event.id);
  const ids = ceremonies.map((c) => c.id);
  const [{ data: choices }, { data: checkIns }] = ids.length
    ? await Promise.all([
        supabase.from("registration_ceremonies").select("ceremony_id, registrations!inner(status)").in("ceremony_id", ids).eq("registrations.status", "confirmed"),
        supabase.from("ceremony_check_ins").select("ceremony_id").in("ceremony_id", ids),
      ])
    : [{ data: [] }, { data: [] }];
  const count = (rows: { ceremony_id: string }[] | null, cid: string) => (rows ?? []).filter((r) => r.ceremony_id === cid).length;

  return (
    <div className="mx-auto max-w-2xl">
      <Link href={`/dashboard/events/${event.id}`} className="tap text-sm text-muted hover:text-ink">← {event.title}</Link>
      <h1 className="mt-2 text-3xl">Ceremonies</h1>
      <p className="mt-1 text-[15px] text-muted">
        Split the event into its parts, such as the traditional wedding, the church service and the reception, each with its own time and venue.
        Guests choose which they&apos;ll attend, one ticket covers them all, and the gate checks guests in for each one.
      </p>

      {ceremonies.length > 0 && (
        <section className="card mt-6 overflow-hidden">
          <h2 className="border-b border-line p-4 font-semibold">This event&apos;s ceremonies</h2>
          <ul className="divide-y divide-line">
            {ceremonies.map((c) => (
              <li key={c.id} className="p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-semibold">{c.name}</p>
                    <p className="text-sm text-muted">{ceremonyTime(c)}</p>
                    {ceremonyPlace(c) && <p className="text-sm text-muted">{ceremonyPlace(c)}</p>}
                  </div>
                  <p className="shrink-0 text-right text-sm">
                    <span className="font-semibold">{count(choices as { ceremony_id: string }[] | null, c.id)}</span> coming
                    <br />
                    <span className="text-muted">{count(checkIns, c.id)} checked in</span>
                  </p>
                </div>
                <div className="mt-3 flex items-center justify-between gap-3">
                  <details className="group min-w-0 flex-1">
                    <summary className="tap cursor-pointer list-none text-sm font-semibold text-brand [&::-webkit-details-marker]:hidden">Edit</summary>
                    <div className="mt-4">
                      <CeremonyForm
                        eventId={event.id}
                        ceremonyId={c.id}
                        submitLabel="Save changes"
                        defaults={{
                          name: c.name,
                          startsAt: isoToLagosLocal(c.starts_at),
                          endsAt: c.ends_at ? isoToLagosLocal(c.ends_at) : "",
                          venueName: c.venue_name,
                          venueAddress: c.venue_address,
                          city: c.city,
                        }}
                      />
                    </div>
                  </details>
                  <form action={deleteCeremony.bind(null, event.id, c.id)} className="self-start">
                    <ConfirmButton message={`Remove ${c.name}? Guests' choices and check-ins for it are removed too.`} className="tap text-sm font-medium text-danger hover:underline">
                      Remove
                    </ConfirmButton>
                  </form>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {ceremonies.length < MAX_CEREMONIES && (
        <section className="card mt-6 p-5">
          <h2 className="mb-1 font-semibold">{ceremonies.length ? "Add another ceremony" : "Add the first ceremony"}</h2>
          <p className="mb-4 text-sm text-muted">
            The event&apos;s own date then follows its ceremonies, from the first start to the last end. Guests who have already registered are counted in for every ceremony you add.
          </p>
          <CeremonyForm eventId={event.id} submitLabel="Add ceremony" />
        </section>
      )}
    </div>
  );
}
