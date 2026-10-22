import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

// Email verification links land here with a PKCE code.
export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) return NextResponse.redirect(new URL("/dashboard", request.url));
    // Opened on a different device from signup: the account is verified, but there's no session here.
    return NextResponse.redirect(new URL("/login?verified=1", request.url));
  }
  return NextResponse.redirect(new URL("/login?error=link", request.url));
}
