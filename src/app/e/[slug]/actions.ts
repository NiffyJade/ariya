"use server";

import { after } from "next/server";
import { flushOutboxSoon } from "@/lib/outbox";
import { registerGuest, type RegisterResult } from "@/lib/registration";

export async function register(eventId: string, _: RegisterResult | null, form: FormData): Promise<RegisterResult> {
  const result = await registerGuest(eventId, form);
  if (result.ok && result.kind === "ticket") after(flushOutboxSoon);
  return result;
}
