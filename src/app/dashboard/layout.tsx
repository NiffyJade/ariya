import Link from "next/link";
import { signout } from "@/app/(auth)/actions";
import { Logo } from "@/components/Logo";
import { getWorkspace } from "@/lib/workspace";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const { org, user, canManage, role } = await getWorkspace();
  return (
    <div className="min-h-dvh">
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-3">
          <div className="flex items-center gap-6">
            <Logo href="/dashboard" />
            <nav className="flex gap-4 text-sm font-medium text-muted">
              <Link href="/dashboard" className="hover:text-ink">Events</Link>
              {canManage && <Link href="/dashboard/vendors" className="hover:text-ink">Vendors</Link>}
              {canManage && <Link href="/dashboard/credits" className="hover:text-ink">Credits</Link>}
              {role === "owner" && <Link href="/dashboard/payouts" className="hover:text-ink">Payouts</Link>}
            </nav>
          </div>
          <div className="flex items-center gap-3 text-sm">
            <span className="hidden max-w-48 truncate text-muted sm:inline" title={user.email}>{org.name}</span>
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
