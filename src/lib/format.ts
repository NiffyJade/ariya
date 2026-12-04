import { parsePhoneNumberFromString } from "libphonenumber-js";
import { PLATFORM_FEE_CAP_KOBO, PLATFORM_FEE_PERCENT, TIMEZONE, WEDDING_FEE_CAP_KOBO, WEDDING_FEE_PERCENT } from "@/lib/config";

const naira = new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN", maximumFractionDigits: 0 });

export function formatNaira(kobo: number) {
  return naira.format(kobo / 100);
}

export function nairaToKobo(input: string | number) {
  const value = typeof input === "number" ? input : Number(String(input).replace(/[₦,\s]/g, ""));
  if (!Number.isFinite(value) || value < 0) return null;
  return Math.round(value * 100);
}

export function platformFeeKobo(priceKobo: number) {
  if (priceKobo <= 0) return 0;
  return Math.min(Math.round((priceKobo * PLATFORM_FEE_PERCENT) / 100), PLATFORM_FEE_CAP_KOBO);
}

// Fee on aso-ebi orders and gifts, and what the payer is charged given who pays it
export function weddingFeeKobo(baseKobo: number) {
  if (baseKobo <= 0) return 0;
  return Math.min(Math.round((baseKobo * WEDDING_FEE_PERCENT) / 100), WEDDING_FEE_CAP_KOBO);
}

export function weddingTotals(baseKobo: number, feeMode: "absorb" | "pass") {
  const fee = weddingFeeKobo(baseKobo);
  return { fee, total: feeMode === "pass" ? baseKobo + fee : baseKobo };
}

// Accepts 0803..., 803..., +234803..., 234803... and returns E.164, or null.
export function normalizePhone(input: string) {
  const parsed = parsePhoneNumberFromString(input.trim(), "NG");
  return parsed?.isValid() ? parsed.number : null;
}

export function formatPhone(e164: string) {
  return parsePhoneNumberFromString(e164)?.formatNational() ?? e164;
}

export function formatEventDate(iso: string, opts: Intl.DateTimeFormatOptions = {}) {
  return new Intl.DateTimeFormat("en-NG", {
    timeZone: TIMEZONE,
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    ...opts,
  }).format(new Date(iso));
}

// "2026-12-24T16:00" typed in Lagos time -> ISO string. Lagos is UTC+1 with no DST.
export function lagosLocalToIso(local: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)) return null;
  const date = new Date(`${local}:00+01:00`);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function slugify(text: string) {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");
}

export function whatsappShareUrl(text: string) {
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

// Today's date in Lagos as YYYY-MM-DD (for comparing with `date` columns)
export function todayLagos() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TIMEZONE }).format(new Date());
}

// "Fri, 30 Oct" for a YYYY-MM-DD date column (noon, so time zones can't shift the day)
export function formatDay(date: string, withYear = false) {
  return new Intl.DateTimeFormat("en-NG", { timeZone: TIMEZONE, weekday: "short", day: "numeric", month: "short", ...(withYear ? { year: "numeric" } : {}) }).format(new Date(`${date}T12:00:00+01:00`));
}

// A due date counted back from the event's start, in Lagos time
export function daysBeforeEvent(startsAtIso: string, days: number) {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: TIMEZONE }).format(new Date(new Date(startsAtIso).getTime() - days * 86_400_000));
  return day;
}

// Long event titles ("Chukwuemeka & Oluwaseun's Traditional Wedding and White Wedding Reception") step down a size,
// so they stay at three or four lines on a phone instead of filling the screen
export const isLongTitle = (title: string) => title.length > 44;

// How to greet someone from the name on a guest list. Titles stay with the name that follows them,
// so "Aunty Bisi Adeyemi" is "Aunty Bisi" and "Chief Okafor" stays "Chief Okafor"; otherwise the first name.
const TITLES = new Set(["aunty", "auntie", "uncle", "mr", "mrs", "ms", "miss", "dr", "chief", "prof", "pastor", "rev", "bishop", "alhaji", "alhaja", "mama", "papa", "baba", "iya", "engr", "barr", "hon", "sir", "lady", "madam", "brother", "sister", "bro", "sis"]);
export function greetingName(fullName: string) {
  const words = fullName.trim().split(/\s+/);
  return words.length > 1 && TITLES.has(words[0].toLowerCase().replace(/\.$/, "")) ? `${words[0]} ${words[1]}` : words[0];
}

// formatEventDate options for just the time of day: "2:00 pm"
export const TIME_ONLY: Intl.DateTimeFormatOptions = { weekday: undefined, day: undefined, month: undefined, year: undefined };

// ISO string -> "2026-12-24T16:00" in Lagos time, the value a datetime-local input expects
export function isoToLagosLocal(iso: string) {
  return new Date(new Date(iso).getTime() + 3600_000).toISOString().slice(0, 16);
}
