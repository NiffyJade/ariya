import type { Metadata } from "next";
import Link from "next/link";
import { Logo } from "@/components/Logo";
import { createAdminClient, requireUser } from "@/lib/supabase/server";
import { acceptInvite } from "./actions";

// An invite link is a secret: keep it out of search engines and keep the preview generic.
export const metadata: Metadata = { title: "You're invited", robots: { index: false, follow: false } };

const ROLE_TEXT = {
  admin: "manage events, guests, budgets and credits (not payouts)",
  staff: "see events and guests, tick off tasks and run check-in",
} as const;

type Info = { org_id: string; org_name: string; role: "admin" | "staff"; label: string; email_locked: boolean; status: "valid" | "used" | "revoked" | "expired" };

export default async function InvitePage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ error?: string }> }) {
  const [{ token }, { error }] = await Promise.all([params, searchParams]);
  const { data } = /^[a-f0-9]{36}$/.test(token) ? await createAdminClient().rpc("invite_info", { p_token: token }) : { data: null };
  const info = (data as Info[] | null)?.[0];
  const { user } = await requireUser();
  const next = encodeURIComponent(`/invite/${token}`);

  return (
    <main className="mx-auto max-w-sm px-4 py-10">
      <div className="mb-6 text-center"><Logo /></div>
      <div className="card p-6">
        {!info || info.status !== "valid" ? (
          <>
            <h1 className="text-lg font-bold">This invite isn&apos;t active</h1>
            <p className="mt-2 text-sm text-muted">
              {info?.status === "used" ? "It has already been used." : info?.status === "expired" ? "It has expired." : info?.status === "revoked" ? "It was turned off." : "The link isn't valid."} Ask whoever invited you for a new one.
            </p>
          </>
        ) : (
          <>
            <p className="text-sm text-muted">You&apos;re invited to join</p>
            <h1 className="text-xl font-bold">{info.org_name}</h1>
            <p className="mt-2 text-sm">
              as <strong className="capitalize">{info.role}</strong>: you&apos;ll be able to {ROLE_TEXT[info.role]}.
            </p>
            {error && <p className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-danger" role="alert">{error}</p>}
            {user ? (
              <form action={acceptInvite.bind(null, token)} className="mt-5 space-y-2">
                <button className="btn-primary w-full py-3 text-base">Join {info.org_name}</button>
                <p className="text-center text-xs text-muted">Signed in as {user.email}</p>
              </form>
            ) : (
              <div className="mt-5 space-y-2">
                <Link href={`/login?next=${next}`} className="btn-primary w-full py-3 text-base">Log in to join</Link>
                <Link href={`/signup?next=${next}`} className="btn-ghost w-full py-3 text-base">Create an account</Link>
                <p className="pt-1 text-center text-xs text-muted">
                  {info.email_locked ? "Use the email address this invite was sent to. " : ""}After signing up and verifying your email, open this link again to join.
                </p>
              </div>
            )}
          </>
        )}
      </div>
    </main>
  );
}
