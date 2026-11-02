import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PlanTabs } from "@/components/PlanTabs";
import { formatDay, todayLagos } from "@/lib/format";
import { getEventAccess } from "@/lib/workspace";
import { addStarterTasks, addTask, deleteTask, setTaskStatus } from "./actions";

export const metadata: Metadata = { title: "Tasks" };

type Task = {
  id: string;
  title: string;
  due_on: string | null;
  status: "todo" | "doing" | "done";
  assignee: string;
  completed_at: string | null;
  vendors: { name: string } | null;
};

export default async function TasksPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string }> }) {
  const [{ id }, { error }] = await Promise.all([params, searchParams]);
  const { supabase, canManage } = await getEventAccess(id);

  const [{ data: event }, { data }, { data: vendors }] = await Promise.all([
    supabase.from("events").select("id, title, kind").eq("id", id).single(),
    supabase.from("tasks").select("id, title, due_on, status, assignee, completed_at, vendors(name)").eq("event_id", id).order("due_on", { ascending: true, nullsFirst: false }).order("created_at"),
    canManage ? supabase.from("vendors").select("id, name").order("name") : Promise.resolve({ data: [] as { id: string; name: string }[] }),
  ]);
  if (!event) notFound();
  const tasks = (data ?? []) as unknown as Task[];

  const today = todayLagos();
  const open = tasks.filter((t) => t.status !== "done");
  const done = tasks.filter((t) => t.status === "done");
  const overdue = open.filter((t) => t.due_on && t.due_on < today).length;

  return (
    <div className="mx-auto max-w-3xl">
      <PlanTabs eventId={event.id} eventTitle={event.title} active="tasks" canManage={canManage} />
      <div className="mb-4 flex items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl">Tasks</h1>
          <p className="text-sm text-muted">
            {tasks.length ? `${done.length} of ${tasks.length} done` : "Nothing planned yet"}
            {overdue > 0 && <span className="ml-2 font-semibold text-danger">{overdue} overdue</span>}
          </p>
        </div>
        {canManage && !tasks.length && (
          <form action={addStarterTasks.bind(null, event.id)}>
            <button className="btn-ghost">Add a starter checklist</button>
          </form>
        )}
      </div>

      {error && <p className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-danger" role="alert">{error}</p>}

      {canManage && (
        <section className="card mb-6 p-5">
          <h2 className="mb-3 font-semibold">Add a task</h2>
          <form action={addTask.bind(null, event.id)} className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="label" htmlFor="title">What needs doing?</label>
              <input className="field" id="title" name="title" placeholder="Confirm the DJ's set-up time" maxLength={160} required />
            </div>
            <div>
              <label className="label" htmlFor="dueOn">Due <span className="font-normal text-muted">(optional)</span></label>
              <input className="field" id="dueOn" name="dueOn" type="date" />
            </div>
            <div>
              <label className="label" htmlFor="assignee">Who&apos;s on it? <span className="font-normal text-muted">(optional)</span></label>
              <input className="field" id="assignee" name="assignee" placeholder="Tola" maxLength={60} />
            </div>
            {!!vendors?.length && (
              <div className="sm:col-span-2">
                <label className="label" htmlFor="vendorId">Vendor <span className="font-normal text-muted">(optional)</span></label>
                <select className="field" id="vendorId" name="vendorId" defaultValue="">
                  <option value="">None</option>
                  {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                </select>
              </div>
            )}
            <div className="sm:col-span-2"><button className="btn-primary">Add task</button></div>
          </form>
        </section>
      )}

      {!tasks.length ? (
        <p className="card p-8 text-center text-sm text-muted">
          No tasks yet.{canManage ? " Add your own, or start from a checklist for this type of event." : " The organizer hasn't added any."}
        </p>
      ) : (
        <>
          <TaskList title="To do" tasks={open} eventId={event.id} today={today} canManage={canManage} />
          {!!done.length && <TaskList title="Done" tasks={done} eventId={event.id} today={today} canManage={canManage} />}
        </>
      )}
    </div>
  );
}

function TaskList({ title, tasks, eventId, today, canManage }: { title: string; tasks: Task[]; eventId: string; today: string; canManage: boolean }) {
  if (!tasks.length) return null;
  return (
    <section className="card mb-6 overflow-hidden">
      <h2 className="border-b border-line p-4 font-semibold">{title}</h2>
      <ul className="divide-y divide-line">
        {tasks.map((t) => {
          const late = t.status !== "done" && t.due_on && t.due_on < today;
          return (
            <li key={t.id} className="flex items-start gap-3 p-4 text-sm">
              <form action={setTaskStatus.bind(null, eventId, t.id, t.status === "done" ? "todo" : "done")}>
                <button
                  className={`tap mt-0.5 flex h-7 w-7 items-center justify-center rounded-md border text-xs font-bold ${t.status === "done" ? "border-brand bg-brand text-white" : "border-line bg-white text-transparent hover:border-brand"}`}
                  aria-label={t.status === "done" ? `Reopen: ${t.title}` : `Mark done: ${t.title}`}
                >
                  ✓
                </button>
              </form>
              <div className="min-w-0 flex-1">
                <p className={`font-medium ${t.status === "done" ? "text-muted line-through" : ""}`}>{t.title}</p>
                <p className="text-muted">
                  {t.due_on && <span className={late ? "font-semibold text-danger" : ""}>{late ? "Overdue · " : "Due "}{formatDay(t.due_on)}</span>}
                  {t.assignee && <span>{t.due_on ? " · " : ""}{t.assignee}</span>}
                  {t.vendors?.name && <span>{t.due_on || t.assignee ? " · " : ""}{t.vendors.name}</span>}
                  {t.status === "doing" && <span className="ml-2 rounded-full bg-blue-50 px-2 py-0.5 text-xs font-semibold text-blue-800">In progress</span>}
                </p>
              </div>
              <div className="flex shrink-0 gap-3">
                {t.status === "todo" && (
                  <form action={setTaskStatus.bind(null, eventId, t.id, "doing")}><button className="tap text-xs font-medium text-muted hover:text-ink">Start</button></form>
                )}
                {canManage && (
                  <form action={deleteTask.bind(null, eventId, t.id)}><button className="tap text-xs font-medium text-danger hover:underline">Remove</button></form>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
