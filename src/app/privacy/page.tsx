import type { Metadata } from "next";
import Link from "next/link";
import { Logo } from "@/components/Logo";
import { APP_NAME, PRIVACY_EMAIL, PRIVACY_UPDATED } from "@/lib/config";

export const metadata: Metadata = {
  title: "Privacy policy",
  description: `How ${APP_NAME} collects, uses and protects the personal data of hosts and guests, under the Nigeria Data Protection Act 2023.`,
};

const contact = PRIVACY_EMAIL ? (
  <a href={`mailto:${PRIVACY_EMAIL}`} className="font-semibold text-brand underline underline-offset-2">{PRIVACY_EMAIL}</a>
) : (
  <span className="font-semibold">the privacy contact address listed on this page (coming soon)</span>
);

// Plain, specific and short: what we hold, why, who else touches it, how long, and what people can ask for.
export default function PrivacyPage() {
  return (
    <div className="min-h-dvh">
      <header className="border-b border-line/80 bg-canvas">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-5 py-3.5 sm:px-8">
          <Logo />
          <Link href="/" className="text-sm font-semibold text-ink/60 hover:text-ink">Home</Link>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-5 pb-24 pt-12 sm:px-8 sm:pt-16">
        <h1 className="text-4xl sm:text-5xl">Privacy policy</h1>
        <p className="mt-3 text-[15px] text-muted">Last updated {PRIVACY_UPDATED}</p>
        <p className="mt-8 text-lg leading-relaxed text-ink/85">
          {APP_NAME} helps people run events in Nigeria: RSVPs, tickets, payments, check-in, aso-ebi and cash gifts. This page explains what personal
          data we hold, why, who else handles it, how long we keep it, and what you can ask us to do with it. It follows the Nigeria Data Protection Act
          2023 (NDPA) and the Nigeria Data Protection Commission&apos;s General Application and Implementation Directive.
        </p>

        <div className="mt-14 space-y-14 text-[16px] leading-relaxed text-ink/85 [&_h2]:display [&_h2]:text-2xl [&_h2]:text-ink sm:[&_h2]:text-3xl [&_li]:pl-1 [&_p+p]:mt-3 [&_ul]:mt-3 [&_ul]:list-disc [&_ul]:space-y-2 [&_ul]:pl-5">
          <section>
            <h2>Who is responsible</h2>
            <p className="mt-4">
              <strong>For host accounts</strong> (people who sign up to run events), {APP_NAME} decides how the data is used and is the data controller.
            </p>
            <p>
              <strong>For guests</strong>, the host of the event decides who is invited and what to ask, so the host is the controller of their guest list
              and {APP_NAME} processes it on the host&apos;s behalf. If you registered for an event and want something changed, you can ask the host or us;
              we will help either way.
            </p>
          </section>

          <section>
            <h2>What we collect</h2>
            <p className="mt-4"><strong>If you host events:</strong></p>
            <ul>
              <li>Your name, email address and password (stored only as a secure hash), or your Google profile name and email if you sign in with Google.</li>
              <li>Your workspace, the events you create, and the people you invite to your team.</li>
              <li>The bank account you add for payouts. The account name comes from your bank through Flutterwave, so we can check it is yours.</li>
              <li>Planning details you enter: tasks, budgets, vendors and their phone numbers.</li>
              <li>For a couple&apos;s page: names, your story, programme, photos you upload and, if you add them, your bank details for gifts.</li>
            </ul>
            <p className="mt-6"><strong>If you are a guest:</strong></p>
            <ul>
              <li>Your name and phone number, and your email if you give it (it is required for paid tickets, to send your receipt).</li>
              <li>Answers to the host&apos;s questions, such as transport, diet, plus-one or accessibility needs. Diet and accessibility answers can say something about your health, so only give what you are comfortable sharing; the host sees them to plan the day.</li>
              <li>Your ticket, its code and when it was scanned at the gate.</li>
              <li>Aso-ebi orders (the option, quantity and any sizes or notes you add) and cash gifts (amount, your name, your message and whether you chose to show them on the couple&apos;s page).</li>
            </ul>
            <p className="mt-4">
              We never see or store your card details. Payments happen on Flutterwave&apos;s checkout, and we only receive whether the payment succeeded, its
              amount and a reference.
            </p>
          </section>

          <section>
            <h2>Why we use it</h2>
            <ul>
              <li><strong>To run the event you signed up for</strong>: issue tickets, check guests in, take payments, send receipts and reminders, and pay hosts. This is necessary to provide the service you asked for, one of the lawful bases the NDPA recognises.</li>
              <li><strong>To keep the service safe</strong>: stop fraud, duplicate scans and payment abuse, and fix faults. This is our legitimate interest, and it never overrides your rights.</li>
              <li><strong>To meet the law</strong>: keep payment and payout records that financial and tax rules require.</li>
            </ul>
            <p className="mt-4">
              We do not sell personal data, show advertising, or use tracking or analytics tools. Hosts may message their own guests about their event;
              we do not send guests marketing from {APP_NAME}.
            </p>
          </section>

          <section>
            <h2>Who else handles it</h2>
            <p className="mt-4">We use a small number of service providers, each only for its job:</p>
            <ul>
              <li><strong>Supabase</strong>: our database and sign-in.</li>
              <li><strong>Vercel</strong>: hosts the website.</li>
              <li><strong>Flutterwave</strong>: card, bank transfer and USSD payments, bank account checks and payouts.</li>
              <li><strong>Termii</strong>: text messages (tickets, reminders, host messages).</li>
              <li><strong>Resend</strong>: email.</li>
              <li><strong>n8n</strong>: the automation that hands messages to Termii and Resend.</li>
              <li><strong>Google</strong>: only if you choose to sign in with Google.</li>
            </ul>
            <p className="mt-4">
              Some of these providers store data outside Nigeria. Where that happens we rely on the safeguards the NDPA allows for cross-border transfers,
              such as contractual protections. Hosts see their own guest list; other guests never see your phone number or email.
            </p>
          </section>

          <section>
            <h2>At the gate</h2>
            <p className="mt-4">
              So check-in keeps working when the network drops, the scanner saves the event&apos;s guest list (names, ticket types and answers) on the phone
              doing the scanning. Phones used through a gate link see only the last four digits of guests&apos; phone numbers. Turning a gate link off removes
              the list from that phone the next time it connects.
            </p>
          </section>

          <section>
            <h2>Cookies</h2>
            <p className="mt-4">We only use cookies the site needs to work:</p>
            <ul>
              <li>A sign-in cookie from Supabase, so you stay logged in.</li>
              <li><code className="font-sans font-semibold">ariya_org</code>, which remembers the workspace you last chose.</li>
              <li><code className="font-sans font-semibold">ariya_auth_next</code>, which remembers where to take you after signing in with Google, for up to 10 minutes.</li>
            </ul>
          </section>

          <section>
            <h2>How long we keep it</h2>
            <ul>
              <li>A host&apos;s account, workspace and events are kept until the host deletes them. Deleting an account deletes its workspace and events, with their guest lists.</li>
              <li>Guest details stay with the event for as long as the host keeps it.</li>
              <li>Payment and payout records are kept for as long as financial and tax rules require, even after an event is deleted.</li>
              <li>Photos on a couple&apos;s page stay until the couple removes them.</li>
            </ul>
          </section>

          <section>
            <h2>Your rights</h2>
            <p className="mt-4">Under the NDPA you can ask us to:</p>
            <ul>
              <li>tell you what personal data we hold about you and give you a copy;</li>
              <li>correct anything that is wrong;</li>
              <li>delete your data, where we don&apos;t have to keep it by law;</li>
              <li>stop or limit how we use it, or object to a use based on our legitimate interest;</li>
              <li>give you your data in a format you can take elsewhere.</li>
            </ul>
            <p className="mt-4">
              Write to {contact}. We will reply as soon as we can, and within the time the NDPA allows. If you are unhappy with our answer, you can complain to the Nigeria Data Protection
              Commission at <a href="https://ndpc.gov.ng" className="font-semibold text-brand underline underline-offset-2" target="_blank" rel="noopener">ndpc.gov.ng</a>.
            </p>
          </section>

          <section>
            <h2>Security</h2>
            <p className="mt-4">
              Everything travels over HTTPS. In the database, every table is locked so each host, admin and staff member can reach only what their role
              allows, and payment records cannot be changed from the browser. If a breach ever puts your data at risk, we will tell the Commission and
              the people affected as the NDPA requires.
            </p>
          </section>

          <section>
            <h2>Children</h2>
            <p className="mt-4">
              {APP_NAME} is for adults. Hosts may register children as guests (for example a child&apos;s aso-ebi outfit) only as their parent or guardian,
              or with a parent&apos;s or guardian&apos;s agreement.
            </p>
          </section>

          <section>
            <h2>Changes</h2>
            <p className="mt-4">
              If we change how we use personal data, we will update this page and its date, and tell hosts by email before a significant change takes effect.
            </p>
          </section>
        </div>
      </main>
    </div>
  );
}
