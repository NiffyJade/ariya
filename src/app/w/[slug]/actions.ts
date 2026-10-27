"use server";

import { startAsoEbiOrder, startGift, type CheckoutResult } from "@/lib/wedding";

// Both create a pending order or gift and return the Flutterwave checkout link. Nothing is
// confirmed (or announced to n8n) until the payment is verified.
export async function orderAsoEbi(eventId: string, _: CheckoutResult | null, form: FormData): Promise<CheckoutResult> {
  return startAsoEbiOrder(eventId, form);
}

export async function sendGift(eventId: string, _: CheckoutResult | null, form: FormData): Promise<CheckoutResult> {
  return startGift(eventId, form);
}
