"use client";

import Link from "next/link";
import { startTransition, useActionState } from "react";
import { login, signup, type AuthState } from "./actions";

export function AuthForm({ mode, next }: { mode: "login" | "signup"; next?: string }) {
  const [state, action, pending] = useActionState<AuthState, FormData>(mode === "login" ? login : signup, {});

  if (state.message) {
    return <p className="rounded-xl bg-brand-soft p-4 text-sm font-medium text-brand-dark">{state.message}</p>;
  }

  return (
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
      <p className="text-center text-sm text-muted">
        {mode === "login" ? (
          <>New here? <Link className="font-semibold text-brand" href={next ? `/signup?next=${encodeURIComponent(next)}` : "/signup"}>Create an account</Link></>
        ) : (
          <>Have an account? <Link className="font-semibold text-brand" href={next ? `/login?next=${encodeURIComponent(next)}` : "/login"}>Log in</Link></>
        )}
      </p>
    </form>
  );
}
