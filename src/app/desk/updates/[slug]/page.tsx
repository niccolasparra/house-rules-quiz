import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { getDb } from "@/db/client";
import { buildings, type CheckGuest } from "@/db/schema";
import { Disclosure, PageTitle, Pill } from "@/components/desk/ui";
import { RuleChange } from "@/components/rule-change";
import { AppError } from "@/lib/errors";
import { checksOf } from "@/lib/services/rules-check";
import { cn } from "@/lib/utils";

async function load(slug: string) {
  try {
    return await checksOf(getDb(), slug);
  } catch (err) {
    if (err instanceof AppError && err.status === 404) return null;
    throw err;
  }
}

const when = (iso: string) => iso.slice(0, 16).replace("T", " ");
const outcomeLabel = { changed: "Rules changed", no_change: "No change", first_version: "First version" } as const;

function GuestList({ guests, tone }: { guests: CheckGuest[]; tone: "ok" | "neutral" }) {
  if (guests.length === 0) return <p className="text-sm text-ink-2">Nobody.</p>;
  return (
    <ul className="divide-y divide-border">
      {guests.map((g) => (
        <li key={g.attemptId} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2.5 text-sm">
          <Link href={`/desk/attempts/${g.attemptId}`} className="font-medium text-ink hover:text-gold">
            {g.guestName}
          </Link>
          <span className="text-xs text-ink-2">{g.reservationRef}</span>
          <span className={cn("basis-full text-ink-2", tone === "ok" && "text-ink")}>{g.reasons.join(" · ")}</span>
        </li>
      ))}
    </ul>
  );
}

async function Updates({ params }: { params: Promise<{ slug: string }> }) {
  await connection();
  const { slug } = await params;
  const data = await load(slug);
  if (!data) notFound();
  const all = getDb().select({ slug: buildings.slug, name: buildings.name }).from(buildings).all();

  return (
    <div className="space-y-8">
      <div className="rise flex flex-wrap items-end justify-between gap-4">
        <PageTitle meta="Each rules check: what changed, who gets an update and why, who is skipped and why">Rule updates</PageTitle>
        <div className="inline-flex gap-1 rounded-full bg-secondary p-1">
          {all.map((b) => (
            <Link
              key={b.slug}
              href={`/desk/updates/${b.slug}`}
              aria-current={b.slug === slug ? "page" : undefined}
              className={cn(
                "rounded-full px-3.5 py-1.5 text-sm transition-[background-color,color] duration-200",
                b.slug === slug ? "bg-ink font-medium text-primary-foreground" : "text-ink-2 hover:text-ink",
              )}
            >
              {b.name}
            </Link>
          ))}
        </div>
      </div>

      {data.checks.length === 0 && (
        <div className="surface px-6 py-8 text-sm text-ink-2">
          No rules check has run for {data.building.name} yet. A weekly scheduler calls{" "}
          <code className="font-mono text-xs">POST /api/buildings/{slug}/rules-check</code>, or run{" "}
          <code className="font-mono text-xs">npm run rules:check -- {slug}</code>.
        </div>
      )}

      <div className="space-y-4">
        {data.checks.map((c, i) => (
          <section key={c.id} className="surface rise space-y-5 px-6 py-5" style={{ animationDelay: `${i * 40}ms` }}>
            <header className="flex flex-wrap items-center gap-3">
              <h2 className="text-base font-semibold tracking-tight">{when(c.createdAt)}</h2>
              <Pill tone={c.outcome === "changed" ? "gold" : "neutral"}>{outcomeLabel[c.outcome]}</Pill>
              <span className="text-sm text-ink-2 tabular-nums">
                {c.changeCount} change{c.changeCount === 1 ? "" : "s"} · {c.report.notified.length} notified · {c.report.skipped.length} skipped
              </span>
            </header>

            {c.changes.length > 0 && (
              <div className="space-y-4">
                {c.changes.map((ch) => (
                  <RuleChange key={ch.id} change={ch} showTags />
                ))}
              </div>
            )}

            {c.outcome === "changed" && (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="min-w-0 space-y-1">
                  <h3 className="flex items-center gap-2 text-sm font-medium">
                    Notified <Pill tone="ok">{c.report.notified.length}</Pill>
                  </h3>
                  <GuestList guests={c.report.notified} tone="ok" />
                </div>
                <div className="min-w-0 space-y-1">
                  <Disclosure
                    summary={
                      <span className="flex items-center gap-2 text-sm font-medium">
                        Skipped <Pill>{c.report.skipped.length}</Pill>
                      </span>
                    }
                  >
                    <GuestList guests={c.report.skipped} tone="neutral" />
                  </Disclosure>
                </div>
              </div>
            )}
          </section>
        ))}
      </div>
    </div>
  );
}

export default function UpdatesPage({ params }: PageProps<"/desk/updates/[slug]">) {
  return (
    <Suspense fallback={<div className="h-96 rounded-2xl bg-card" />}>
      <Updates params={params} />
    </Suspense>
  );
}
