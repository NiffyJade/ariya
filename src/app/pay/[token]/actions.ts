"use server";

import { resumeCheckout, type RegisterResult } from "@/lib/registration";

export async function resume(token: string): Promise<RegisterResult> {
  return resumeCheckout(token);
}
