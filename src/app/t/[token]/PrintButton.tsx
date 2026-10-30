"use client";

export function PrintButton() {
  return (
    <button type="button" className="btn-ghost !px-3 !text-sm" onClick={() => window.print()}>
      Print / save PDF
    </button>
  );
}
