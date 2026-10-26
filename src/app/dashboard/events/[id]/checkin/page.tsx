import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getWorkspace } from "@/lib/workspace";
import { checkIn } from "./actions";
import { Scanner } from "./Scanner";

export const metadata: Metadata = { title: "Check-in" };

export default async function CheckinPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { supabase } = await getWorkspace();
  const { data: event } = await supabase.from("events").select("id, title").eq("id", id).single();
  if (!event) notFound();

  return (
    <div className="mx-auto max-w-md">
      <Link href={`/dashboard/events/${event.id}`} className="text-sm text-muted hover:text-ink">← {event.title}</Link>
      <h1 className="mb-4 mt-2 text-2xl font-bold">Check-in</h1>
      <Scanner check={checkIn.bind(null, event.id)} />
    </div>
  );
}
