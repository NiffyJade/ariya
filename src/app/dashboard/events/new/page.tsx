import type { Metadata } from "next";
import Link from "next/link";
import { EventForm } from "./EventForm";

export const metadata: Metadata = { title: "New event" };

export default function NewEventPage() {
  return (
    <div className="mx-auto max-w-2xl">
      <Link href="/dashboard" className="tap text-sm text-muted hover:text-ink">← Your events</Link>
      <h1 className="mb-6 mt-2 text-2xl">Create an event</h1>
      <EventForm />
    </div>
  );
}
