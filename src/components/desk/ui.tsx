/**
 * Desk building blocks, after the CompanyOS (robot.com) dashboards: one type family, small muted labels in
 * sentence case, numbers that lead, soft pill badges, quiet surfaces, and disclosures for anything secondary.
 */
import Link from "next/link";
import { cn } from "@/lib/utils";

export function Chevron({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden className={cn("chev size-4 shrink-0 text-ink-2", className)}>
      <path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function Arrow({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden className={cn("size-3.5 transition-transform duration-200 group-hover:translate-x-0.5", className)}>
      <path d="M3 8h9.5M8.5 4l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Page heading: one weight, data underneath (never a kicker above). */
export function PageTitle({ children, meta, back }: { children: React.ReactNode; meta?: React.ReactNode; back?: { href: string; label: string } }) {
  return (
    <div className="space-y-2">
      {back && (
        <Link href={back.href} className="group inline-flex items-center gap-1 text-sm text-ink-2 transition-colors hover:text-ink">
          <Arrow className="rotate-180 group-hover:-translate-x-0.5 group-hover:translate-x-0" />
          {back.label}
        </Link>
      )}
      <h1 className="text-3xl font-semibold tracking-tight text-balance text-ink sm:text-4xl">{children}</h1>
      {meta && <p className="text-sm text-ink-2">{meta}</p>}
    </div>
  );
}

export function SectionTitle({ children, aside }: { children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <h2 className="text-lg font-semibold tracking-tight text-ink">{children}</h2>
      {aside}
    </div>
  );
}

type Tone = "neutral" | "ok" | "error" | "gold";
const tones: Record<Tone, string> = {
  neutral: "bg-secondary text-ink-2",
  ok: "bg-ok/12 text-ok",
  error: "bg-error-soft text-error",
  gold: "bg-gold-soft text-gold",
};

export function Pill({ tone = "neutral", children, className }: { tone?: Tone; children: React.ReactNode; className?: string }) {
  return (
    <span className={cn("inline-flex h-6 shrink-0 items-center gap-1 rounded-full px-2.5 text-xs font-medium whitespace-nowrap tabular-nums", tones[tone], className)}>
      {children}
    </span>
  );
}

/** A number that leads, with a thin meter and the counts behind it, so it is never shown bare. */
export function Stat({ label, value, detail, meter, tone = "neutral" }: { label: string; value: string; detail?: string; meter?: number | null; tone?: "neutral" | "ok" | "error" }) {
  return (
    <div className="surface flex flex-col gap-2 p-4">
      <span className="text-xs text-ink-2">{label}</span>
      <span className="text-2xl font-semibold tracking-tight tabular-nums">{value}</span>
      {meter !== undefined && (
        <div className="h-1.5 overflow-hidden rounded-full bg-secondary" aria-hidden>
          <div
            className={cn("h-full rounded-full", tone === "ok" ? "bg-ok" : tone === "error" ? "bg-error" : "bg-ink/70")}
            style={{ width: `${Math.min(1, Math.max(0, meter ?? 0)) * 100}%` }}
          />
        </div>
      )}
      {detail && <span className="text-xs text-ink-2">{detail}</span>}
    </div>
  );
}

/** Accordion item on native <details>: keyboard and screen-reader behaviour for free, animated open. */
export function Disclosure({
  summary,
  children,
  defaultOpen,
  className,
}: {
  summary: React.ReactNode;
  children: React.ReactNode;
  defaultOpen?: boolean;
  className?: string;
}) {
  return (
    <details className={cn("disclosure group/d", className)} open={defaultOpen}>
      <summary className="flex items-center gap-3 rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/40">
        <Chevron />
        <div className="min-w-0 flex-1">{summary}</div>
      </summary>
      <div className="disclosure-body pt-3 pl-7">{children}</div>
    </details>
  );
}

export function ArrowLink({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) {
  return (
    <Link href={href} className={cn("group inline-flex items-center gap-1.5 text-sm font-medium text-gold transition-colors hover:text-ink", className)}>
      {children}
      <Arrow />
    </Link>
  );
}

/** Code-like identifiers (hashes, ids) are the only monospace on the desk. */
export function Code({ children }: { children: React.ReactNode }) {
  return <code className="rounded-md bg-secondary px-1.5 py-0.5 font-mono text-[11px] text-ink-2">{children}</code>;
}
