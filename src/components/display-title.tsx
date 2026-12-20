import { cn } from "@/lib/utils";

/** Heading in the one UI family; the key word is set in gold (colour, not italic). */
export function DisplayTitle({
  children,
  accent,
  after,
  as: Tag = "h1",
  className,
}: {
  children?: React.ReactNode;
  accent: string;
  after?: React.ReactNode;
  as?: "h1" | "h2";
  className?: string;
}) {
  return (
    <Tag className={cn("text-4xl leading-[1.1] font-semibold tracking-tight text-balance text-ink sm:text-5xl", className)}>
      {children}
      <span className="text-gold">{accent}</span>
      {after}
    </Tag>
  );
}

/** Small muted label for supporting data (counts, dates). */
export function MonoLabel({ children, className }: { children: React.ReactNode; className?: string }) {
  return <span className={cn("text-xs text-ink-2 tabular-nums", className)}>{children}</span>;
}
