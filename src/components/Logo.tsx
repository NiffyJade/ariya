import Link from "next/link";
import { APP_NAME } from "@/lib/config";

// An arch (a doorway to the celebration) with a gold spark, beside the wordmark
export function LogoMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" className="shrink-0">
      <rect width="32" height="32" rx="9" fill="#0a5c40" />
      <rect x="0.5" y="0.5" width="31" height="31" rx="8.5" fill="none" stroke="#fff" strokeOpacity="0.14" />
      <path className="logo-draw" d="M9.5 24.5v-8.2a6.5 6.5 0 0 1 13 0v8.2" fill="none" stroke="#fffdf8" strokeWidth="2.4" strokeLinecap="round" />
      <circle cx="16" cy="17.2" r="2" fill="#e6d29f" />
    </svg>
  );
}

export function Logo({ href = "/", tone = "dark" }: { href?: string; tone?: "dark" | "light" }) {
  return (
    <Link href={href} className={`inline-flex min-h-10 items-center gap-2.5 ${tone === "light" ? "text-paper" : "text-ink"}`} aria-label={`${APP_NAME} home`}>
      <LogoMark />
      <span className="display text-[22px] font-semibold leading-none tracking-[-0.03em]">{APP_NAME.toLowerCase()}</span>
    </Link>
  );
}
