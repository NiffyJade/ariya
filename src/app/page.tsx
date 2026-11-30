import { cookies } from "next/headers";
import Link from "next/link";
import QRCode from "qrcode";
import { ArrowRight, Check, Chat, Plus } from "@/components/icons";
import { CountUp } from "@/components/Motion";
import { Logo } from "@/components/Logo";
import { Sparkles } from "@/components/Sparkles";
import {
  APP_NAME,
  CREDIT_PACKS,
  EMAIL_CREDITS,
  MIN_PAYOUT_KOBO,
  PLATFORM_FEE_CAP_KOBO,
  PLATFORM_FEE_PERCENT,
  SMS_CREDITS_PER_SEGMENT,
  WEDDING_FEE_CAP_KOBO,
  WEDDING_FEE_PERCENT,
} from "@/lib/config";
import { env } from "@/lib/env";
import { formatNaira } from "@/lib/format";

const FAQ = [
  { q: "Do my guests need an account or an app?", a: "No. They open your link, enter a name and phone number, and get a ticket with a QR code on the same page. Paid tickets are issued the moment the payment clears." },
  { q: "Is it free?", a: `Free events cost nothing. On paid tickets there is a ${PLATFORM_FEE_PERCENT}% fee, capped at ${formatNaira(PLATFORM_FEE_CAP_KOBO)} a ticket, and by default your guests pay it on top so you keep the full ticket price. Aso-ebi and cash gifts on a couple's page cost ${WEDDING_FEE_PERCENT}%, capped at ${formatNaira(WEDDING_FEE_CAP_KOBO)}.` },
  { q: "When do I get my money?", a: `Every payment clears 24 hours after it's verified. Then you request a payout (minimum ${formatNaira(MIN_PAYOUT_KOBO)}) to your bank account, which we verify with your bank's registered name before anything is sent.` },
  { q: "What if the network is bad at the venue?", a: "Gate check-in works offline. Download the guest list to a phone beforehand and scans are checked on the device and synced when signal returns. If two gates scan the same ticket, the first one wins and you're told by name." },
  { q: "Can the couple see who gave what?", a: "Yes, all of it. The public page only ever shows the messages and names guests chose to show, and never an amount." },
];

// Supabase keeps the session in sb-<project>-auth-token (split into .0, .1… when large). Checking for the
// cookie, not the session itself, keeps this page free of a network call; a stale one just lands on /login.
const AUTH_COOKIE = /^sb-.+-auth-token(\.\d+)?$/;

