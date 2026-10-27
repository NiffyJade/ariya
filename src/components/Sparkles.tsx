// Gold dust drifting up through a dark surface. Positions are derived from the index, not Math.random,
// so server and browser render identical markup.
const dots = Array.from({ length: 18 }, (_, i) => {
  const r = (n: number) => {
    const x = Math.sin(i * 12.9898 + n * 78.233) * 43758.5453;
    return x - Math.floor(x);
  };
  return { left: 4 + r(1) * 92, top: 20 + r(2) * 75, size: 3 + r(3) * 5, dur: 7 + r(4) * 7, del: -r(5) * 12, dx: (r(6) - 0.5) * 40 };
});

export function Sparkles({ className = "" }: { className?: string }) {
  return (
    <div aria-hidden="true" className={`pointer-events-none absolute inset-0 overflow-hidden ${className}`}>
      {dots.map((d, i) => (
        <span
          key={i}
          className="sparkle"
          style={{ left: `${d.left}%`, top: `${d.top}%`, width: d.size, height: d.size, "--dur": `${d.dur}s`, "--del": `${d.del}s`, "--dx": `${d.dx}px` } as React.CSSProperties}
        />
      ))}
    </div>
  );
}
