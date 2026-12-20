"use client";

import { Children, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

/** Horizontal scroll-snap carousel: swipe on touch, arrows and dots on desktop, no dependency. */
export function Carousel({ children, label, className, align = "stretch" }: { children: React.ReactNode; label: string; className?: string; align?: "stretch" | "start" }) {
  const items = Children.toArray(children);
  const track = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const [pages, setPages] = useState(items.length);

  useEffect(() => {
    const el = track.current;
    if (!el) return;
    const update = () => {
      const first = el.firstElementChild as HTMLElement | null;
      const step = first ? first.offsetWidth + 12 : el.clientWidth;
      const visible = Math.max(1, Math.round(el.clientWidth / step));
      setPages(Math.max(1, items.length - visible + 1));
      setIndex(Math.round(el.scrollLeft / step));
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      el.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [items.length]);

  const go = (to: number) => {
    const el = track.current;
    const first = el?.firstElementChild as HTMLElement | null;
    if (!el || !first) return;
    el.scrollTo({ left: Math.max(0, Math.min(pages - 1, to)) * (first.offsetWidth + 12), behavior: "smooth" });
  };

  const nav = "grid size-9 place-items-center rounded-full bg-card text-ink shadow-[0_0_0_1px_rgb(27_27_26/0.1)] transition-[transform,opacity] duration-150 hover:bg-secondary active:scale-95 disabled:opacity-35";

  return (
    <section aria-roledescription="carousel" aria-label={label} className={cn("space-y-3", className)}>
      <div ref={track} className={cn("no-scrollbar flex snap-x snap-mandatory gap-3 overflow-x-auto scroll-smooth pb-1", align === "start" && "items-start")}>
        {items.map((item, i) => (
          <div key={i} role="group" aria-roledescription="slide" aria-label={`${i + 1} of ${items.length}`} className="w-[85%] shrink-0 snap-start sm:w-[calc(50%-6px)]">
            {item}
          </div>
        ))}
      </div>
      {pages > 1 && (
        <div className="flex items-center justify-between">
          <div className="flex gap-1.5">
            {Array.from({ length: pages }, (_, i) => (
              <button
                key={i}
                type="button"
                aria-label={`Go to slide ${i + 1}`}
                onClick={() => go(i)}
                className={cn("h-1.5 rounded-full transition-all duration-300", i === index ? "w-5 bg-ink" : "w-1.5 bg-ink/20 hover:bg-ink/40")}
              />
            ))}
          </div>
          <div className="flex gap-2">
            <button type="button" aria-label="Previous" className={nav} disabled={index === 0} onClick={() => go(index - 1)}>
              <svg viewBox="0 0 16 16" className="size-4 rotate-180" aria-hidden><path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
            </button>
            <button type="button" aria-label="Next" className={nav} disabled={index >= pages - 1} onClick={() => go(index + 1)}>
              <svg viewBox="0 0 16 16" className="size-4" aria-hidden><path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
