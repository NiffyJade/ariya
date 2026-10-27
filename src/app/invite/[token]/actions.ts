"use server";

import { redirect } from "next/navigation";
import { rememberWorkspace } from "@/app/dashboard/actions";
import { createClient } from "@/lib/supabase/server";

const MESSAGES: Record<string, string> = {
  INVITE_INVALID: "This invite was already used, was turned off, or has expired. Ask for a new one.",
  EMAIL_MISMATCH: "This invite was made for a different email address. Log in with the one it was sent to.",
  TEAM_FULL: "This workspace is full (50 people).",
};

export async function acceptInvite(token: string) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/invite/${token}`)}`);

  const { data, error } = await supabase.rpc("accept_invite", { p_token: token });
  if (error) {
    const key = Object.keys(MESSAGES).find((k) => error.message.includes(k));
    if (!key) console.error("accept_invite failed", error);
    redirect(`/invite/${token}?error=${encodeURIComponent(key ? MESSAGES[key] : "Something went wrong. Please try again.")}`);
  }
  await rememberWorkspace((data as { org_id: string }).org_id);
  redirect("/dashboard");
}
