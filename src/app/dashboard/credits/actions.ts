"use server";

import { redirect } from "next/navigation";
import { CREDIT_PACKS } from "@/lib/config";
import { startCreditsCheckout } from "@/lib/registration";
import { getWorkspace } from "@/lib/workspace";

export async function buyCredits(packId: string) {
  const { org, user, canManage } = await getWorkspace();
  if (!canManage) throw new Error("Not allowed");
  const pack = CREDIT_PACKS.find((p) => p.id === packId);
  if (!pack) throw new Error("Unknown credit pack");

  const url = await startCreditsCheckout({
    orgId: org.id,
    credits: pack.credits,
    priceKobo: pack.priceKobo,
    customer: { name: (user.user_metadata?.full_name as string | undefined) ?? org.name, email: user.email! },
  });
  redirect(url);
}
