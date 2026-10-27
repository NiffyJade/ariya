import Link from "next/link";
import { signout } from "@/app/(auth)/actions";
import { Logo } from "@/components/Logo";
import { getWorkspace } from "@/lib/workspace";
import { switchWorkspace } from "./actions";

const ROLE_LABEL = { owner: "Owner", admin: "Admin", staff: "Staff" } as const;

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const { org, user, canManage, role, workspaces } = await getWorkspace();
  return (
    <div className="min-h-dvh">
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-3">
          <div className="flex items-center gap-6">
            <Logo href="/dashboard" />
            <nav className="flex gap-4 text-sm font-medium text-muted">
              <Link href="/dashboard" className="hover:text-ink">Events</Link>
              {canManage && <Link href="/dashboard/vendors" className="hover:text-ink">Vendors</Link>}
              {canManage && <Link href="/dashboard/team" className="hover:text-ink">Team</Link>}
              {canManage && <Link href="/dashboard/credits" className="hover:text-ink">Credits</Link>}
              {role === "owner" && <Link href="/dashboard/payouts" className="hover:text-ink">Payouts</Link>}
            </nav>
          </div>
          <div className="flex items-center gap-3 text-sm">
            {workspaces.length > 1 ? (
              <details className="relative">
                <summary className="max-w-48 cursor-pointer truncate text-muted hover:text-ink" title={user.email}>{org.name} ▾</summary>
                <ul className="absolute right-0 z-10 mt-2 w-64 rounded-lg border border-line bg-white p-1 shadow-lg" aria-label="Switch workspace">
                  {workspaces.map((w) => (
                    <li key={w.id}>
                      <form action={switchWorkspace.bind(null, w.id)}>
                        <button className={`flex w-full items-center justify-between gap-2 rounded-md px-3 py-2 text-left hover:bg-canvas ${w.id === org.id ? "font-semibold text-brand" : ""}`}>
                          <span className="truncate">{w.name}</span>
                          <span className="shrink-0 text-xs text-muted">{ROLE_LABEL[w.role]}</span>
                        </button>
                      </form>
                    </li>
                  ))}
                </ul>
              </details>
            ) : (
              <span className="hidden max-w-48 truncate text-muted sm:inline" title={user.email}>{org.name}</span>
            )}
            <form action={signout}>
              <button className="font-medium text-muted hover:text-ink">Log out</button>
            </form>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-8">{children}</main>
    </div>
  );
}
