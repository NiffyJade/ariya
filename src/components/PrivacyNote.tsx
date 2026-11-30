import Link from "next/link";

// One line under any form that collects personal data: who receives it, and where the full policy is
export function PrivacyNote({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-center text-xs leading-relaxed text-muted">
      {children}{" "}
      <Link href="/privacy" className="font-semibold text-ink/70 underline underline-offset-2 hover:text-ink">Privacy policy</Link>
    </p>
  );
}
