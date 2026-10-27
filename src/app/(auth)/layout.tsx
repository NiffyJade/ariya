import Link from "next/link";
import { LogoMark, Logo } from "@/components/Logo";
import { Sparkles } from "@/components/Sparkles";
import { APP_NAME } from "@/lib/config";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[1.05fr_1fr]">
      <aside className="surface-night relative hidden overflow-hidden lg:flex lg:flex-col lg:justify-between lg:p-14">
        <Sparkles />
        <div aria-hidden="true" className="absolute -bottom-32 -left-24 size-[420px] rounded-full border border-champagne/15" />
        <div aria-hidden="true" className="absolute -bottom-12 -left-4 size-[260px] rounded-full border border-champagne/15" />
        <Link href="/" className="relative inline-flex items-center gap-2.5 text-paper">
          <LogoMark size={30} />
          <span className="display text-2xl font-semibold tracking-[-0.03em]">{APP_NAME.toLowerCase()}</span>
        </Link>
        <div className="relative max-w-md">
          <p className="eyebrow !text-champagne">Event ops for Nigeria</p>
          <p className="display mt-5 text-5xl leading-[1.05]">
            Every guest in. <span className="display-italic text-champagne">Every naira accounted for.</span>
          </p>
          <ul className="mt-10 space-y-3 text-[15px] text-paper/70">
            {["One link for RSVPs, tickets, aso-ebi and gifts", "Card, transfer and USSD through Flutterwave", "QR check-in that works offline"].map((t) => (
              <li key={t} className="flex items-center gap-3">
                <span className="size-1.5 rounded-full bg-champagne" />
                {t}
              </li>
            ))}
          </ul>
        </div>
        <p className="relative text-sm text-paper/40">Built for weddings, owambes and everything in between.</p>
      </aside>

      <main className="flex flex-col justify-center px-5 py-12 sm:px-12">
        <div className="mx-auto w-full max-w-sm">
          <div className="mb-8 lg:hidden"><Logo /></div>
          {children}
        </div>
      </main>
    </div>
  );
}
