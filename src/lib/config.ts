// Product-level settings. Rename the product or change pricing here.
export const APP_NAME = "Ariya";
export const APP_TAGLINE = "Run the owambe, not the spreadsheet.";
export const TIMEZONE = "Africa/Lagos";

// Platform fee on paid tickets. With fee_mode "pass" the guest pays it on top of the
// ticket price; with "absorb" it comes out of the organizer's payout.
export const PLATFORM_FEE_PERCENT = 4;
export const PLATFORM_FEE_CAP_KOBO = 200_000; // ₦2,000

export const EVENT_KINDS = [
  { value: "wedding", label: "Wedding" },
  { value: "birthday", label: "Birthday / party" },
  { value: "conference", label: "Conference" },
  { value: "workshop", label: "Workshop / masterclass" },
  { value: "church", label: "Church / faith programme" },
  { value: "hangout", label: "Hangout" },
  { value: "other", label: "Other" },
] as const;

export type EventKind = (typeof EVENT_KINDS)[number]["value"];

// Messaging credits: 1 credit = ₦1. Per-message costs are enforced in SQL
// (blast_unit_cost); these are for display.
export const SMS_CREDITS_PER_SEGMENT = 5;
export const EMAIL_CREDITS = 1;
export const CREDIT_PACKS = [
  { id: "starter", credits: 1_000, priceKobo: 100_000 },
  { id: "standard", credits: 5_000, priceKobo: 500_000 },
  { id: "bulk", credits: 22_000, priceKobo: 2_000_000 }, // 10% bonus
] as const;
export type CreditPackId = (typeof CREDIT_PACKS)[number]["id"];

export const MIN_PAYOUT_KOBO = 100_000; // ₦1,000; also enforced in request_payout

// Logistics questions organizers can switch on with one tap
export const PRESET_QUESTIONS = [
  { key: "transport", label: "Will you need transport to the venue?", kind: "select", options: ["Yes", "No"] },
  { key: "accommodation", label: "Will you need accommodation?", kind: "select", options: ["Yes", "No"] },
  { key: "diet", label: "Any dietary needs?", kind: "text", options: [] },
  { key: "plus_one", label: "Are you coming with a plus-one?", kind: "select", options: ["Yes", "No"] },
  { key: "special_needs", label: "Any accessibility needs we should plan for?", kind: "text", options: [] },
] as const;
