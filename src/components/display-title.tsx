import { cn } from "@/lib/utils";

/** Jost 300 display heading; the key word is set in gold italic. */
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
    <Tag className={cn("font-display text-4xl leading-[1.1] font-light tracking-tight text-ink sm:text-5xl", className)}>
      {children}
      <em className="font-light text-gold italic">{accent}</em>
      {after}
    </Tag>
  );
}

/** Small Space Mono label for technical data (counts, codes, ids). */
export function MonoLabel({ children, className }: { children: React.ReactNode; className?: string }) {
  return <span className={cn("font-mono text-xs tracking-wide text-ink-2", className)}>{children}</span>;
}
