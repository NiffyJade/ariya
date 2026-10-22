"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { resume } from "./actions";

export function ResumeButton({ token, amount }: { token: string; amount: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  return (
    <>
      <button
        type="button"
        className="btn-primary w-full py-3 text-base"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            const result = await resume(token);
            if (!result.ok) return setError(result.error);
            if (result.kind === "ticket") router.push(`/t/${result.token}`);
            else window.location.assign(result.url);
          })
        }
      >
        {pending ? "Please wait…" : `Pay ${amount}`}
      </button>
      {error && <p className="mt-3 text-sm text-danger" role="alert">{error}</p>}
      <p className="mt-3 text-center text-xs text-muted">Card, bank transfer or USSD.</p>
    </>
  );
}
