import Link from "next/link";

type Tab = "page" | "aso-ebi" | "gifts";

// Tabs for the couple's page admin. Owners and admins only, so there is no staff variant.
export function WeddingTabs({ eventId, eventTitle, active }: { eventId: string; eventTitle: string; active: Tab }) {
  const tab = (key: Tab, label: string, href: string) => (
    <Link
      href={href}
      className={`border-b-2 px-1 py-3 text-sm font-semibold ${active === key ? "border-brand text-brand" : "border-transparent text-muted hover:text-ink"}`}
      aria-current={active === key ? "page" : undefined}
    >
      {label}
    </Link>
  );
  const root = `/dashboard/events/${eventId}/wedding`;
  return (
    <>
      <Link href={`/dashboard/events/${eventId}`} className="tap text-sm text-muted hover:text-ink">← {eventTitle}</Link>
      <nav className="mb-6 mt-3 flex gap-5 border-b border-line" aria-label="Couple's page">
        {tab("page", "Page", root)}
        {tab("aso-ebi", "Aso-ebi", `${root}/aso-ebi`)}
        {tab("gifts", "Gifts", `${root}/gifts`)}
      </nav>
    </>
  );
}
