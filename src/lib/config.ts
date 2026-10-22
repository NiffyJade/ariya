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

// Logistics questions organizers can switch on with one tap
export const PRESET_QUESTIONS = [
  { key: "transport", label: "Will you need transport to the venue?", kind: "select", options: ["Yes", "No"] },
  { key: "accommodation", label: "Will you need accommodation?", kind: "select", options: ["Yes", "No"] },
  { key: "diet", label: "Any dietary needs?", kind: "text", options: [] },
  { key: "plus_one", label: "Are you coming with a plus-one?", kind: "select", options: ["Yes", "No"] },
  { key: "special_needs", label: "Any accessibility needs we should plan for?", kind: "text", options: [] },
] as const;
