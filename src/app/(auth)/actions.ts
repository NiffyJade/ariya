"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { AUTH_NEXT_COOKIE, safeNext } from "@/lib/auth-redirect";
import { env } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";

export type AuthState = { error?: string; message?: string };

const credentials = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email address."),
  password: z.string().min(8, "Password must be at least 8 characters."),
});

export async function login(_: AuthState, form: FormData): Promise<AuthState> {
  const parsed = credentials.safeParse({ email: form.get("email"), password: form.get("password") });
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) {
    return {
      error: error.message.includes("not confirmed")
        ? "Please verify your email first. Check your inbox for the link."
        : "Wrong email or password.",
    };
  }
  redirect(safeNext(form.get("next")));
}

export async function signup(_: AuthState, form: FormData): Promise<AuthState> {
  const parsed = credentials
    .extend({ fullName: z.string().trim().min(2, "Enter your name.").max(80) })
    .safeParse({ email: form.get("email"), password: form.get("password"), fullName: form.get("fullName") });
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: {
      emailRedirectTo: `${env.appUrl()}/auth/callback`,
      data: { full_name: parsed.data.fullName },
    },
  });
  if (error) return { error: error.message };
  // For an address that already has an account Supabase reports success but sends nothing and returns no identities.
  // Say so, rather than leaving the person waiting for an email that will never come.
  if (data.user && data.user.identities?.length === 0) return { error: "That email already has an account. Log in instead, or use a different email." };
  const fromInvite = String(form.get("next") ?? "").startsWith("/invite/");
  return { message: fromInvite ? "Check your email and verify your account, then open your invite link again to join." : "Check your email for a link to verify your account." };
}

// One button for both login and signup: Google signs in an existing account, or creates one on first use.
// The profile trigger reads full_name, which Supabase fills from the Google profile.
export async function continueWithGoogle(form: FormData) {
  const next = safeNext(form.get("next"));
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: `${env.appUrl()}/auth/callback` },
  });
  if (error || !data.url) redirect(`/login?error=google${next === "/dashboard" ? "" : `&next=${encodeURIComponent(next)}`}`);

  (await cookies()).set(AUTH_NEXT_COOKIE, next, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 10,
  });
  redirect(data.url);
}

export async function signout() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
