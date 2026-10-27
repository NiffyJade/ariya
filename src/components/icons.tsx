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
