import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { COST_CATEGORIES } from "@/lib/config";
import { getWorkspace } from "@/lib/workspace";
import { addVendor, deleteVendor } from "./actions";

export const metadata: Metadata = { title: "Vendors" };

export default async function VendorsPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  const { supabase, canManage } = await getWorkspace();
  if (!canManage) redirect("/dashboard");

  const { data: vendors } = await supabase
    .from("vendors")
    .select("id, name, category, phone, email, notes, budget_items(count), tasks(count)")
    .order("name");

  return (
    <div className="mx-auto max-w-3xl">
      <h1 className="text-2xl">Vendors</h1>
      <p className="mb-6 text-sm text-muted">
        Your caterers, photographers, DJs and decorators, saved once and reused across events. Attach them to costs and tasks when you plan.
      </p>

      {error && <p className="mb-4 rounded-xl bg-red-50 p-3 text-sm text-danger" role="alert">{error}</p>}

      <section className="card p-5">
        <h2 className="mb-3 font-semibold">Add a vendor</h2>
        <form action={addVendor} className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="name">Name</label>
            <input className="field" id="name" name="name" placeholder="Mama Put Catering" maxLength={80} required />
          </div>
          <div>
            <label className="label" htmlFor="category">What they do</label>
            <select className="field" id="category" name="category" defaultValue="Catering & drinks">
              {COST_CATEGORIES.map((c) => <option key={c}>{c}</option>)}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="phone">Phone</label>
            <input className="field" id="phone" name="phone" type="tel" placeholder="0803 123 4567" maxLength={30} />
          </div>
          <div>
            <label className="label" htmlFor="email">Email <span className="font-normal text-muted">(optional)</span></label>
            <input className="field" id="email" name="email" type="email" maxLength={120} />
          </div>
          <div className="sm:col-span-2">
            <label className="label" htmlFor="notes">Notes <span className="font-normal text-muted">(optional)</span></label>
            <input className="field" id="notes" name="notes" placeholder="Needs 50% deposit; delivers by 11am" maxLength={1000} />
          </div>
          <div className="sm:col-span-2"><button className="btn-primary">Save vendor</button></div>
        </form>
      </section>

      <section className="card mt-6 overflow-hidden">
        <h2 className="border-b border-line p-4 font-semibold">Your vendors</h2>
        {!vendors?.length ? (
          <p className="p-6 text-center text-sm text-muted">No vendors yet.</p>
        ) : (
          <ul className="divide-y divide-line text-sm">
            {vendors.map((v) => {
              const costs = (v.budget_items as unknown as { count: number }[])?.[0]?.count ?? 0;
              const tasks = (v.tasks as unknown as { count: number }[])?.[0]?.count ?? 0;
              return (
                <li key={v.id} className="flex items-start justify-between gap-3 p-4">
                  <div className="min-w-0">
                    <p className="font-semibold">{v.name} <span className="font-normal text-muted">· {v.category}</span></p>
                    <p className="text-muted">
                      {v.phone && <a className="tap hover:text-brand" href={`tel:${v.phone}`}>{v.phone}</a>}
                      {v.phone && v.email && " · "}
                      {v.email && <a className="tap hover:text-brand" href={`mailto:${v.email}`}>{v.email}</a>}
                    </p>
                    {v.notes && <p className="text-muted">{v.notes}</p>}
                    <p className="mt-1 text-xs text-muted">Used on {costs} cost{costs === 1 ? "" : "s"} and {tasks} task{tasks === 1 ? "" : "s"}</p>
                  </div>
                  <form action={deleteVendor.bind(null, v.id)}>
                    <button className="tap shrink-0 text-sm font-medium text-danger hover:underline">Remove</button>
                  </form>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
