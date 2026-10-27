// Shown while a dashboard page loads: the shape of the page, shimmering, so navigation never feels stuck.
export default function DashboardLoading() {
  return (
    <div aria-busy="true" aria-label="Loading">
      <div className="skeleton h-3 w-28" />
      <div className="skeleton mt-4 h-12 w-80 max-w-full" />
      <div className="skeleton mt-3 h-4 w-64 max-w-full" />
      <div className="mt-10 grid grid-cols-3 gap-3">
        {[0, 1, 2].map((i) => <div key={i} className="skeleton h-24" />)}
      </div>
      <div className="mt-8 grid gap-3">
        {[0, 1, 2].map((i) => <div key={i} className="skeleton h-24" />)}
      </div>
    </div>
  );
}