export default async function Home() {
  const signedIn = (await cookies()).getAll().some((c) => AUTH_COOKIE.test(c.name));
  // Signed-in visitors already have an account: send "create" buttons straight to a new event
  const start = signedIn ? "/dashboard/events/new" : "/signup";
  const qr = await QRCode.toString(`${env.appUrl()}/signup`, { type: "svg", margin: 0, errorCorrectionLevel: "M", color: { dark: "#0f1a14", light: "#0000" } });

  return (
    <div className="min-h-dvh overflow-x-clip">
      <header data-header className="glass sticky top-0 z-50 border-b border-line/70">
        <div className="scroll-progress" aria-hidden="true" />
        <div className="mx-auto flex max-w-6xl items-center justify-between px-5 py-3.5 sm:px-8">
          <Logo />
          <nav className="hidden items-center gap-8 text-sm font-medium text-ink/70 md:flex">
            <a href="#features" className="py-2.5 transition hover:text-ink">Features</a>
            <a href="#weddings" className="py-2.5 transition hover:text-ink">Weddings</a>
            <a href="#pricing" className="py-2.5 transition hover:text-ink">Pricing</a>
            <a href="#faq" className="py-2.5 transition hover:text-ink">FAQ</a>
          </nav>
          <div className="flex items-center gap-2 text-sm font-semibold">
            {signedIn ? (
              <Link href="/dashboard" className="btn-primary !px-4 !py-2.5">Dashboard <ArrowRight /></Link>
            ) : (
              <>
                <Link href="/login" className="rounded-xl px-3 py-2.5 text-ink/70 transition hover:text-ink">Log in</Link>
                <Link href="/signup" className="btn-primary !px-4 !py-2.5">Get started</Link>
              </>
            )}
          </div>
        </div>
      </header>

      <main>
        {/* ---------------- Hero ---------------- */}
        <section className="relative">
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10">
            <div className="absolute -top-40 right-[-10%] size-[640px] rounded-full bg-brand-bright/20 blur-[120px]" />
            <div className="absolute left-[-12%] top-40 size-[480px] rounded-full bg-champagne/50 blur-[120px]" />
            <div className="absolute inset-0 opacity-[0.5] [background-image:linear-gradient(to_right,rgb(15_26_20/0.045)_1px,transparent_1px),linear-gradient(to_bottom,rgb(15_26_20/0.045)_1px,transparent_1px)] [background-size:64px_64px] [mask-image:radial-gradient(70%_60%_at_50%_30%,black,transparent)]" />
          </div>

          <div className="mx-auto grid max-w-6xl items-center gap-14 px-5 pb-20 pt-14 sm:px-8 lg:grid-cols-[1.02fr_1fr] lg:pb-28 lg:pt-24">
            <div>
              <p className="reveal inline-flex items-center gap-2 rounded-full border border-line bg-paper/80 px-3.5 py-1.5 text-[12px] font-semibold tracking-wide text-ink/70 shadow-sm" style={{ "--d": 0 } as React.CSSProperties}>
                <span className="size-1.5 rounded-full bg-brand-bright [animation:pulse-ring_2s_ease-out_infinite]" />
                Built for weddings, owambes and more
              </p>
              <h1 className="mt-6 text-[2.75rem] sm:text-6xl lg:text-[4.4rem]">
                <span className="line"><span style={{ "--l": 0 } as React.CSSProperties}>Run the owambe,</span></span>
                <span className="line display-italic"><span className="shimmer-text" style={{ "--l": 1 } as React.CSSProperties}>not the spreadsheet.</span></span>
              </h1>
              <p className="reveal mt-6 max-w-xl text-lg leading-relaxed text-ink/70" style={{ "--d": 2 } as React.CSSProperties}>
                {APP_NAME} gives you one link for RSVPs, tickets, aso-ebi and cash gifts, paid in naira, with a QR gate that keeps working when the network doesn&apos;t.
              </p>
              <div className="reveal mt-9 flex flex-wrap items-center gap-3" style={{ "--d": 3 } as React.CSSProperties}>
                <Link href={start} className="btn-primary w-full !px-7 !py-3.5 text-base sm:w-auto">
                  Create your event <ArrowRight />
                </Link>
                <a href="#weddings" className="btn-ghost w-full !px-6 !py-3.5 text-base sm:w-auto">See a couple&apos;s page</a>
              </div>
              <ul className="reveal mt-10 grid max-w-lg gap-x-6 gap-y-2.5 text-sm text-ink/70 sm:grid-cols-2" style={{ "--d": 4 } as React.CSSProperties}>
                {["Card, bank transfer and USSD", "No fee on free events", "Guests need no app or account", "Works offline at the gate"].map((t) => (
                  <li key={t} className="flex items-center gap-2.5">
                    <span className="grid size-5 place-items-center rounded-full bg-brand-soft text-brand"><Check className="size-3" /></span>
                    {t}
                  </li>
                ))}
              </ul>
            </div>

            {/* Product collage: sample data, drawn in CSS */}
            <div data-tilt-zone className="reveal relative mx-auto h-[350px] w-full max-w-[520px] min-[400px]:h-[405px] min-[480px]:h-[495px] min-[560px]:h-[560px]" style={{ "--d": 3 } as React.CSSProperties} aria-hidden="true">
              <div className="absolute left-1/2 top-0 h-[560px] w-[520px] origin-top -translate-x-1/2 scale-[0.62] min-[400px]:scale-[0.72] min-[480px]:scale-[0.88] min-[560px]:scale-100">
              <div className="tilt absolute inset-0">
              <div className="floaty absolute right-0 top-0 w-[268px] rounded-[2.4rem] border-[7px] border-night bg-paper shadow-lift [--r:2deg]" style={{ "--d": 1 } as React.CSSProperties}>
                <div className="overflow-hidden rounded-[1.85rem]">
                  <div className="relative h-40 bg-night">
                    <div className="absolute inset-0 [background:radial-gradient(120%_120%_at_80%_0%,#12805a,transparent_55%),radial-gradient(90%_80%_at_0%_100%,#b3832a99,transparent_60%)]" />
                    <div className="absolute left-1/2 top-9 size-14 -translate-x-1/2 rounded-full border border-champagne/60" />
                    <div className="absolute left-1/2 top-12 size-14 -translate-x-1/2 rounded-full border border-champagne/30" />
                  </div>
                  <div className="px-5 pb-5 pt-4 text-center">
                    <p className="text-[9px] font-semibold uppercase tracking-[0.25em] text-brand">We&apos;re getting married</p>
                    <p className="display mt-1.5 text-[26px] leading-tight">Tunde &amp; Amaka</p>
                    <p className="display-italic mt-0.5 text-[13px] text-gold">#TundeWedsAmaka</p>
                    <p className="mt-2 text-[11px] text-ink/60">Sat, 12 Dec · Lagos</p>
                    <div className="mt-3 rounded-xl bg-brand py-2 text-[12px] font-semibold text-white">RSVP</div>
                    <div className="mt-3 grid grid-cols-2 gap-2 text-left">
                      <div className="rounded-xl border border-line p-2"><p className="text-[9px] text-muted">Aso-ebi</p><p className="text-[12px] font-semibold">₦15,000</p></div>
                      <div className="rounded-xl border border-line p-2"><p className="text-[9px] text-muted">Cash gift</p><p className="text-[12px] font-semibold">Send a gift</p></div>
                    </div>
                  </div>
                </div>
              </div>

              <div className="floaty absolute bottom-6 left-0 w-[250px] rotate-[-4deg] overflow-hidden rounded-2xl shadow-lift [--r:-4deg]" style={{ "--d": 2 } as React.CSSProperties}>
                <div className="surface-night p-4">
                  <p className="text-[9px] font-semibold uppercase tracking-[0.25em] text-champagne">VIP · Admit one</p>
                  <p className="display mt-1 text-lg leading-tight">Lagos Founders Gala</p>
                  <p className="text-[11px] text-paper/60">Fri, 20 Nov · Eko Hotel</p>
                </div>
                <div className="relative bg-paper px-4 pb-4 pt-5">
                  <div className="absolute -top-2.5 left-[-10px] size-5 rounded-full bg-canvas" />
                  <div className="absolute -top-2.5 right-[-10px] size-5 rounded-full bg-canvas" />
                  <div className="absolute inset-x-4 top-0 border-t border-dashed border-ink/20" />
                  <div className="flex items-center gap-4">
                    <div className="size-[88px] shrink-0 [&>svg]:size-full" dangerouslySetInnerHTML={{ __html: qr }} />
                    <div>
                      <p className="text-[10px] uppercase tracking-widest text-muted">Code</p>
                      <p className="font-mono text-base font-bold tracking-wider">ARY-7K2M9Q</p>
                      <p className="mt-1.5 text-[10px] text-muted">Show this at the gate</p>
                    </div>
                  </div>
                </div>
              </div>

              <div className="glass floaty absolute left-2 top-10 rounded-2xl border border-white/60 p-3.5 pr-5 shadow-lift" style={{ "--d": 3 } as React.CSSProperties}>
                <div className="flex items-center gap-3">
                  <span className="grid size-9 place-items-center rounded-full bg-brand text-white"><Check className="size-4" /></span>
                  <div>
                    <p className="text-[13px] font-semibold">₦15,375 received</p>
                    <p className="text-[11px] text-muted">Aso-ebi · Ladies lace + gele</p>
                  </div>
                </div>
              </div>

              <div className="glass floaty absolute bottom-1 right-0 rounded-2xl border border-white/60 px-4 py-3 shadow-lift" style={{ "--d": 4 } as React.CSSProperties}>
                <p className="text-[10px] uppercase tracking-widest text-muted">Checked in</p>
                <p className="display text-2xl leading-none"><CountUp value={86} duration={2200} /><span className="text-sm text-muted"> / 120</span></p>
                <div className="mt-2 h-1.5 w-28 overflow-hidden rounded-full bg-ink/10"><div className="h-full w-[72%] rounded-full bg-brand-bright [animation:fill-x_2.2s_0.4s_var(--ease-out-expo)_both]" /></div>
              </div>
              </div>
              </div>
            </div>
          </div>

          <div className="marquee border-y border-line/80 bg-paper/60 py-4" aria-label="Works with">
            <ul className="marquee-track text-xs font-semibold uppercase tracking-[0.16em] text-ink/45">
              {[0, 1].flatMap((copy) =>
                ["Flutterwave payments", "Card, transfer & USSD", "WhatsApp sharing", "Excel & CSV export", "Offline QR scanning", "Aso-ebi & cash gifts", "QR tickets", "Team access"].map((t) => (
                  <li key={`${copy}-${t}`} aria-hidden={copy === 1} className="flex items-center gap-8 pr-8">
                    {t}
                    <span className="size-1 rounded-full bg-gold/60" />
                  </li>
                )),
              )}
            </ul>
          </div>
        </section>

        {/* ---------------- Features ---------------- */}
        <section id="features" className="mx-auto max-w-6xl scroll-mt-20 px-5 py-24 sm:px-8 lg:py-32">
          <div className="max-w-2xl">
            <p className="eyebrow">Everything in one place</p>
            <h2 className="display mt-4 text-4xl sm:text-5xl">From the first RSVP to the last guest through the gate.</h2>
          </div>

          <div className="mt-14 grid gap-4 lg:grid-cols-6">
            <article className="surface-night spotlight scroll-reveal relative overflow-hidden rounded-3xl p-8 lg:col-span-3 lg:row-span-2 lg:p-10">
              <Sparkles />
              <p className="eyebrow !text-champagne">Gate check-in</p>
              <h3 className="display mt-3 text-3xl">Scans that work when the network doesn&apos;t.</h3>
              <p className="mt-3 max-w-sm text-paper/65">Download the guest list to any Android phone. Tickets are checked on the device and synced the moment signal returns. A duplicate is caught by name.</p>
              <div className="relative mx-auto mt-10 grid h-64 w-64 place-items-center" aria-hidden="true">
                <div className="absolute inset-0 rounded-3xl border border-champagne/30" />
                {["left-0 top-0 border-l-2 border-t-2 rounded-tl-3xl", "right-0 top-0 border-r-2 border-t-2 rounded-tr-3xl", "bottom-0 left-0 border-b-2 border-l-2 rounded-bl-3xl", "bottom-0 right-0 border-b-2 border-r-2 rounded-br-3xl"].map((c) => (
                  <span key={c} className={`absolute size-10 border-champagne ${c}`} />
                ))}
                <div className="size-40 rounded-xl bg-paper/95 p-3 [&>svg]:size-full" dangerouslySetInnerHTML={{ __html: qr }} />
                <span className="absolute inset-x-5 h-0.5 rounded-full bg-brand-bright shadow-[0_0_18px_4px_rgb(18_128_90/0.7)] [animation:scan_3.2s_ease-in-out_infinite]" />
              </div>
              <div className="mt-8 flex flex-wrap gap-2 text-[12px] font-semibold">
                <span className="rounded-full bg-paper/10 px-3 py-1.5">Offline ready</span>
                <span className="rounded-full bg-paper/10 px-3 py-1.5">3 scans queued</span>
                <span className="rounded-full bg-brand-bright/30 px-3 py-1.5 text-[#9be8c4]">First scan wins</span>
              </div>
            </article>

            <article className="card spotlight scroll-reveal relative overflow-hidden p-7 lg:col-span-3">
              <p className="eyebrow">RSVP</p>
              <h3 className="display mt-3 text-2xl">One link for the family group chat.</h3>
              <p className="mt-2 max-w-md text-sm leading-relaxed text-ink/65">Guests give a name and a phone number. Ask the questions you need: transport, accommodation, diet, plus-ones.</p>
              <div className="mt-5 flex items-center gap-2 rounded-xl border border-line bg-canvas p-2 pl-4 text-[13px]" aria-hidden="true">
                <span className="min-w-0 flex-1 truncate font-mono text-ink/70">ariya.ng/e/tunde-amaka</span>
                <span className="inline-flex items-center gap-1.5 rounded-xl bg-[#1f9d55] px-3 py-2 font-semibold text-white"><Chat className="size-3.5" /> Share</span>
              </div>
            </article>

            <article className="card spotlight scroll-reveal p-7 lg:col-span-3">
              <p className="eyebrow">Payments</p>
              <h3 className="display mt-3 text-2xl">Paid in naira, tracked to the kobo.</h3>
              <dl className="mt-5 space-y-2 text-sm" aria-label="Example earnings">
                <div className="flex justify-between"><dt className="text-muted">36 tickets at ₦15,000</dt><dd className="font-semibold">₦540,000</dd></div>
                <div className="flex justify-between"><dt className="text-muted">Booking fees (paid by guests)</dt><dd className="font-semibold">₦21,600</dd></div>
                <div className="flex justify-between border-t border-dashed border-ink/15 pt-2"><dt className="font-semibold">You receive</dt><dd className="display text-xl text-brand">₦540,000</dd></div>
              </dl>
              <p className="mt-3 text-xs text-muted">Example. By default guests pay the fee on top; you can absorb it instead.</p>
            </article>

            <article className="card spotlight scroll-reveal p-7 lg:col-span-2">
              <p className="eyebrow">Reminders</p>
              <h3 className="display mt-3 text-xl">Nudges that get guests there.</h3>
              <p className="mt-2 text-sm leading-relaxed text-ink/65">Automatic reminders a week, a day and two hours before, plus a nudge to anyone who left checkout unpaid.</p>
              <div className="mt-4 flex gap-1.5 text-[11px] font-semibold">
                {["7 days", "1 day", "2 hours"].map((t) => <span key={t} className="rounded-full bg-gold-soft px-2.5 py-1 text-gold">{t}</span>)}
              </div>
            </article>

            <article className="card spotlight scroll-reveal p-7 lg:col-span-2">
              <p className="eyebrow">Planning</p>
              <h3 className="display mt-3 text-xl">Tasks, budget and vendors.</h3>
              <p className="mt-2 text-sm leading-relaxed text-ink/65">A starter checklist counted back from your date, every cost against its vendor, and a live view of what&apos;s still to pay.</p>
              <div className="mt-4 h-2 overflow-hidden rounded-full bg-ink/10" aria-hidden="true"><div className="h-full w-[64%] rounded-full bg-gradient-to-r from-brand to-brand-bright" /></div>
            </article>

            <article className="card spotlight scroll-reveal p-7 lg:col-span-2">
              <p className="eyebrow">Team</p>
              <h3 className="display mt-3 text-xl">The right access for everyone.</h3>
              <p className="mt-2 text-sm leading-relaxed text-ink/65">Invite your planner and your gate team. Staff run check-in and tick tasks; money stays with owners and admins.</p>
              <div className="mt-4 flex gap-1.5 text-[11px] font-semibold">
                {["Owner", "Admin", "Staff"].map((t) => <span key={t} className="rounded-full border border-line px-2.5 py-1 text-ink/70">{t}</span>)}
              </div>
            </article>
          </div>
        </section>

        {/* ---------------- Weddings ---------------- */}
        <section id="weddings" className="mx-auto max-w-6xl scroll-mt-20 px-5 sm:px-8">
          <div className="surface-night relative overflow-hidden rounded-[2rem] px-6 py-16 sm:px-12 lg:px-16 lg:py-24">
            <Sparkles />
            <div aria-hidden="true" className="absolute -right-24 -top-24 size-80 rounded-full border border-champagne/15" />
            <div aria-hidden="true" className="absolute -right-10 -top-10 size-56 rounded-full border border-champagne/15" />
            <div className="relative grid items-center gap-14 lg:grid-cols-[1fr_0.9fr]">
              <div>
                <p className="eyebrow !text-champagne">For weddings</p>
                <h2 className="display mt-4 text-4xl sm:text-5xl">
                  The wedding page your guests will <span className="display-italic text-champagne">actually use.</span>
                </h2>
                <p className="mt-5 max-w-lg text-paper/65">Your story, the programme and your photos, with aso-ebi orders and cash gifts paid straight through. One link in the group chat does the work of five.</p>
                <ol className="mt-10 space-y-6">
                  {[
                    ["01", "A page that feels like your wedding", "Names, hashtag, story, dress code, a gallery and a guestbook, with a preview that looks right on WhatsApp."],
                    ["02", "Aso-ebi without the chasing", "List the options and stock. Guests order and pay; you see sizes and who has collected."],
                    ["03", "Gifts with a personal touch", "Guests leave a message and choose to show it or not. You see everything; the page never shows an amount."],
                  ].map(([n, t, d]) => (
                    <li key={n} className="flex gap-5">
                      <span className="display-italic w-9 shrink-0 text-2xl text-champagne/80">{n}</span>
                      <div>
                        <h3 className="font-semibold">{t}</h3>
                        <p className="mt-1 text-sm leading-relaxed text-paper/60">{d}</p>
                      </div>
                    </li>
                  ))}
                </ol>
              </div>

              <div className="relative mx-auto w-full max-w-sm" aria-hidden="true">
                <div className="absolute -inset-6 rounded-[2rem] bg-brand-bright/20 blur-3xl" />
                <div className="relative rounded-3xl bg-paper p-6 text-ink shadow-glow">
                  <p className="eyebrow">Send a cash gift</p>
                  <p className="display mt-1 text-2xl">To Tunde &amp; Amaka</p>
                  <div className="mt-5 flex flex-wrap gap-2 text-[13px] font-semibold">
                    {["₦5,000", "₦10,000", "₦20,000", "₦50,000"].map((a) => (
                      <span key={a} className={`rounded-full border px-3.5 py-1.5 ${a === "₦20,000" ? "border-brand bg-brand-soft text-brand-dark" : "border-line"}`}>{a}</span>
                    ))}
                  </div>
                  <div className="mt-4 rounded-xl border border-line bg-canvas px-4 py-3 text-[14px] text-ink/70">God bless your home. Love always, Aunty Funmi</div>
                  <div className="mt-4 space-y-1.5 rounded-xl bg-canvas p-4 text-[13px]">
                    <div className="flex justify-between"><span>Gift</span><span>₦20,000</span></div>
                    <div className="flex justify-between text-muted"><span>Service fee</span><span>₦500</span></div>
                    <div className="flex justify-between border-t border-line pt-2 font-semibold"><span>Total</span><span>₦20,500</span></div>
                  </div>
                  <div className="btn-primary mt-4 w-full">Send ₦20,500</div>
                  <p className="mt-3 text-center text-xs text-muted">Only the couple sees the amount.</p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ---------------- How it works ---------------- */}
        <section className="mx-auto max-w-6xl px-5 py-24 sm:px-8 lg:py-32">
          <p className="eyebrow">How it works</p>
          <h2 className="display mt-4 max-w-xl text-4xl sm:text-5xl">Live in the time it takes to finish a jollof.</h2>
          <div className="mt-14 grid gap-10 md:grid-cols-3">
            {[
              ["1", "Create", "Name your event, set the date and venue, add ticket types and any questions. Publish when you're ready."],
              ["2", "Share", "Send one link on WhatsApp. Guests RSVP or pay on their phones and get their tickets instantly."],
              ["3", "Run the day", "Scan guests in, even offline. Watch the numbers climb, then request your payout."],
            ].map(([n, t, d]) => (
              <div key={n} className="scroll-reveal border-t border-ink/15 pt-6 transition duration-500 hover:border-gold">
                <span className="display-italic text-6xl text-gold/80">{n}</span>
                <h3 className="display mt-4 text-2xl">{t}</h3>
                <p className="mt-2 leading-relaxed text-ink/65">{d}</p>
              </div>
            ))}
          </div>
        </section>

        {/* ---------------- Pricing ---------------- */}
        <section id="pricing" className="scroll-mt-20 border-y border-line bg-ivory/60 py-24 lg:py-32">
          <div className="mx-auto max-w-6xl px-5 sm:px-8">
            <div className="mx-auto max-w-2xl text-center">
              <p className="eyebrow">Pricing</p>
              <h2 className="display mt-4 text-4xl sm:text-5xl">Simple, and paid by your guests by default.</h2>
              <p className="mt-4 text-ink/65">No monthly plan, no setup fee. You only pay when you get paid.</p>
            </div>
            <div className="mt-14 grid gap-5 lg:grid-cols-3">
              {[
                { name: "Free events", price: "₦0", note: "RSVPs and free tickets", items: ["Unlimited guests", "Registration questions", "QR tickets and check-in", "Guest list export"], featured: false },
                { name: "Paid tickets", price: `${PLATFORM_FEE_PERCENT}%`, note: `capped at ${formatNaira(PLATFORM_FEE_CAP_KOBO)} a ticket`, items: ["Card, transfer and USSD", "Guest pays the fee, or you absorb it", "Tickets issued instantly", "Reminders and unpaid-checkout nudges"], featured: true },
                { name: "Weddings", price: `${WEDDING_FEE_PERCENT}%`, note: `on aso-ebi and gifts, capped at ${formatNaira(WEDDING_FEE_CAP_KOBO)}`, items: ["Couple's page with gallery", "Aso-ebi orders with stock", "Cash gifts with messages", "Receipts for every guest"], featured: false },
              ].map((p) => (
                <article key={p.name} className={`scroll-reveal spotlight relative rounded-3xl p-8 transition duration-300 hover:-translate-y-1 ${p.featured ? "surface-night shadow-lift" : "card"}`}>
                  {p.featured && <span className="absolute right-6 top-6 rounded-full bg-champagne px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-night">Most used</span>}
                  <p className={`eyebrow ${p.featured ? "!text-champagne" : ""}`}>{p.name}</p>
                  <p className="display mt-5 text-6xl">{p.price}</p>
                  <p className={`mt-1 text-sm ${p.featured ? "text-paper/60" : "text-muted"}`}>{p.note}</p>
                  <ul className="mt-8 space-y-3 text-[15px]">
                    {p.items.map((i) => (
                      <li key={i} className="flex gap-3">
                        <span className={`mt-0.5 grid size-5 shrink-0 place-items-center rounded-full ${p.featured ? "bg-brand-bright/30 text-[#9be8c4]" : "bg-brand-soft text-brand"}`}><Check className="size-3" /></span>
                        {i}
                      </li>
                    ))}
                  </ul>
                  <Link href={start} className={`mt-8 w-full ${p.featured ? "btn-gold" : "btn-ghost"}`}>Start free</Link>
                </article>
              ))}
            </div>
            <p className="mx-auto mt-10 max-w-3xl text-center text-sm leading-relaxed text-ink/60">
              Messaging runs on credits (1 credit = ₦1): an SMS segment is {SMS_CREDITS_PER_SEGMENT} credits and an email is {EMAIL_CREDITS}. Packs start at {formatNaira(CREDIT_PACKS[0].priceKobo)} for {CREDIT_PACKS[0].credits.toLocaleString("en-NG")} credits. Payments clear after 24 hours and payouts start at {formatNaira(MIN_PAYOUT_KOBO)}.
            </p>
          </div>
        </section>

        {/* ---------------- FAQ ---------------- */}
        <section id="faq" className="mx-auto max-w-3xl scroll-mt-20 px-5 py-24 sm:px-8 lg:py-32">
          <p className="eyebrow">Questions</p>
          <h2 className="display mt-4 text-4xl sm:text-5xl">Good to know.</h2>
          <div className="mt-10 divide-y divide-line border-y border-line">
            {FAQ.map((f) => (
              <details key={f.q} className="faq group">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-6 py-5 text-lg font-semibold [&::-webkit-details-marker]:hidden">
                  {f.q}
                  <span className="grid size-8 shrink-0 place-items-center rounded-full border border-line text-ink/60 transition duration-300 group-open:rotate-45 group-open:bg-ink group-open:text-paper"><Plus /></span>
                </summary>
                <p className="mt-3 max-w-2xl leading-relaxed text-ink/65">{f.a}</p>
              </details>
            ))}
          </div>
        </section>

        {/* ---------------- Final call ---------------- */}
        <section className="mx-auto max-w-6xl px-5 pb-24 sm:px-8">
          <div className="surface-night relative overflow-hidden rounded-[2rem] px-6 py-20 text-center sm:px-12">
            <Sparkles />
            <div aria-hidden="true" className="absolute left-1/2 top-0 h-px w-2/3 -translate-x-1/2 bg-gradient-to-r from-transparent via-champagne/60 to-transparent" />
            <h2 className="display mx-auto max-w-2xl text-4xl sm:text-5xl">
              Your next celebration deserves <span className="display-italic text-champagne">better than a spreadsheet.</span>
            </h2>
            <p className="mx-auto mt-5 max-w-md text-paper/60">Create your event in minutes. Free events stay free.</p>
            <Link href={start} className="btn-gold mt-9 !px-8 !py-3.5 text-base">Create your event <ArrowRight /></Link>
          </div>
        </section>
      </main>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-5 px-5 py-10 text-sm text-ink/55 sm:flex-row sm:px-8">
          <Logo />
          <nav className="flex flex-wrap justify-center gap-x-2 font-medium">
            {signedIn ? (
              <Link href="/dashboard" className="px-2 py-3 hover:text-ink">Dashboard</Link>
            ) : (
              <>
                <Link href="/login" className="px-2 py-3 hover:text-ink">Log in</Link>
                <Link href="/signup" className="px-2 py-3 hover:text-ink">Sign up</Link>
              </>
            )}
            <a href="#pricing" className="px-2 py-3 hover:text-ink">Pricing</a>
            <a href="#faq" className="px-2 py-3 hover:text-ink">FAQ</a>
            <Link href="/privacy" className="px-2 py-3 hover:text-ink">Privacy</Link>
          </nav>
          <p>Event ops for Nigeria.</p>
        </div>
      </footer>
    </div>
  );
}
