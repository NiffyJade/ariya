"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export type NavItem = { href: string; label: string };

// Top navigation with the current section highlighted
export function DashNav({ items }: { items: NavItem[] }) {
  const pathname = usePathname();
  const active = (href: string) => (href === "/dashboard" ? pathname === "/dashboard" || pathname.startsWith("/dashboard/events") : pathname.startsWith(href));
  return (
    <nav className="-mx-1 flex gap-1 overflow-x-auto px-1 text-sm font-semibold" aria-label="Main">
      {items.map((i) => (
        <Link
          key={i.href}
          href={i.href}
          aria-current={active(i.href) ? "page" : undefined}
          className={`whitespace-nowrap rounded-full px-3.5 py-2.5 transition pointer-fine:md:py-1.5 ${active(i.href) ? "bg-ink text-paper shadow-sm" : "text-ink/60 hover:bg-ink/5 hover:text-ink"}`}
        >
          {i.label}
        </Link>
      ))}
    </nav>
  );
}
