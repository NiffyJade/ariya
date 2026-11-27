import { signout } from "@/app/(auth)/actions";
import { DashNav, DashTabBar, type NavItem } from "@/components/DashNav";
import { Logo } from "@/components/Logo";
import { getWorkspace } from "@/lib/workspace";
import { switchWorkspace } from "./actions";

const ROLE_LABEL = { owner: "Owner", admin: "Admin", staff: "Staff" } as const;

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const { org, user, canManage, role, workspaces } = await getWorkspace();
  const items: NavItem[] = [
    { href: "/dashboard", label: "Events", icon: "events" },
    ...(canManage
      ? ([
          { href: "/dashboard/vendors", label: "Vendors", icon: "vendors" },
          { href: "/dashboard/team", label: "Team", icon: "team" },
          { href: "/dashboard/credits", label: "Credits", icon: "credits" },
        ] as const)
      : []),
    ...(role === "owner" ? ([{ href: "/dashboard/payouts", label: "Payouts", icon: "payouts" }] as const) : []),
  ];
  const initial = (String(user.user_metadata?.full_name ?? user.email ?? "A").trim()[0] ?? "A").toUpperCase();

  return (
    <div className="min-h-dvh">
      {/* Solid enough that page titles don't show through it as they scroll underneath */}
      <header className="sticky top-0 z-40 border-b border-line/80 bg-canvas/92 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center gap-7 px-4 py-2.5 sm:px-6 md:py-3">
          <Logo href="/dashboard" />
          <div className="hidden md:block"><DashNav items={items} /></div>
          <div className="ml-auto flex min-w-0 items-center gap-2 text-sm">
            {workspaces.length > 1 ? (
              <details className="relative">
                <summary className="flex max-w-36 sm:max-w-52 cursor-pointer list-none items-center gap-1.5 truncate rounded-full border border-line bg-paper px-3.5 py-2.5 font-semibold text-ink/75 transition pointer-fine:md:py-1.5 hover:border-ink/25 [&::-webkit-details-marker]:hidden" title={user.email}>
                  <span className="truncate">{org.name}</span> <span className="text-[10px]">▾</span>
                </summary>
                <ul className="absolute right-0 z-10 mt-2 w-64 rounded-2xl border border-line bg-paper p-1.5 shadow-lift" aria-label="Switch workspace">
                  {workspaces.map((w) => (
                    <li key={w.id}>
                      <form action={switchWorkspace.bind(null, w.id)}>
                        <button className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left transition hover:bg-canvas ${w.id === org.id ? "font-semibold text-brand" : ""}`}>
                          <span className="truncate">{w.name}</span>
                          <span className="shrink-0 text-xs text-muted">{ROLE_LABEL[w.role]}</span>
                        </button>
                      </form>
                    </li>
                  ))}
                </ul>
              </details>
            ) : (
              <span className="hidden max-w-48 truncate rounded-full border border-line bg-paper px-3.5 py-1.5 font-semibold text-ink/75 sm:inline" title={user.email}>{org.name}</span>
            )}
            <span className="grid size-8 place-items-center rounded-full bg-brand text-[13px] font-bold text-white" aria-hidden="true" title={user.email}>{initial}</span>
            <form action={signout}>
              <button className="rounded-full px-3 py-2.5 font-semibold text-ink/60 pointer-fine:md:py-1.5 transition hover:bg-ink/5 hover:text-ink">Log out</button>
            </form>
          </div>
        </div>
      </header>
      <main className={`mx-auto max-w-6xl px-4 pt-6 sm:px-6 sm:pt-10 md:pb-10 ${items.length > 1 ? "pb-[calc(6rem+env(safe-area-inset-bottom))]" : "pb-8"}`}>{children}</main>
      <DashTabBar items={items} />
    </div>
  );
}
