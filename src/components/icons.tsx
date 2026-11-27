type P = { className?: string };

export const ArrowRight = ({ className = "size-4" }: P) => (
  <svg className={className} viewBox="0 0 20 20" fill="none" aria-hidden="true">
    <path d="M4 10h11m0 0-4.5-4.5M15 10l-4.5 4.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export const Check = ({ className = "size-4" }: P) => (
  <svg className={className} viewBox="0 0 20 20" fill="none" aria-hidden="true">
    <path d="m4.5 10.5 3.6 3.6 7.4-8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export const Plus = ({ className = "size-4" }: P) => (
  <svg className={className} viewBox="0 0 20 20" fill="none" aria-hidden="true">
    <path d="M10 4v12M4 10h12" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
  </svg>
);

export const Chat = ({ className = "size-4" }: P) => (
  <svg className={className} viewBox="0 0 20 20" fill="none" aria-hidden="true">
    <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h7A2.5 2.5 0 0 1 16 5.5v5a2.5 2.5 0 0 1-2.5 2.5H9l-3.5 3v-3A2.5 2.5 0 0 1 4 10.5v-5Z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
  </svg>
);

// A thin flourish used between sections of the couple's page
export const Flourish = ({ className = "w-40" }: P) => (
  <svg className={className} viewBox="0 0 160 16" fill="none" aria-hidden="true">
    <path d="M0 8h58" stroke="currentColor" strokeOpacity="0.5" />
    <path d="M102 8h58" stroke="currentColor" strokeOpacity="0.5" />
    <path d="M80 2.5 85.5 8 80 13.5 74.5 8Z" stroke="currentColor" strokeWidth="1.2" />
    <circle cx="66" cy="8" r="1.4" fill="currentColor" />
    <circle cx="94" cy="8" r="1.4" fill="currentColor" />
  </svg>
);

// Navigation icons: same 20px grid and stroke as the rest of the set
export const CalendarIcon = ({ className = "size-5" }: P) => (
  <svg className={className} viewBox="0 0 20 20" fill="none" aria-hidden="true">
    <rect x="3" y="4.5" width="14" height="12.5" rx="2.5" stroke="currentColor" strokeWidth="1.6" />
    <path d="M3 8.5h14M7 2.75v3.5M13 2.75v3.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
  </svg>
);

export const Store = ({ className = "size-5" }: P) => (
  <svg className={className} viewBox="0 0 20 20" fill="none" aria-hidden="true">
    <path d="M3.5 8v8.5h13V8M2.5 4h15l-1 4a2.2 2.2 0 0 1-4.3 0 2.2 2.2 0 0 1-4.4 0 2.2 2.2 0 0 1-4.3 0l-1-4Z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
    <path d="M8 16.5v-4h4v4" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
  </svg>
);

export const Users = ({ className = "size-5" }: P) => (
  <svg className={className} viewBox="0 0 20 20" fill="none" aria-hidden="true">
    <circle cx="7.5" cy="7" r="3" stroke="currentColor" strokeWidth="1.6" />
    <path d="M2 16.5c.6-2.8 2.8-4.5 5.5-4.5s4.9 1.7 5.5 4.5M13 4.2a3 3 0 0 1 0 5.6M15 12.3c1.5.6 2.6 2.1 3 4.2" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
  </svg>
);

export const Coins = ({ className = "size-5" }: P) => (
  <svg className={className} viewBox="0 0 20 20" fill="none" aria-hidden="true">
    <ellipse cx="8" cy="6" rx="5" ry="2.5" stroke="currentColor" strokeWidth="1.6" />
    <path d="M3 6v4c0 1.4 2.2 2.5 5 2.5M13 6v1.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    <ellipse cx="12" cy="11.5" rx="5" ry="2.5" stroke="currentColor" strokeWidth="1.6" />
    <path d="M7 11.5v3c0 1.4 2.2 2.5 5 2.5s5-1.1 5-2.5v-3" stroke="currentColor" strokeWidth="1.6" />
  </svg>
);

export const Wallet = ({ className = "size-5" }: P) => (
  <svg className={className} viewBox="0 0 20 20" fill="none" aria-hidden="true">
    <path d="M15.5 6.5V5A1.5 1.5 0 0 0 14 3.5H5A2.5 2.5 0 0 0 2.5 6v8.5A2.5 2.5 0 0 0 5 17h10.5a1.5 1.5 0 0 0 1.5-1.5v-7.5A1.5 1.5 0 0 0 15.5 6.5H5A2.5 2.5 0 0 1 2.5 6" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
    <circle cx="13.5" cy="11.75" r="1.1" fill="currentColor" />
  </svg>
);
