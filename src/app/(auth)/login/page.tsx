import type { Metadata } from "next";
import { AuthForm } from "../AuthForm";

export const metadata: Metadata = { title: "Log in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; verified?: string; error?: string }> }) {
  const { next, verified, error } = await searchParams;
  return (
    <>
      <h1 className="mb-1 text-xl font-bold">Welcome back</h1>
      <p className="mb-6 text-sm text-muted">Log in to manage your events.</p>
      {verified && <p className="mb-4 rounded-lg bg-brand-soft p-3 text-sm text-brand-dark">Email verified. You can log in now.</p>}
      {error && <p className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-danger">That link has expired. Log in, or sign up again for a fresh link.</p>}
      <AuthForm mode="login" next={next} />
    </>
  );
}
