import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { WeddingTabs } from "@/components/WeddingTabs";
import { TIMEZONE } from "@/lib/config";
import { env } from "@/lib/env";
import { formatEventDate } from "@/lib/format";
import { photoUrl } from "@/lib/wedding";
import { getEventAccess } from "@/lib/workspace";
import { ShareBox } from "../ShareBox";
import { addScheduleItem, deletePhoto, deleteScheduleItem, savePage, setCover } from "./actions";
import { PhotoUploader } from "./PhotoUploader";

export const metadata: Metadata = { title: "Couple's page" };

// "2026-12-24T16:00" in Lagos time, for the datetime-local default
function lagosLocal(iso: string) {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: TIMEZONE, dateStyle: "short", timeStyle: "short" }).format(new Date(iso)).replace(" ", "T");
}

export default async function WeddingAdminPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; saved?: string }> }) {
  const [{ id }, { error, saved }] = await Promise.all([params, searchParams]);
  const { supabase, canManage } = await getEventAccess(id);
  if (!canManage) redirect(`/dashboard/events/${id}`);

  const [{ data: event }, { data: page }, { data: schedule }, { data: photos }] = await Promise.all([
    supabase.from("events").select("id, title, slug, status, starts_at").eq("id", id).single(),
    supabase.from("wedding_pages").select("*").eq("event_id", id).maybeSingle(),
    supabase.from("wedding_schedule").select("id, starts_at, title, place").eq("event_id", id).order("starts_at"),
    supabase.from("wedding_photos").select("id, path, caption").eq("event_id", id).order("created_at"),
  ]);
  if (!event) notFound();

  const publicUrl = `${env.appUrl()}/w/${event.slug}`;
  const live = page?.published && event.status === "published";

  return (
    <div className="mx-auto max-w-3xl">
      <WeddingTabs eventId={event.id} eventTitle={event.title} active="page" />
      <h1 className="text-2xl">Couple&apos;s page</h1>
      <p className="mb-6 text-sm text-muted">A page for your guests: the story, the programme, photos, aso-ebi and cash gifts. Share one link on WhatsApp.</p>

      {error && <p className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-danger" role="alert">{error}</p>}
      {saved && <p className="mb-4 rounded-xl bg-brand-soft p-3 text-sm text-brand-dark" role="status">Saved.</p>}
      {page?.published && event.status !== "published" && (
        <p className="mb-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">The page is switched on, but the event itself is still a draft, so guests can&apos;t see it. Publish the event first.</p>
      )}
      {live && (
        <section className="card mb-6 p-4">
          <h2 className="mb-2 font-semibold">Your page is live</h2>
          <ShareBox url={publicUrl} title={page?.couple_names || event.title} />
          <a href={publicUrl} target="_blank" rel="noopener" className="tap mt-2 inline-block text-sm font-medium text-brand">Open the page</a>
        </section>
      )}

      <form action={savePage.bind(null, event.id)} className="card space-y-4 p-5">
        <h2 className="font-semibold">Details</h2>
        <div>
          <label className="label" htmlFor="coupleNames">Couple&apos;s names</label>
          <input className="field" id="coupleNames" name="coupleNames" maxLength={100} placeholder="Tunde & Amaka" defaultValue={page?.couple_names ?? ""} />
        </div>
        <div>
          <label className="label" htmlFor="tagline">Tagline or hashtag <span className="font-normal text-muted">(optional)</span></label>
          <input className="field" id="tagline" name="tagline" maxLength={120} placeholder="#TundeWedsAmaka" defaultValue={page?.tagline ?? ""} />
        </div>
        <div>
          <label className="label" htmlFor="story">Your story <span className="font-normal text-muted">(optional)</span></label>
          <textarea className="field" id="story" name="story" rows={6} maxLength={4000} defaultValue={page?.story ?? ""} />
        </div>
        <div>
          <label className="label" htmlFor="dressCode">Dress code <span className="font-normal text-muted">(optional)</span></label>
          <input className="field" id="dressCode" name="dressCode" maxLength={300} placeholder="Gold and emerald green. Gele for ladies." defaultValue={page?.dress_code ?? ""} />
        </div>
        <div>
          <label className="label" htmlFor="transferDetails">Bank details for direct gifts <span className="font-normal text-muted">(optional)</span></label>
          <textarea className="field" id="transferDetails" name="transferDetails" rows={2} maxLength={500} placeholder="GTBank 0123456789, Tunde Adeyemi" defaultValue={page?.transfer_details ?? ""} />
          <p className="mt-1 text-xs text-muted">Shown to everyone who opens the page. Gifts sent this way don&apos;t pass through Ariya, so they won&apos;t be tracked here.</p>
        </div>
        <fieldset className="space-y-2 border-t border-line pt-4">
          <legend className="label">Switches</legend>
          <label className="flex items-start gap-2 text-sm"><input className="mt-1" type="checkbox" name="published" defaultChecked={page?.published ?? false} /> <span><strong>Show the page</strong> to guests</span></label>
          <label className="flex items-start gap-2 text-sm"><input className="mt-1" type="checkbox" name="asoEbiEnabled" defaultChecked={page?.aso_ebi_enabled ?? false} /> <span>Take <strong>aso-ebi</strong> orders <span className="text-muted">(add options on the Aso-ebi tab)</span></span></label>
          <label className="flex items-start gap-2 text-sm"><input className="mt-1" type="checkbox" name="giftsEnabled" defaultChecked={page?.gifts_enabled ?? false} /> <span>Accept <strong>cash gifts</strong></span></label>
        </fieldset>
        <button className="btn-primary">Save</button>
      </form>

      <section className="card mt-6 p-5">
        <h2 className="font-semibold">Programme</h2>
        <p className="mb-3 text-sm text-muted">What happens when, for example the church service, reception and first dance.</p>
        {schedule?.length ? (
          <ul className="mb-4 divide-y divide-line">
            {schedule.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span>
                  <span className="font-medium">{s.title}</span>
                  <span className="block text-muted">{formatEventDate(s.starts_at)}{s.place ? ` · ${s.place}` : ""}</span>
                </span>
                <form action={deleteScheduleItem.bind(null, event.id, s.id)}><button className="tap text-sm text-danger" aria-label={`Remove ${s.title}`}>Remove</button></form>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mb-4 text-sm text-muted">Nothing added yet.</p>
        )}
        <form action={addScheduleItem.bind(null, event.id)} className="grid gap-2 sm:grid-cols-[1fr_12rem_1fr_auto]">
          <input className="field" name="title" placeholder="Church service" maxLength={100} required aria-label="What" />
          <input className="field" name="startsAt" type="datetime-local" defaultValue={lagosLocal(event.starts_at)} required aria-label="When" />
          <input className="field" name="place" placeholder="Where (optional)" maxLength={100} aria-label="Where" />
          <button className="btn-ghost">Add</button>
        </form>
      </section>

      <section className="card mt-6 p-5">
        <div className="mb-3 flex items-start justify-between gap-3">
          <div>
            <h2 className="font-semibold">Photos</h2>
            <p className="text-sm text-muted">Up to 12. Pick one as the cover. Big photos are shrunk automatically.</p>
          </div>
          <PhotoUploader eventId={event.id} full={(photos?.length ?? 0) >= 12} />
        </div>
        {photos?.length ? (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3" data-testid="photos">
            {photos.map((p) => (
              <li key={p.id} className="space-y-1">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={photoUrl(p.path)} alt={p.caption || "Wedding photo"} className="aspect-square w-full rounded-xl object-cover" loading="lazy" />
                <div className="flex items-center justify-between text-xs">
                  {page?.cover_path === p.path ? (
                    <span className="font-semibold text-brand">Cover</span>
                  ) : (
                    <form action={setCover.bind(null, event.id, p.id)}><button className="tap font-medium text-brand">Make cover</button></form>
                  )}
                  <form action={deletePhoto.bind(null, event.id, p.id)}><button className="tap text-danger" aria-label="Remove photo">Remove</button></form>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">No photos yet.</p>
        )}
      </section>
    </div>
  );
}
