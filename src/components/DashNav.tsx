"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { CalendarIcon, Coins, Store, Users, Wallet } from "@/components/icons";

export type NavItem = { href: string; label: string; icon: keyof typeof ICONS };

const ICONS = { events: CalendarIcon, vendors: Store, team: Users, credits: Coins, payouts: Wallet };

function useActive() {
  const pathname = usePathname();
  return (href: string) => (href === "/dashboard" ? pathname === "/dashboard" || pathname.startsWith("/dashboard/events") : pathname.startsWith(href));
}

// Top navigation on tablets and desktops, with the current section highlighted
export function DashNav({ items }: { items: NavItem[] }) {
  const active = useActive();
  return (
    <nav className="flex gap-1 text-sm font-semibold" aria-label="Main">
      {items.map((i) => (
        <Link
          key={i.href}
          href={i.href}
          aria-current={active(i.href) ? "page" : undefined}
          className={`whitespace-nowrap rounded-full px-3.5 py-2.5 transition pointer-fine:py-1.5 ${active(i.href) ? "bg-ink text-paper shadow-sm" : "text-ink/60 hover:bg-ink/5 hover:text-ink"}`}
        >
          {i.label}
        </Link>
      ))}
    </nav>
  );
}

// Phones: a tab bar under the thumb, so every section is one tap away and none is cut off at the edge
export function DashTabBar({ items }: { items: NavItem[] }) {
  const active = useActive();
  if (items.length < 2) return null;
  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-paper/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md md:hidden print:hidden"
      aria-label="Main"
    >
      <ul className="mx-auto flex max-w-md">
        {items.map((i) => {
          const Icon = ICONS[i.icon];
          const on = active(i.href);
          return (
            <li key={i.href} className="flex-1">
              <Link
                href={i.href}
                aria-current={on ? "page" : undefined}
                className={`flex flex-col items-center gap-1 pb-2 pt-2.5 text-xs font-semibold transition active:scale-95 ${on ? "text-brand" : "text-ink/50"}`}
              >
                <span className={`grid h-7 w-12 place-items-center rounded-full transition ${on ? "bg-brand-soft" : ""}`}>
                  <Icon className="size-[22px]" />
                </span>
                {i.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
