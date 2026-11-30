"use client";

import { PrivacyNote } from "@/components/PrivacyNote";
import Link from "next/link";
import { startTransition, useActionState } from "react";
import { useFormStatus } from "react-dom";
import { continueWithGoogle, login, signup, type AuthState } from "./actions";

function GoogleButton() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className="btn-ghost w-full" disabled={pending}>
      <svg aria-hidden="true" viewBox="0 0 48 48" className="size-5">
        <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34.1 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
        <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34.1 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
        <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
        <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
      </svg>
      {pending ? "Opening Google…" : "Continue with Google"}
    </button>
  );
}

export function AuthForm({ mode, next }: { mode: "login" | "signup"; next?: string }) {
  const [state, action, pending] = useActionState<AuthState, FormData>(mode === "login" ? login : signup, {});

  if (state.message) {
    return <p className="rounded-xl bg-brand-soft p-4 text-sm font-medium text-brand-dark">{state.message}</p>;
  }

  return (
    <>
      <form action={continueWithGoogle}>
        {next && <input type="hidden" name="next" value={next} />}
        <GoogleButton />
      </form>
      <div className="my-6 flex items-center gap-3 text-xs font-medium uppercase tracking-wider text-muted" aria-hidden="true">
        <span className="h-px flex-1 bg-line" />
        or with email
        <span className="h-px flex-1 bg-line" />
      </div>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          startTransition(() => action(data));
        }}
      >
        {next && <input type="hidden" name="next" value={next} />}
        {mode === "signup" && (
          <div>
            <label className="label" htmlFor="fullName">Your name</label>
            <input className="field" id="fullName" name="fullName" autoComplete="name" required />
          </div>
        )}
        <div>
          <label className="label" htmlFor="email">Email</label>
          <input className="field" id="email" name="email" type="email" autoComplete="email" required />
        </div>
        <div>
          <label className="label" htmlFor="password">Password</label>
          <input
            className="field"
            id="password"
            name="password"
            type="password"
            minLength={8}
            autoComplete={mode === "login" ? "current-password" : "new-password"}
            required
          />
        </div>
        {state.error && <p key={state.error} className="text-sm text-danger [animation:shake_0.45s]" role="alert">{state.error}</p>}
        <button type="submit" className="btn-primary w-full" disabled={pending}>
          {pending ? "Please wait…" : mode === "login" ? "Log in" : "Create account"}
        </button>
        {mode === "signup" && <PrivacyNote>By creating an account you agree to how we handle your data, as set out in our</PrivacyNote>}
        <p className="text-center text-sm text-muted">
          {mode === "login" ? (
            <>New here? <Link className="font-semibold text-brand" href={next ? `/signup?next=${encodeURIComponent(next)}` : "/signup"}>Create an account</Link></>
          ) : (
            <>Have an account? <Link className="font-semibold text-brand" href={next ? `/login?next=${encodeURIComponent(next)}` : "/login"}>Log in</Link></>
          )}
        </p>
      </form>
    </>
  );
}
