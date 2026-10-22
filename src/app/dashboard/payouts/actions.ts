"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { listBanks, resolveAccount } from "@/lib/flutterwave";
import { nairaToKobo } from "@/lib/format";
import { flushOutboxSoon } from "@/lib/outbox";
import { createAdminClient } from "@/lib/supabase/server";
import { getWorkspace } from "@/lib/workspace";

export type FormState = { error?: string; message?: string };

const PAYOUT_ERRORS: Record<string, string> = {
  NO_PAYOUT_ACCOUNT: "Add your bank account first.",
  BELOW_MINIMUM: "The minimum payout is ₦1,000.",
  INSUFFICIENT_BALANCE: "That's more than your available balance.",
  FORBIDDEN: "Only the workspace owner can request payouts.",
};

export async function saveBankAccount(_: FormState, form: FormData): Promise<FormState> {
  const { org, role } = await getWorkspace();
  if (role !== "owner") return { error: "Only the workspace owner can change the payout account." };

  const bankCode = String(form.get("bankCode") ?? "");
  const accountNumber = String(form.get("accountNumber") ?? "").replace(/\s+/g, "");
  if (!/^\d{10}$/.test(accountNumber)) return { error: "Account numbers are 10 digits (NUBAN)." };

  const bank = (await listBanks()).find((b) => b.code === bankCode);
  if (!bank) return { error: "Choose your bank." };

  let accountName: string;
  try {
    accountName = await resolveAccount(accountNumber, bank.code);
  } catch {
    return { error: "We couldn't verify that account. Check the number and bank." };
  }

  // Written with the service role: the name comes from the bank, not from the form
  const { error } = await createAdminClient()
    .from("payout_accounts")
    .upsert({ org_id: org.id, bank_code: bank.code, bank_name: bank.name, account_number: accountNumber, account_name: accountName, updated_at: new Date().toISOString() });
  if (error) {
    console.error("payout account save failed", error);
    return { error: "Could not save the account. Please try again." };
  }
  revalidatePath("/dashboard/payouts");
  return { message: `Saved: ${accountName}` };
}

export async function requestPayout(_: FormState, form: FormData): Promise<FormState> {
  const { supabase, org } = await getWorkspace();
  const amountKobo = nairaToKobo(String(form.get("amount") ?? ""));
  if (!amountKobo) return { error: "Enter an amount." };

  const { error } = await supabase.rpc("request_payout", { p_org: org.id, p_amount_kobo: amountKobo });
  if (error) {
    const code = Object.keys(PAYOUT_ERRORS).find((k) => error.message.includes(k));
    if (!code) console.error("request_payout failed", error);
    return { error: code ? PAYOUT_ERRORS[code] : "Could not request the payout. Please try again." };
  }
  after(flushOutboxSoon);
  revalidatePath("/dashboard/payouts");
  return { message: "Payout requested. We'll email you when it's sent, usually within 1 business day." };
}
