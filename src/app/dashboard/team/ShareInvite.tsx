"use client";

import { useState } from "react";
import { whatsappShareUrl } from "@/lib/format";

export function ShareInvite({ url, workspace, role }: { url: string; workspace: string; role: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-2">
      <input className="field font-mono text-xs" readOnly value={url} onFocus={(e) => e.currentTarget.select()} aria-label={`Invite link for ${role}`} />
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
        <a className="btn-ghost px-3 py-2.5 text-sm pointer-fine:sm:py-1.5" target="_blank" rel="noopener" href={whatsappShareUrl(`You're invited to join "${workspace}" on Ariya as ${role}. Open this link to accept (it works once): ${url}`)}>
          Send on WhatsApp
        </a>
      </div>
    </div>
  );
}
