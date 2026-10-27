import type { Metadata } from "next";
import { AuthForm } from "../AuthForm";

export const metadata: Metadata = { title: "Create account" };

export default async function SignupPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  return (
    <>
      <h1 className="mb-1 text-xl font-bold">Create your account</h1>
      <p className="mb-6 text-sm text-muted">{next?.startsWith("/invite/") ? "Create an account, then open your invite link again to join." : "Set up your first event in a few minutes."}</p>
      <AuthForm mode="signup" next={next} />
    </>
  );
}
