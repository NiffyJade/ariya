import { NextResponse, type NextRequest } from "next/server";
import { AUTH_NEXT_COOKIE, safeNext } from "@/lib/auth-redirect";
import { createClient } from "@/lib/supabase/server";

// Lands here with a PKCE code from either an email verification link or Google sign-in.
// A Google sign-in started from our "Continue with Google" button, which left the AUTH_NEXT_COOKIE behind.
export async function GET(request: NextRequest) {
  const nextCookie = request.cookies.get(AUTH_NEXT_COOKIE)?.value;
  const viaGoogle = nextCookie !== undefined;
  const next = safeNext(nextCookie);

  const to = (path: string) => {
    const response = NextResponse.redirect(new URL(path, request.url));
    if (viaGoogle) response.cookies.delete(AUTH_NEXT_COOKIE);
    return response;
  };
  const googleFailed = () => to(`/login?error=google${next === "/dashboard" ? "" : `&next=${encodeURIComponent(next)}`}`);

  const code = request.nextUrl.searchParams.get("code");
  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) return to(next);
    if (viaGoogle) return googleFailed();
    // Opened on a different device from signup: the account is verified, but there's no session here.
    return to("/login?verified=1");
  }
  // No code: Google was cancelled or refused (?error=access_denied), or an email link was mangled.
  return viaGoogle ? googleFailed() : to("/login?error=link");
}
