"use client";

import { useState } from "react";
import { whatsappShareUrl } from "@/lib/format";

export function ShareBox({ url, title }: { url: string; title: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex flex-col gap-2 sm:flex-row">
      <input className="field flex-1 font-mono text-sm" readOnly value={url} onFocus={(e) => e.currentTarget.select()} />
      <button
        type="button"
        className="btn-ghost"
        onClick={async () => {
          await navigator.clipboard.writeText(url);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        }}
      >
        {copied ? "Copied" : "Copy link"}
      </button>
      <a className="btn-primary" target="_blank" rel="noopener" href={whatsappShareUrl(`You're invited to ${title}! RSVP here: ${url}`)}>
        Share on WhatsApp
      </a>
    </div>
  );
}
