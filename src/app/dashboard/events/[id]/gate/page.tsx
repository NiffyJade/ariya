import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { env } from "@/lib/env";
import { formatEventDate } from "@/lib/format";
import { getEventAccess } from "@/lib/workspace";
import { revokeGateLink } from "./actions";
import { CopyLink, CreateGateLinkForm } from "./GateForm";

export const metadata: Metadata = { title: "Gate links" };

// Server-rendered on every request, so "now" is the request time
const hasExpired = (iso: string) => new Date(iso).getTime() <= Date.now();

export default async function GateLinksPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { supabase, canManage } = await getEventAccess(id);
  if (!canManage) redirect(`/dashboard/events/${id}`);

  const { data: event } = await supabase.from("events").select("id, title").eq("id", id).single();
  if (!event) notFound();
  const { data: links } = await supabase
    .from("gate_links")
    .select("id, token, label, expires_at, revoked_at, last_used_at, created_at")
    .eq("event_id", id)
    .order("created_at", { ascending: false });

  return (
    <div className="mx-auto max-w-2xl">
      <Link href={`/dashboard/events/${event.id}`} className="text-sm text-muted hover:text-ink">← {event.title}</Link>
      <h1 className="mt-2 text-2xl font-bold">Gate links</h1>
      <p className="mb-4 text-sm text-muted">
        Give each gate or volunteer team their own link. Anyone who opens it can scan tickets for <strong>this event only</strong>, with no account needed.
        Links stop working by themselves a day after the event.
      </p>
      <div className="mb-6 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900" role="note">
        <p className="font-semibold">Only share these links with people you trust</p>
        <ul className="mt-1 list-disc space-y-1 pl-5">
          <li>So scanning still works when the venue&apos;s network drops, the link&apos;s page saves the <strong>guest list</strong> (names, ticket types and any answers they gave) on that phone. Phone numbers are shortened to the last 4 digits.</li>
          <li>Turning a link off stops it immediately and removes the list from that phone the next time it connects. A phone that never reconnects keeps what it already saved.</li>
          <li>Make one link per gate or team and turn it off as soon as that person leaves, so you know who had access.</li>
        </ul>
      </div>

      <section className="card p-5">
        <h2 className="mb-3 font-semibold">New link</h2>
        <CreateGateLinkForm eventId={event.id} />
      </section>

      <section className="card mt-6 overflow-hidden">
        <h2 className="border-b border-line p-4 font-semibold">Your links</h2>
        {!links?.length ? (
          <p className="p-6 text-center text-sm text-muted">No links yet.</p>
        ) : (
          <ul className="divide-y divide-line">
            {links.map((l) => {
              const expired = hasExpired(l.expires_at);
              const active = !l.revoked_at && !expired;
              const url = `${env.appUrl()}/gate/${l.token}`;
              return (
                <li key={l.id} className="space-y-2 p-4 text-sm">
                  <div className="flex items-center justify-between gap-3">
                    <p className="font-semibold">{l.label}</p>
                    <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${active ? "bg-brand-soft text-brand-dark" : "bg-red-50 text-danger"}`}>
                      {l.revoked_at ? "Turned off" : expired ? "Expired" : "Active"}
                    </span>
                  </div>
                  <p className="text-muted">
                    {l.last_used_at ? `Last used ${formatEventDate(l.last_used_at)}` : "Not used yet"}
                    {active && ` · expires ${formatEventDate(l.expires_at)}`}
                  </p>
                  {active && (
                    <>
                      <CopyLink url={url} eventTitle={event.title} label={l.label} />
                      <div className="text-right">
                        <form action={revokeGateLink.bind(null, event.id, l.id)}>
                          <button className="text-sm font-medium text-danger hover:underline">Turn off</button>
                        </form>
                      </div>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
