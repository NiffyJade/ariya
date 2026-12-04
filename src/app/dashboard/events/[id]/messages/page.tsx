import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { loadCeremonies } from "@/lib/ceremonies";
import { formatEventDate } from "@/lib/format";
import { getHealth } from "@/lib/health";
import { getEventAccess } from "@/lib/workspace";
import { Composer } from "./Composer";

export const metadata: Metadata = { title: "Messages" };

const REMINDERS = [
  { kind: "7d", label: "1 week before" },
  { kind: "1d", label: "1 day before" },
  { kind: "2h", label: "2 hours before" },
] as const;

export default async function MessagesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { supabase, canManage } = await getEventAccess(id);

  const [health, { data: event }, { data: blasts }, { data: runs }] = await Promise.all([
    getHealth(),
    supabase.from("events").select("id, title, starts_at, ticket_types(id, name, sort), questions(label, kind, options, sort)").eq("id", id).single(),
    supabase.from("blasts").select("id, channel, subject, body, recipients, cost, created_at").eq("event_id", id).order("created_at", { ascending: false }),
    supabase.from("reminder_runs").select("kind, recipients, ran_at").eq("event_id", id),
  ]);
  if (!event) notFound();

  const ceremonies = await loadCeremonies(supabase, event.id);
  const ticketTypes = [...(event.ticket_types ?? [])].sort((a, b) => a.sort - b.sort).map((t) => ({ id: t.id, name: t.name }));
  const questions = [...(event.questions ?? [])]
    .filter((q) => q.kind === "select" && Array.isArray(q.options) && q.options.length)
    .sort((a, b) => a.sort - b.sort)
    .map((q) => ({ label: q.label, options: q.options as string[] }));

  return (
    <div className="mx-auto max-w-3xl">
      <Link href={`/dashboard/events/${event.id}`} className="text-sm text-muted hover:text-ink">← {event.title}</Link>
      <h1 className="mb-6 mt-2 text-2xl">Messages</h1>

      {health.scheduler.stale && (
        <p className="mb-6 rounded-xl bg-amber-50 p-3 text-sm text-amber-900" role="status">
          Automatic reminders are running late{health.scheduler.lastTickAgeSeconds !== null ? ` (the scheduler last ran ${Math.round(health.scheduler.lastTickAgeSeconds / 60)} minutes ago)` : ""}. Nothing is lost: messages wait in a queue and go out as soon as it resumes.
        </p>
      )}

      <section className="card p-5">
        <h2 className="font-semibold">Automatic reminders</h2>
        <p className="mb-3 text-sm text-muted">Every confirmed guest gets these by SMS (and email if they gave one). Free.</p>
        <ul className="grid gap-2 sm:grid-cols-3">
          {REMINDERS.map((r) => {
            const run = runs?.find((x) => x.kind === r.kind);
            return (
              <li key={r.kind} className="rounded-xl bg-canvas p-3 text-sm">
                <p className="font-medium">{r.label}</p>
                <p className="text-muted">{run ? `Sent to ${run.recipients} · ${formatEventDate(run.ran_at, { year: undefined })}` : "Scheduled"}</p>
              </li>
            );
          })}
        </ul>
      </section>

      {canManage && (
        <section className="card mt-6 p-5">
          <h2 className="mb-4 font-semibold">Send a message</h2>
          <Composer eventId={event.id} ticketTypes={ticketTypes} questions={questions} ceremonies={ceremonies.map((c) => ({ id: c.id, name: c.name }))} />
        </section>
      )}

      {canManage && (
      <section className="card mt-6 overflow-hidden">
        <h2 className="border-b border-line p-4 font-semibold">Sent</h2>
        {!blasts?.length ? (
          <p className="p-6 text-center text-sm text-muted">No messages sent yet.</p>
        ) : (
          <ul className="divide-y divide-line text-sm">
            {blasts.map((b) => (
              <li key={b.id} className="px-4 py-3">
                <div className="flex justify-between gap-3">
                  <p className="font-medium">
                    <span className="mr-2 rounded bg-canvas px-1.5 py-0.5 text-xs uppercase">{b.channel}</span>
                    {b.subject ?? b.body.slice(0, 60)}
                  </p>
                  <span className="shrink-0 text-muted">{b.recipients} guests · {b.cost} credits</span>
                </div>
                <p className="mt-1 line-clamp-2 text-muted">{b.body}</p>
                <p className="mt-1 text-xs text-muted">{formatEventDate(b.created_at)}</p>
              </li>
            ))}
          </ul>
        )}
      </section>
      )}
    </div>
  );
}
