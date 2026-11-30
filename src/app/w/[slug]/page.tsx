import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { Flourish } from "@/components/icons";
import { Logo } from "@/components/Logo";
import { Sparkles } from "@/components/Sparkles";
import { TIMEZONE } from "@/lib/config";
import { formatEventDate } from "@/lib/format";
import { loadPublicWedding, photoUrl } from "@/lib/wedding";
import { AsoEbiForm } from "./AsoEbiForm";
import { Countdown } from "./Countdown";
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

const fmt = (iso: string, opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-NG", { timeZone: TIMEZONE, ...opts }).format(new Date(iso));

export default async function WeddingPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ payment?: string }> }) {
  const [{ slug }, { payment }] = await Promise.all([params, searchParams]);
  const w = await getWedding(slug);
  if (!w) notFound();
  const { event, page } = w;
  const names = page.couple_names || event.title;
  const ended = hasEnded(event.starts_at, event.ends_at);
  // Invite-only weddings keep the venue for invited guests (their event page and ticket); the city is enough here
  const place = event.invite_only ? event.city : [event.venue_name, event.city].filter(Boolean).join(", ");
  const showAso = page.aso_ebi_enabled && w.options.length > 0 && !ended;
  const showGifts = page.gifts_enabled && !ended;
  // A large lead photo only when it tiles cleanly into the 3-column grid (3, 6, 9... photos)
  const featured = w.photos.length >= 3 && w.photos.length % 3 === 0;

  return (
    <div className="min-h-dvh overflow-x-clip pb-10">
      {/* ---------- Cover ---------- */}
      <section className="surface-night relative isolate flex min-h-[92dvh] flex-col overflow-hidden text-paper">
        {page.cover_path ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={photoUrl(page.cover_path)} alt={names} className="kenburns absolute inset-0 -z-10 size-full object-cover" data-testid="cover" />
        ) : (
          <>
            <div aria-hidden="true" className="absolute -right-40 -top-40 -z-10 size-[560px] rounded-full border border-champagne/15" />
            <div aria-hidden="true" className="absolute -right-16 -top-16 -z-10 size-[340px] rounded-full border border-champagne/15" />
            <div aria-hidden="true" className="absolute -bottom-52 -left-32 -z-10 size-[520px] rounded-full border border-champagne/10" />
          </>
        )}
        {page.cover_path && <div aria-hidden="true" className="absolute inset-0 -z-10 bg-gradient-to-b from-night/70 via-night/35 to-night/90" />}
        <Sparkles className="-z-10" />

        <header className="reveal mx-auto flex w-full max-w-5xl items-center justify-between px-5 py-5 sm:px-8">
          <Logo tone="light" />
          {!ended && !event.invite_only && (
            <Link href={`/e/${event.slug}`} className="rounded-full border border-paper/30 px-4 py-2.5 text-sm font-semibold backdrop-blur transition hover:bg-paper/10">RSVP</Link>
          )}
        </header>

        <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col items-center justify-center px-5 pb-16 pt-6 text-center">
          <p className="reveal eyebrow !text-champagne">We&apos;re getting married</p>
          <h1 className="reveal mt-5 text-[3.2rem] leading-[0.98] text-paper sm:text-8xl" style={{ "--d": 1 } as React.CSSProperties} data-testid="couple-names">{names}</h1>
          {page.tagline && <p className="display-italic reveal mt-5 text-xl text-champagne sm:text-2xl" style={{ "--d": 2 } as React.CSSProperties}>{page.tagline}</p>}
          <Flourish className="reveal mt-8 w-44 text-champagne" />
          <p className="reveal mt-6 text-lg font-medium tracking-wide" style={{ "--d": 3 } as React.CSSProperties}>{formatEventDate(event.starts_at)}</p>
          {place && <p className="reveal mt-1 text-paper/75" style={{ "--d": 3 } as React.CSSProperties}>{place}</p>}
          {!ended && (
            <div className="reveal mt-10" style={{ "--d": 4 } as React.CSSProperties}>
              <Countdown to={event.starts_at} />
            </div>
          )}
          {!ended && (
            <div className="reveal mt-10 flex flex-wrap justify-center gap-3" style={{ "--d": 5 } as React.CSSProperties}>
              {!event.invite_only && <Link href={`/e/${event.slug}`} className="btn-gold !px-8 !py-3.5 text-base">RSVP</Link>}
              {showAso && <a href="#aso-ebi" className="btn border border-paper/30 !px-6 !py-3.5 text-base text-paper backdrop-blur hover:bg-paper/10">Order aso-ebi</a>}
              {showGifts && <a href="#gift" className="btn border border-paper/30 !px-6 !py-3.5 text-base text-paper backdrop-blur hover:bg-paper/10">Send a gift</a>}
            </div>
          )}
          {!ended && event.invite_only && (
            <p className="reveal mt-6 max-w-sm text-[15px] text-paper/75" style={{ "--d": 5 } as React.CSSProperties}>
              By invitation only. RSVP with the personal link the couple sent you.
            </p>
          )}
        </div>
      </section>

      <main className="mx-auto max-w-3xl space-y-24 px-5 pt-20 sm:px-8">
        {payment === "cancelled" && <Notice tone="warn">Payment cancelled. You can try again below.</Notice>}
        {payment === "failed" && <Notice tone="warn">Your payment didn&apos;t go through. Please try again.</Notice>}
        {payment === "pending" && <Notice tone="info">We&apos;re confirming your payment. Your receipt will be emailed shortly. Please don&apos;t pay again.</Notice>}

        {page.story && (
          <section className="scroll-reveal text-center">
            <p className="eyebrow">Our story</p>
            <Flourish className="mx-auto mt-4 w-32 text-gold" />
            <div className="mt-8 whitespace-pre-line text-left text-[18px] leading-[1.85] text-ink/85 first-letter:float-left first-letter:mr-3 first-letter:font-[family-name:var(--font-display)] first-letter:text-7xl first-letter:leading-[0.85] first-letter:text-brand">{page.story}</div>
          </section>
        )}

        {w.schedule.length > 0 && (
          <section className="scroll-reveal">
            <div className="text-center">
              <p className="eyebrow">The day</p>
              <h2 className="display mt-3 text-4xl">Order of events</h2>
            </div>
            <ol className="relative mx-auto mt-12 max-w-xl border-l border-champagne pl-8">
              {w.schedule.map((s) => (
                <li key={s.id} className="relative pb-10 last:pb-0">
                  <span className="absolute -left-[39px] top-1.5 size-3 rounded-full border-2 border-gold bg-canvas" />
                  <p className="display-italic text-2xl text-gold">{fmt(s.starts_at, { hour: "numeric", minute: "2-digit", hour12: true })}</p>
                  <p className="mt-1 text-lg font-semibold">{s.title}</p>
                  {s.place && <p className="text-muted">{s.place}</p>}
                </li>
              ))}
            </ol>
          </section>
        )}

        {page.dress_code && (
          <section className="scroll-reveal rounded-3xl border border-line bg-ivory/70 px-6 py-12 text-center">
            <p className="eyebrow">Dress code</p>
            <p className="display-italic mx-auto mt-4 max-w-xl whitespace-pre-line text-3xl leading-snug text-ink">{page.dress_code}</p>
          </section>
        )}

        {w.photos.length > 0 && (
          <section className="scroll-reveal">
            <div className="text-center">
              <p className="eyebrow">Gallery</p>
              <h2 className="display mt-3 text-4xl">Moments</h2>
            </div>
            <div className="mt-10 grid grid-cols-2 gap-3 sm:grid-cols-3">
              {w.photos.map((p, i) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={p.id} src={photoUrl(p.path)} alt={p.caption || names} loading="lazy" className={`w-full rounded-2xl object-cover shadow-soft ${i === 0 && featured ? "aspect-square sm:col-span-2 sm:row-span-2 sm:aspect-auto sm:h-full" : "aspect-square"}`} />
              ))}
            </div>
          </section>
        )}

        {showAso && (
          <section id="aso-ebi" className="card scroll-mt-8 p-6 sm:p-9">
            <p className="eyebrow">Aso-ebi</p>
            <h2 className="display mt-2 text-3xl">Wear the colours with us</h2>
            <p className="mb-7 mt-2 text-[15px] text-muted">Order your outfit material and pay securely. The couple will confirm your order and arrange pick-up.</p>
            <AsoEbiForm
              eventId={event.id}
              feeMode={event.fee_mode}
              options={w.options.map((o) => ({ id: o.id, name: o.name, description: o.description, priceKobo: o.price_kobo, left: o.left }))}
            />
          </section>
        )}

        {showGifts && (
          <section id="gift" className="card scroll-mt-8 p-6 sm:p-9">
            <p className="eyebrow">Cash gift</p>
            <h2 className="display mt-2 text-3xl">Send a cash gift</h2>
            <p className="mb-7 mt-2 text-[15px] text-muted">Can&apos;t be there, or want to give something extra? Send {names} a gift. Only the couple sees the amount.</p>
            <GiftForm eventId={event.id} feeMode={event.fee_mode} couple={names} />
            {page.transfer_details && (
              <div className="mt-6 rounded-xl border border-gold/30 bg-gold-soft/50 p-4 text-sm">
                <p className="font-semibold">Prefer a direct bank transfer?</p>
                <p className="mt-1 whitespace-pre-line">{page.transfer_details}</p>
              </div>
            )}
          </section>
        )}

        {w.guestbook.length > 0 && (
          <section className="scroll-reveal">
            <div className="text-center">
              <p className="eyebrow">Guestbook</p>
              <h2 className="display mt-3 text-4xl">Messages from guests</h2>
            </div>
            <ul className="mt-10 grid gap-4 sm:grid-cols-2" data-testid="guestbook">
              {w.guestbook.map((g, i) => (
                <li key={i} className="relative rounded-2xl border border-line bg-paper p-6 shadow-soft">
                  <span aria-hidden="true" className="display absolute right-5 top-1 text-7xl leading-none text-champagne">&rdquo;</span>
                  <p className="display-italic relative whitespace-pre-line text-xl leading-snug">{g.message}</p>
                  <p className="mt-4 text-sm font-semibold text-brand">{g.name}</p>
                </li>
              ))}
            </ul>
          </section>
        )}

        <footer className="pb-6 pt-4 text-center text-sm text-muted">
          <Flourish className="mx-auto w-28 text-gold" />
          <p className="mt-4">{names}</p>
          <p className="mt-6 text-xs">Made with <Link href="/" className="font-semibold text-ink/70 hover:text-ink">ariya</Link> · <Link href="/privacy" className="font-semibold text-ink/70 hover:text-ink">Privacy</Link></p>
        </footer>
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
  return <p className={`rounded-xl p-4 text-sm ${tone === "warn" ? "bg-amber-50 text-amber-900" : "bg-brand-soft text-brand-dark"}`}>{children}</p>;
}
