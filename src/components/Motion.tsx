"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";

const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// Mounted once in the root layout. Wires up, per page:
//  - .scroll-reveal elements fade up as they enter the viewport (siblings stagger via --i)
//  - [data-tilt-zone] sections tilt their .tilt child toward the cursor (fine pointers only)
//  - .spotlight cards get a cursor-following glow
//  - html.is-scrolled, so sticky headers can gain depth
// Without JS (or with reduced motion) every element is simply visible.
export function Motion() {
  const pathname = usePathname();

  useEffect(() => {
    const reduce = reducedMotion();
    const root = document.documentElement;
    const cleanups: Array<() => void> = [];

    const els = [...document.querySelectorAll<HTMLElement>(".scroll-reveal")];
    const counts = new Map<Element | null, number>();
    for (const el of els) {
      const n = counts.get(el.parentElement) ?? 0;
      el.style.setProperty("--i", String(Math.min(n, 6)));
      counts.set(el.parentElement, n + 1);
    }
    if (reduce || !("IntersectionObserver" in window)) {
      els.forEach((el) => el.classList.add("in"));
    } else {
      const io = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            entry.target.classList.add("in");
            io.unobserve(entry.target);
          }
        },
        { rootMargin: "0px 0px -8% 0px", threshold: 0.1 },
      );
      els.forEach((el) => io.observe(el));
      cleanups.push(() => io.disconnect());
    }

    const onScroll = () => root.classList.toggle("is-scrolled", window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    cleanups.push(() => window.removeEventListener("scroll", onScroll));

    if (!reduce && window.matchMedia("(pointer: fine)").matches) {
      const onMove = (e: PointerEvent) => {
        const target = e.target as Element | null;
        const card = target?.closest?.<HTMLElement>(".spotlight");
        if (card) {
          const r = card.getBoundingClientRect();
          card.style.setProperty("--mx", `${e.clientX - r.left}px`);
          card.style.setProperty("--my", `${e.clientY - r.top}px`);
        }
        const zone = target?.closest?.<HTMLElement>("[data-tilt-zone]");
        const tilt = zone?.querySelector<HTMLElement>(".tilt");
        if (zone && tilt) {
          const r = zone.getBoundingClientRect();
          tilt.style.setProperty("--ry", String(((e.clientX - r.left) / r.width - 0.5) * 2));
          tilt.style.setProperty("--rx", String(((e.clientY - r.top) / r.height - 0.5) * 2));
        } else {
          settle();
        }
      };
      // Tilting moves things under the cursor and fires pointerout, so only reset once the pointer is outside the zone
      const settle = () =>
        document.querySelectorAll<HTMLElement>(".tilt").forEach((t) => {
          t.style.setProperty("--ry", "0");
          t.style.setProperty("--rx", "0");
        });
      document.addEventListener("pointermove", onMove, { passive: true });
      document.documentElement.addEventListener("mouseleave", settle);
      cleanups.push(() => {
        document.removeEventListener("pointermove", onMove);
        document.documentElement.removeEventListener("mouseleave", settle);
      });
    }

    return () => cleanups.forEach((fn) => fn());
  }, [pathname]);

  return null;
}

// Counts up to `value` the first time it scrolls into view. Server markup (and anyone without JS,
// or who prefers reduced motion) sees the final number straight away.
export function CountUp({ value, duration = 1400, className }: { value: number; duration?: number; className?: string }) {
  const [shown, setShown] = useState(value);
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || reducedMotion() || !("IntersectionObserver" in window)) return;
    let raf = 0;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        io.disconnect();
        const start = performance.now();
        const step = (now: number) => {
          const t = Math.min(1, (now - start) / duration);
          setShown(Math.round(value * (1 - Math.pow(1 - t, 4))));
          if (t < 1) raf = requestAnimationFrame(step);
        };
        setShown(0);
        raf = requestAnimationFrame(step);
      },
      { threshold: 0.4 },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [value, duration]);

  return (
    <span ref={ref} className={className}>
      {shown.toLocaleString("en-NG")}
    </span>
  );
}
