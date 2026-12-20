import Link from "next/link";
import { cn } from "@/lib/utils";

/** Building switcher: a segmented control, same shape as the main nav. */
export function BuildingTabs({ buildings, active, base }: { buildings: { slug: string; name: string }[]; active: string; base: string }) {
  return (
    <div className="inline-flex gap-1 rounded-full bg-secondary p-1">
      {buildings.map((b) => (
        <Link
          key={b.slug}
          href={`${base}?building=${b.slug}`}
          aria-current={b.slug === active ? "page" : undefined}
          className={cn(
            "rounded-full px-3.5 py-1.5 text-sm transition-[background-color,color] duration-200",
            b.slug === active ? "bg-ink font-medium text-primary-foreground" : "text-ink-2 hover:text-ink",
          )}
        >
          {b.name}
        </Link>
      ))}
    </div>
  );
}
