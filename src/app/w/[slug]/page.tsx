import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { Logo } from "@/components/Logo";
import { formatEventDate } from "@/lib/format";
import { loadPublicWedding, photoUrl } from "@/lib/wedding";
import { AsoEbiForm } from "./AsoEbiForm";
import { GiftForm } from "./GiftForm";

const getWedding = cache(loadPublicWedding);

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const w = await getWedding((await params).slug);
  if (!w) return { title: "Page not found" };
  const names = w.page.couple_names || w.event.title;
  const description = w.page.tagline || `${formatEventDate(w.event.starts_at)}${w.event.city ? ` · ${w.event.city}` : ""}`;
  return {
    title: names,
    description,
    openGraph: { title: names, description, type: "website", ...(w.page.cover_path ? { images: [photoUrl(w.page.cover_path)] } : {}) },
  };
}

export default async function WeddingPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ payment?: string }> }) {
  const [{ slug }, { payment }] = await Promise.all([params, searchParams]);
  const w = await getWedding(slug);
  if (!w) notFound();
  const { event, page } = w;
  const names = page.couple_names || event.title;
  const ended = hasEnded(event.starts_at, event.ends_at);
  const place = [event.venue_name, event.city].filter(Boolean).join(", ");
  const showAso = page.aso_ebi_enabled && w.options.length > 0 && !ended;
  const showGifts = page.gifts_enabled && !ended;

  return (
    <div className="min-h-dvh pb-16">
      <header className="mx-auto flex max-w-2xl items-center px-4 py-4">
        <Logo />
      </header>
      <main className="mx-auto max-w-2xl space-y-10 px-4">
        <section className="text-center">
          {page.cover_path && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={photoUrl(page.cover_path)} alt={names} className="mb-6 aspect-[4/3] w-full rounded-2xl object-cover" data-testid="cover" />
          )}
          <p className="text-sm font-medium uppercase tracking-widest text-brand">We&apos;re getting married</p>
          <h1 className="mt-2 text-4xl font-extrabold tracking-tight" data-testid="couple-names">{names}</h1>
          {page.tagline && <p className="mt-2 text-lg text-muted">{page.tagline}</p>}
          <p className="mt-4 font-medium">{formatEventDate(event.starts_at)}</p>
          {place && <p className="text-muted">{place}</p>}
          {event.venue_address && <p className="text-sm text-muted">{event.venue_address}</p>}
          {!ended && (
            <Link href={`/e/${event.slug}`} className="btn-primary mt-5 inline-flex px-6 py-3 text-base">RSVP</Link>
          )}
        </section>

        {payment === "cancelled" && <Notice tone="warn">Payment cancelled. You can try again below.</Notice>}
        {payment === "failed" && <Notice tone="warn">Your payment didn&apos;t go through. Please try again.</Notice>}
        {payment === "pending" && <Notice tone="info">We&apos;re confirming your payment. Your receipt will be emailed shortly. Please don&apos;t pay again.</Notice>}

        {page.story && (
          <section>
            <h2 className="text-xl font-bold">Our story</h2>
            <div className="mt-3 whitespace-pre-line leading-relaxed text-ink/90">{page.story}</div>
          </section>
        )}

        {w.schedule.length > 0 && (
          <section>
            <h2 className="text-xl font-bold">The day</h2>
            <ol className="mt-3 divide-y divide-line rounded-xl border border-line bg-white">
              {w.schedule.map((s) => (
                <li key={s.id} className="flex gap-4 p-3">
                  <span className="w-24 shrink-0 text-sm font-semibold text-brand">{formatEventDate(s.starts_at, { weekday: undefined, day: undefined, month: undefined, year: undefined })}</span>
                  <span>
                    <span className="block font-medium">{s.title}</span>
                    {s.place && <span className="block text-sm text-muted">{s.place}</span>}
                  </span>
                </li>
              ))}
            </ol>
          </section>
        )}

        {page.dress_code && (
          <section>
            <h2 className="text-xl font-bold">Dress code</h2>
            <p className="mt-2 whitespace-pre-line">{page.dress_code}</p>
          </section>
        )}

        {w.photos.length > 0 && (
          <section>
            <h2 className="text-xl font-bold">Gallery</h2>
            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
              {w.photos.map((p) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={p.id} src={photoUrl(p.path)} alt={p.caption || names} loading="lazy" className="aspect-square w-full rounded-lg object-cover" />
              ))}
            </div>
          </section>
        )}

        {showAso && (
          <section id="aso-ebi" className="card p-5">
            <h2 className="text-xl font-bold">Aso-ebi</h2>
            <p className="mb-4 mt-1 text-sm text-muted">Order your outfit material here and pay securely. The couple will confirm your order and arrange pick-up.</p>
            <AsoEbiForm
              eventId={event.id}
              feeMode={event.fee_mode}
              options={w.options.map((o) => ({ id: o.id, name: o.name, description: o.description, priceKobo: o.price_kobo, left: o.left }))}
            />
          </section>
        )}

        {showGifts && (
          <section id="gift" className="card p-5">
            <h2 className="text-xl font-bold">Send a cash gift</h2>
            <p className="mb-4 mt-1 text-sm text-muted">Can&apos;t be there, or want to give something extra? Send {names} a gift. Only the couple sees the amount.</p>
            <GiftForm eventId={event.id} feeMode={event.fee_mode} couple={names} />
            {page.transfer_details && (
              <div className="mt-5 rounded-lg bg-canvas p-3 text-sm">
                <p className="font-semibold">Prefer a direct bank transfer?</p>
                <p className="mt-1 whitespace-pre-line">{page.transfer_details}</p>
              </div>
            )}
          </section>
        )}

        {w.guestbook.length > 0 && (
          <section>
            <h2 className="text-xl font-bold">Messages from guests</h2>
            <ul className="mt-3 space-y-3" data-testid="guestbook">
              {w.guestbook.map((g, i) => (
                <li key={i} className="rounded-xl border border-line bg-white p-4">
                  <p className="whitespace-pre-line">{g.message}</p>
                  <p className="mt-2 text-sm font-semibold text-brand">{g.name}</p>
                </li>
              ))}
            </ul>
          </section>
        )}
      </main>
    </div>
  );
}

// Mirrors create_aso_ebi_order / create_registration: over once the event ends, or 12h after it starts if no end is set
function hasEnded(startsAt: string, endsAt: string | null) {
  const end = endsAt ? new Date(endsAt).getTime() : new Date(startsAt).getTime() + 12 * 3600_000;
  return Date.now() >= end;
}

function Notice({ tone, children }: { tone: "warn" | "info"; children: React.ReactNode }) {
  return <p className={`rounded-lg p-3 text-sm ${tone === "warn" ? "bg-amber-50 text-amber-900" : "bg-brand-soft text-brand-dark"}`}>{children}</p>;
}
