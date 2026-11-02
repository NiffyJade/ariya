"use client";

import { startTransition, useActionState, useRef, useState } from "react";
import { whatsappShareUrl } from "@/lib/format";
import { createGateLink, type GateFormState } from "./actions";

export function CreateGateLinkForm({ eventId }: { eventId: string }) {
  const [state, action, pending] = useActionState<GateFormState, FormData>(createGateLink.bind(null, eventId), {});
  const formRef = useRef<HTMLFormElement>(null);
  return (
    <form
      ref={formRef}
      className="flex flex-col gap-2 sm:flex-row"
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        startTransition(async () => {
          await action(data);
          formRef.current?.reset();
        });
      }}
    >
      <input className="field" name="label" placeholder="Main gate, VIP door, Volunteer team…" maxLength={60} required aria-label="Link name" />
      <button className="btn-primary shrink-0" disabled={pending}>{pending ? "Creating…" : "Create link"}</button>
      {state.error && <p className="text-sm text-danger sm:self-center" role="alert">{state.error}</p>}
    </form>
  );
}

export function CopyLink({ url, eventTitle, label }: { url: string; eventTitle: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-2">
      <input className="field font-mono text-xs" readOnly value={url} onFocus={(e) => e.currentTarget.select()} aria-label={`Link for ${label}`} />
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="btn-ghost px-3 py-2.5 text-sm pointer-fine:sm:py-1.5"
          onClick={async () => {
            await navigator.clipboard.writeText(url);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          }}
        >
          {copied ? "Copied" : "Copy link"}
        </button>
        <a className="btn-ghost px-3 py-2.5 text-sm pointer-fine:sm:py-1.5" target="_blank" rel="noopener" href={whatsappShareUrl(`${label} check-in for ${eventTitle}. Open this link and scan guests' tickets: ${url}`)}>
          Send on WhatsApp
        </a>
      </div>
    </div>
  );
}
