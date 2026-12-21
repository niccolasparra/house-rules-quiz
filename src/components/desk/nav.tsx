"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const items = [
  { href: "/desk", label: "Guests", match: (p: string) => p === "/desk" || p.startsWith("/desk/attempts") },
  { href: "/desk/bank", label: "Question bank", match: (p: string) => p.startsWith("/desk/bank") || p.startsWith("/desk/history") },
  { href: "/desk/updates", label: "Rule updates", match: (p: string) => p.startsWith("/desk/updates") },
  { href: "/desk/status", label: "Status", match: (p: string) => p.startsWith("/desk/status") },
];

/** Segmented navigation; the active item is a filled pill. */
export function DeskNav() {
  const path = usePathname();
  return (
    <nav aria-label="Front desk" className="flex gap-1 rounded-full bg-secondary p-1">
      {items.map((i) => {
        const active = i.match(path);
        return (
          <Link
            key={i.href}
            href={i.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "rounded-full px-3.5 py-1.5 text-sm transition-[background-color,color,box-shadow] duration-200",
              active ? "bg-card font-medium text-ink shadow-[0_1px_2px_rgb(27_27_26/0.08),0_0_0_1px_rgb(27_27_26/0.06)]" : "text-ink-2 hover:text-ink",
            )}
          >
            {i.label}
          </Link>
        );
      })}
    </nav>
  );
}
