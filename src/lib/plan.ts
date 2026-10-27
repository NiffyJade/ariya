import "server-only";
import { redirect } from "next/navigation";
import { nairaToKobo } from "@/lib/format";
import { getEventAccess } from "@/lib/workspace";

// Planning forms redirect back with ?error=… so the message shows without client-side state
export function backTo(path: string, error?: string): never {
  redirect(error ? `${path}?error=${encodeURIComponent(error)}` : path);
}

const MAX_KOBO = 100_000_000_000; // ₦1 billion

// "" → null (not given); invalid → undefined; otherwise kobo
export function moneyField(value: FormDataEntryValue | null): number | null | undefined {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  const kobo = nairaToKobo(raw);
  if (kobo === null || kobo > MAX_KOBO) return undefined;
  return kobo;
}

export function textField(value: FormDataEntryValue | null, max: number) {
  return String(value ?? "").trim().slice(0, max);
}

export function dateField(value: FormDataEntryValue | null) {
  const raw = String(value ?? "").trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : null;
}

// Owners and admins only; everyone else is sent back to the event
export async function requireManager(eventId: string) {
  const ctx = await getEventAccess(eventId);
  if (!ctx.canManage) redirect(`/dashboard/events/${eventId}`);
  return ctx;
}
