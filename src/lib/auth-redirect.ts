// Where to send someone after they sign in. Shared by the auth actions and the OAuth callback.

// Holds the post-sign-in path across the round trip to Google, so the OAuth redirect URL stays exactly /auth/callback.
export const AUTH_NEXT_COOKIE = "ariya_auth_next";

// Only same-site paths: never let ?next= send someone to another origin.
export function safeNext(next: unknown) {
  const value = typeof next === "string" ? next : "";
  return value.startsWith("/") && !value.startsWith("//") ? value : "/dashboard";
}
