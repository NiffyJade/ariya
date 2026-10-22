import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Logo } from "@/components/Logo";
import { formatEventDate, formatNaira } from "@/lib/format";
import { getResumableCheckout } from "@/lib/registration";
import { ResumeButton } from "./ResumeButton";

export const metadata: Metadata = { title: "Complete your payment", robots: { index: false, follow: false } };

// Landing page for payment.abandoned nudges. Checkout is only created when the
// guest taps the button, so link-preview bots don't create payments.
export default async function ResumePaymentPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const checkout = await getResumableCheckout(token);
  if (!checkout) notFound();
  if (checkout.status === "confirmed" && checkout.ticketToken) redirect(`/t/${checkout.ticketToken}`);

  const closed = checkout.status !== "pending" || checkout.event.status !== "published" || new Date(checkout.event.starts_at) < new Date();

  return (
    <main className="mx-auto max-w-sm px-4 py-10">
      <div className="mb-6 text-center">
        <Logo />
      </div>
      <div className="card p-6">
        <p className="text-sm text-muted">Hi {checkout.guestName.split(" ")[0]}, your spot is waiting</p>
        <h1 className="mt-1 text-xl font-bold">{checkout.event.title}</h1>
        <p className="text-sm text-muted">{formatEventDate(checkout.event.starts_at)}</p>
        <div className="mt-4 flex justify-between rounded-lg bg-canvas p-3 text-sm font-medium">
          <span>{checkout.ticketName}</span>
          <span>{formatNaira(checkout.amountKobo)}</span>
        </div>
        {closed ? (
          <p className="mt-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Registration for this event is closed.</p>
        ) : (
          <div className="mt-4">
            <ResumeButton token={token} amount={formatNaira(checkout.amountKobo)} />
          </div>
        )}
      </div>
    </main>
  );
}
