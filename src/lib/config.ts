// Product-level settings. Rename the product or change pricing here.
export const APP_NAME = "Ariya";
export const APP_TAGLINE = "Run the owambe, not the spreadsheet.";
export const TIMEZONE = "Africa/Lagos";

// Platform fee on paid tickets. With fee_mode "pass" the guest pays it on top of the
// ticket price; with "absorb" it comes out of the organizer's payout.
export const PLATFORM_FEE_PERCENT = 4;
export const PLATFORM_FEE_CAP_KOBO = 200_000; // ₦2,000

// Fee on aso-ebi orders and cash gifts: lower than tickets because the amounts are larger.
// Who pays it follows the event's fee_mode (guest on top by default).
export const WEDDING_FEE_PERCENT = 2.5;
export const WEDDING_FEE_CAP_KOBO = 200_000; // ₦2,000
export const GIFT_MIN_KOBO = 10_000; // ₦100, also enforced in create_gift
export const GIFT_MAX_KOBO = 500_000_000; // ₦5,000,000
export const GIFT_QUICK_PICKS_KOBO = [500_000, 1_000_000, 2_000_000, 5_000_000, 10_000_000]; // ₦5k to ₦100k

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

// ---------------------------------------------------------------------------
// Event planning
// ---------------------------------------------------------------------------
export const COST_CATEGORIES = [
  "Venue",
  "Catering & drinks",
  "Cake",
  "Decor & flowers",
  "Photo & video",
  "Music, DJ & MC",
  "Attire & aso-ebi",
  "Makeup & gele",
  "Sound & lighting",
  "Transport",
  "Security",
  "Printing & souvenirs",
  "Other",
] as const;

export type StarterTask = { title: string; daysBefore: number };

const GENERAL: StarterTask[] = [
  { title: "Set the date, venue and budget", daysBefore: 90 },
  { title: "Share the RSVP link with guests", daysBefore: 60 },
  { title: "Book the main vendors and pay deposits", daysBefore: 45 },
  { title: "Follow up guests who haven't RSVP'd", daysBefore: 14 },
  { title: "Confirm every vendor: time, place and balance due", daysBefore: 7 },
  { title: "Brief the gate team and share their check-in links", daysBefore: 3 },
  { title: "Do a venue walk-through and test sound", daysBefore: 1 },
  { title: "Pay outstanding vendor balances", daysBefore: 0 },
];

// Starter checklists by event type; due dates are counted back from the event date
export const STARTER_TASKS: Record<string, StarterTask[]> = {
  wedding: [
    { title: "Agree the date, venue and overall budget with both families", daysBefore: 150 },
    { title: "Book the venue and pay the deposit", daysBefore: 140 },
    { title: "Book the planner/MC, caterer, photographer and DJ", daysBefore: 120 },
    { title: "Choose the aso-ebi fabric and place the order", daysBefore: 90 },
    { title: "Share the RSVP link on the family WhatsApp groups", daysBefore: 75 },
    { title: "Order the cake, souvenirs and printed programme", daysBefore: 45 },
    { title: "Fix makeup, gele and outfit fittings", daysBefore: 30 },
    { title: "Follow up guests who haven't RSVP'd and finalise the seating", daysBefore: 14 },
    { title: "Confirm every vendor: time, place and balance due", daysBefore: 7 },
    { title: "Brief the gate and ushering team; share check-in links", daysBefore: 3 },
    { title: "Venue walk-through, sound check and decor setup plan", daysBefore: 1 },
    { title: "Pay outstanding vendor balances", daysBefore: 0 },
  ],
  birthday: [
    { title: "Set the date, venue and budget", daysBefore: 45 },
    { title: "Share the RSVP link with guests", daysBefore: 30 },
    { title: "Book the caterer, DJ and photographer", daysBefore: 25 },
    { title: "Order the cake and souvenirs", daysBefore: 14 },
    { title: "Follow up guests who haven't RSVP'd", daysBefore: 7 },
    { title: "Confirm vendors and pay balances", daysBefore: 2 },
    { title: "Set up the venue and test the sound", daysBefore: 0 },
  ],
  conference: [
    { title: "Confirm the date, venue and budget", daysBefore: 90 },
    { title: "Lock in speakers and moderators", daysBefore: 70 },
    { title: "Open ticket sales and share the link", daysBefore: 60 },
    { title: "Book catering, AV and event photography", daysBefore: 45 },
    { title: "Send speaker briefs and collect their slides", daysBefore: 14 },
    { title: "Print badges and signage", daysBefore: 7 },
    { title: "Brief the registration and gate team; share check-in links", daysBefore: 3 },
    { title: "Tech rehearsal at the venue", daysBefore: 1 },
    { title: "Pay outstanding vendor balances", daysBefore: 0 },
  ],
  church: [
    { title: "Confirm the programme, date and venue", daysBefore: 45 },
    { title: "Share the registration link in the congregation groups", daysBefore: 30 },
    { title: "Arrange sound, projection and the choir", daysBefore: 21 },
    { title: "Plan feeding and transport for guests", daysBefore: 14 },
    { title: "Brief the ushers and protocol team; share check-in links", daysBefore: 3 },
    { title: "Rehearsal and sound check", daysBefore: 1 },
  ],
  default: GENERAL,
};
STARTER_TASKS.workshop = STARTER_TASKS.conference;
STARTER_TASKS.hangout = STARTER_TASKS.birthday;
STARTER_TASKS.other = GENERAL;

export const TASK_STATUS_LABEL = { todo: "To do", doing: "In progress", done: "Done" } as const;

// Where people send privacy requests (access, correction, deletion). Shown on /privacy.
export const PRIVACY_EMAIL = process.env.NEXT_PUBLIC_PRIVACY_EMAIL ?? "";
export const PRIVACY_UPDATED = "30 November 2026";
