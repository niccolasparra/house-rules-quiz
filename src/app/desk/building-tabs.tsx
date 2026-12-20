import Link from "next/link";
import { cn } from "@/lib/utils";

export function BuildingTabs({ buildings, active, base }: { buildings: { slug: string; name: string }[]; active: string; base: string }) {
  return (
    <div className="flex flex-wrap gap-2">
      {buildings.map((b) => (
        <Link
          key={b.slug}
          href={`${base}?building=${b.slug}`}
          className={cn(
            "rounded-full border px-4 py-1.5 text-sm",
            b.slug === active ? "border-ink bg-ink text-primary-foreground" : "border-input text-ink-2 hover:text-ink",
          )}
        >
          {b.name}
        </Link>
      ))}
    </div>
  );
}
