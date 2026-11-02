import Link from "next/link";

// Tabs shared by the planning pages of an event. Budget is only for owners and admins.
export function PlanTabs({ eventId, eventTitle, active, canManage }: { eventId: string; eventTitle: string; active: "tasks" | "budget"; canManage: boolean }) {
  const tab = (key: "tasks" | "budget", label: string) => (
    <Link
      href={`/dashboard/events/${eventId}/${key}`}
      className={`border-b-2 px-1 py-3 text-sm font-semibold ${active === key ? "border-brand text-brand" : "border-transparent text-muted hover:text-ink"}`}
      aria-current={active === key ? "page" : undefined}
    >
      {label}
    </Link>
  );
  return (
    <>
      <Link href={`/dashboard/events/${eventId}`} className="tap text-sm text-muted hover:text-ink">← {eventTitle}</Link>
      <nav className="mb-6 mt-3 flex gap-5 border-b border-line" aria-label="Planning">
        {tab("tasks", "Tasks")}
        {canManage && tab("budget", "Budget")}
        {canManage && (
          <Link href="/dashboard/vendors" className="border-b-2 border-transparent px-1 py-3 text-sm font-semibold text-muted hover:text-ink">Vendors</Link>
        )}
      </nav>
    </>
  );
}
