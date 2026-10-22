import Link from "next/link";
import { Logo } from "@/components/Logo";
import { APP_NAME, APP_TAGLINE } from "@/lib/config";

const FEATURES = [
  { title: "RSVP by WhatsApp link", body: "One link for the family group chat. Guests register with just a name and phone number — no app, no account." },
  { title: "Get paid in naira", body: "Card, bank transfer or USSD through Flutterwave. Tickets are issued the moment payment clears." },
  { title: "Know who's coming", body: "Transport, accommodation, dietary needs and plus-ones captured at registration, exportable to Excel." },
  { title: "Fast gate check-in", body: "Scan QR codes from any Android phone, or type the 6-character code when the network is slow." },
];

export default function Home() {
  return (
    <div className="min-h-dvh">
      <header className="mx-auto flex max-w-5xl items-center justify-between px-4 py-4">
        <Logo />
        <nav className="flex items-center gap-3 text-sm font-medium">
          <Link href="/login" className="text-muted hover:text-ink">Log in</Link>
          <Link href="/signup" className="btn-primary px-3 py-2">Get started</Link>
        </nav>
      </header>
      <main className="mx-auto max-w-5xl px-4">
        <section className="py-16 text-center sm:py-24">
          <h1 className="mx-auto max-w-2xl text-4xl font-extrabold tracking-tight sm:text-5xl">{APP_TAGLINE}</h1>
          <p className="mx-auto mt-4 max-w-xl text-lg text-muted">
            {APP_NAME} handles RSVPs, tickets, payments and check-in for weddings, conferences, church programmes and parties across Nigeria.
          </p>
          <Link href="/signup" className="btn-primary mt-8 px-6 py-3 text-base">Create your event</Link>
        </section>
        <section className="grid gap-4 pb-24 sm:grid-cols-2">
          {FEATURES.map((f) => (
            <div key={f.title} className="card p-6">
              <h2 className="font-semibold">{f.title}</h2>
              <p className="mt-1 text-sm text-muted">{f.body}</p>
            </div>
          ))}
        </section>
      </main>
    </div>
  );
}
