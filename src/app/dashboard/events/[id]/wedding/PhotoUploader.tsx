"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { uploadPhoto } from "./actions";

const MAX_SIDE = 1600;
const MAX_BYTES = 2.5 * 1024 * 1024;

// Phone photos are 4-12 MB. Shrink to a JPEG at most 1600px wide in the browser before uploading,
// so it works on slow data and stays under the server's body limit.
async function shrink(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no canvas");
  ctx.fillStyle = "#fff"; // PNGs with transparency would turn black as JPEG
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  for (const quality of [0.85, 0.7, 0.55]) {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    if (blob && blob.size <= MAX_BYTES) return blob;
  }
  throw new Error("too big");
}

export function PhotoUploader({ eventId, full }: { eventId: string; full: boolean }) {
  const router = useRouter();
  const [message, setMessage] = useState<{ tone: "error" | "ok"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [, startTransition] = useTransition();

  async function onChange(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (!files.length) return;
    setBusy(true);
    setMessage(null);
    let added = 0;
    for (const file of files) {
      try {
        const blob = await shrink(file);
        const form = new FormData();
        form.set("photo", new File([blob], "photo.jpg", { type: "image/jpeg" }));
        const result = await uploadPhoto(eventId, form);
        if (!result.ok) {
          setMessage({ tone: "error", text: result.error });
          break;
        }
        added++;
      } catch {
        setMessage({ tone: "error", text: `Couldn't read ${file.name}. Try a JPEG or PNG photo.` });
        break;
      }
    }
    setBusy(false);
    if (added) {
      setMessage((m) => m ?? { tone: "ok", text: `${added} photo${added === 1 ? "" : "s"} added.` });
      startTransition(() => router.refresh());
    }
  }

  return (
    <div>
      <input type="file" accept="image/jpeg,image/png,image/webp" multiple className="sr-only" id="photo-input" onChange={onChange} disabled={busy || full} data-testid="photo-input" />
      <label htmlFor="photo-input" className={`btn-ghost cursor-pointer ${busy || full ? "pointer-events-none opacity-50" : ""}`}>
        {busy ? "Uploading…" : full ? "Photo limit reached (12)" : "Add photos"}
      </label>
      {message && (
        <p className={`mt-2 text-sm ${message.tone === "error" ? "text-danger" : "text-brand-dark"}`} role={message.tone === "error" ? "alert" : "status"}>{message.text}</p>
      )}
    </div>
  );
}
