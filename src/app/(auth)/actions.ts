"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { env } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";

export type AuthState = { error?: string; message?: string };

const credentials = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email address."),
  password: z.string().min(8, "Password must be at least 8 characters."),
});

function safeNext(next: FormDataEntryValue | null) {
  const value = typeof next === "string" ? next : "";
  return value.startsWith("/") && !value.startsWith("//") ? value : "/dashboard";
}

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

export async function signout() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
