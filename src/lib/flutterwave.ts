import "server-only";
import { timingSafeEqual } from "node:crypto";
import { env } from "@/lib/env";

// FLW_API_BASE exists only so the end-to-end tests can point at a local fake (scripts/flw-mock.mjs).
// Never set it in production.
const API = process.env.FLW_API_BASE || "https://api.flutterwave.com/v3";

type FlwResponse<T> = { status: "success" | "error"; message: string; data: T };

export type FlwTransaction = {
  id: number;
  tx_ref: string;
  status: string; // "successful" | "failed" | "pending"
  amount: number; // naira
  currency: string;
  customer?: { email?: string; phone_number?: string; name?: string };
};

async function flw<T>(path: string, init?: RequestInit): Promise<FlwResponse<T>> {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${env.flutterwaveSecretKey()}`,
      "Content-Type": "application/json",
      ...init?.headers,
    },
    cache: "no-store",
  });
  const body = (await res.json().catch(() => null)) as FlwResponse<T> | null;
  if (!res.ok || !body || body.status !== "success") {
    throw new Error(`Flutterwave ${path} failed: ${body?.message ?? res.status}`);
  }
  return body;
}

// Hosted checkout: card, bank transfer and USSD. Returns the URL to send the guest to.
export async function createPaymentLink(input: {
  txRef: string;
  amountKobo: number;
  redirectUrl: string;
  customer: { name: string; email: string; phone: string };
  title: string;
  description: string;
  meta: Record<string, string>;
}) {
  const body = await flw<{ link: string }>("/payments", {
    method: "POST",
    body: JSON.stringify({
      tx_ref: input.txRef,
      amount: (input.amountKobo / 100).toFixed(2),
      currency: "NGN",
      redirect_url: input.redirectUrl,
      payment_options: "card,banktransfer,ussd",
      customer: { name: input.customer.name, email: input.customer.email, phonenumber: input.customer.phone },
      customizations: { title: input.title, description: input.description },
      meta: input.meta,
    }),
  });
  return body.data.link;
}

// Never trust redirect query params or webhook bodies: always re-fetch from Flutterwave.
export async function verifyTransaction(transactionId: string) {
  const body = await flw<FlwTransaction>(`/transactions/${encodeURIComponent(transactionId)}/verify`);
  return body.data;
}

export async function verifyByReference(txRef: string) {
  const body = await flw<FlwTransaction>(`/transactions/verify_by_reference?tx_ref=${encodeURIComponent(txRef)}`);
  return body.data;
}

export type Bank = { code: string; name: string };

// Nigerian banks and fintechs that accept transfers. Cached for a day.
export async function listBanks(): Promise<Bank[]> {
  const res = await fetch(`${API}/banks/NG`, {
    headers: { Authorization: `Bearer ${env.flutterwaveSecretKey()}` },
    next: { revalidate: 86_400 },
  });
  const body = (await res.json().catch(() => null)) as FlwResponse<{ code: string; name: string }[]> | null;
  if (!res.ok || body?.status !== "success") throw new Error(`Flutterwave /banks failed: ${body?.message ?? res.status}`);
  return body.data.map((b) => ({ code: b.code, name: b.name.trim() })).sort((a, b) => a.name.localeCompare(b.name));
}

// Returns the registered account name, so payouts go to the account the organizer expects.
export async function resolveAccount(accountNumber: string, bankCode: string) {
  const body = await flw<{ account_number: string; account_name: string }>("/accounts/resolve", {
    method: "POST",
    body: JSON.stringify({ account_number: accountNumber, account_bank: bankCode }),
  });
  return body.data.account_name;
}

export function isPaid(tx: FlwTransaction) {
  return tx.status === "successful" && tx.currency === "NGN";
}

export function webhookHashMatches(received: string | null) {
  if (!received) return false;
  const expected = Buffer.from(env.flutterwaveWebhookHash());
  const actual = Buffer.from(received);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
