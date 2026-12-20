import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { getDb } from "@/db/client";
import { buildings } from "@/db/schema";
import { DisplayTitle, MonoLabel } from "@/components/display-title";
import { formatPercent } from "@/lib/scoring";
import { insights, latestAttemptsPerGuest } from "@/lib/services/admin";
import { servingBank } from "@/lib/services/bank";
import { BuildingTabs } from "./building-tabs";
import { GenerateButton } from "./generate-button";

const pct = (r: number | null) => (r === null ? "—" : `${Math.round(r * 100)}%`);

async function Desk({ searchParams }: { searchParams: Promise<{ building?: string | string[] }> }) {
  await connection();
  const db = getDb();
  const all = db.select({ id: buildings.id, slug: buildings.slug, name: buildings.name }).from(buildings).all();
  if (all.length === 0) return <p className="text-ink-2">No buildings. Run <code className="font-mono">npm run db:seed</code>.</p>;
  const requested = (await searchParams).building;
  const building = all.find((b) => b.slug === requested) ?? all[0];
  const bank = servingBank(db, building.id);
  const [guests, stats] = await Promise.all([latestAttemptsPerGuest(db, building.slug), insights(db, building.slug)]);

  return (
    <div className="space-y-10">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <DisplayTitle accent="arrivals" className="text-4xl sm:text-5xl">
          Before{" "}
        </DisplayTitle>
        <BuildingTabs buildings={all} active={building.slug} base="/desk" />
      </div>

      <section className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-2xl bg-card px-5 py-4">
        {bank ? (
          <>
            <MonoLabel>bank {bank.questions.length} questions · rules {bank.contentHash.slice(0, 12)}</MonoLabel>
            {bank.servedFromFallback && (
              <MonoLabel className="text-error">serving an older bank: the newest rules failed to generate</MonoLabel>
            )}
            <Link href={`/desk/bank/${building.slug}`} className="text-sm text-gold underline underline-offset-4">
              See the questions against the rules
            </Link>
          </>
        ) : (
          <>
            <span className="text-sm text-error">No question bank yet. Guests cannot start a briefing.</span>
            <GenerateButton slug={building.slug} label="Generate bank" />
          </>
        )}
      </section>

      <div className="grid gap-10 lg:grid-cols-[1.4fr_1fr]">
        <section className="space-y-4">
          <h2 className="font-display text-2xl font-light">Guests</h2>
          {guests.length === 0 && <p className="text-sm text-ink-2">No briefings yet for {building.name}.</p>}
          <ul className="space-y-3">
            {guests.map((g) => (
              <li key={g.token} className="space-y-3 rounded-2xl bg-card p-5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div>
                    <Link href={`/desk/attempts/${g.id}`} className="font-medium underline-offset-4 hover:underline">
                      {g.guestName}
                    </Link>
                    <MonoLabel>
                      {g.reservationRef} · attempt {g.attemptNumber}
                      {g.attemptNumber > 1 ? " · history and every answer →" : " · every answer →"}
                    </MonoLabel>
                  </div>
                  {g.status === "submitted" ? (
                    <span className={`font-mono text-sm ${g.passed ? "text-ok" : "text-error"}`}>
                      {formatPercent(g.percent!)}% · {g.passed ? "passed" : "not passed"}
                    </span>
                  ) : (
                    <MonoLabel>in progress</MonoLabel>
                  )}
                </div>
                {g.rulesToBrief.length > 0 && (
                  <div className="space-y-2 border-t border-border pt-3">
                    <MonoLabel>brief at check-in, costliest first</MonoLabel>
                    <ul className="space-y-2">
                      {g.rulesToBrief.map((r) => (
                        <li key={r.questionId} className="text-sm">
                          <span className="mr-2 font-mono text-xs text-gold">risk {r.riskScore}</span>
                          <span className="text-ink-2">{r.section}:</span> {r.explanation}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {g.status === "submitted" && g.rulesToBrief.length === 0 && (
                  <p className="text-sm text-ink-2">Nothing to brief: every answer was right.</p>
                )}
              </li>
            ))}
          </ul>
        </section>

        <section className="space-y-4">
          <h2 className="font-display text-2xl font-light">Most missed</h2>
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-2xl bg-card p-4">
              <p className="font-display text-3xl font-light">{pct(stats.firstAttempts.passRate)}</p>
              <MonoLabel>first-attempt pass rate · n={stats.firstAttempts.count}</MonoLabel>
            </div>
            <div className="rounded-2xl bg-card p-4">
              <p className="font-display text-3xl font-light">{pct(stats.retakes.passRate)}</p>
              <MonoLabel>retake pass rate · n={stats.retakes.count}</MonoLabel>
            </div>
          </div>
          <p className="text-xs text-ink-2">Counts each guest&apos;s first submitted attempt only, before they saw any explanation.</p>
          {stats.questions.filter((q) => q.missed > 0).length === 0 ? (
            <p className="text-sm text-ink-2">No misses yet.</p>
          ) : (
            <ol className="space-y-3">
              {stats.questions
                .filter((q) => q.missed > 0)
                .slice(0, 6)
                .map((q) => (
                  <li key={q.questionId} className="space-y-2 rounded-2xl bg-card p-4">
                    <div className="flex items-baseline justify-between gap-3">
                      <MonoLabel className="uppercase">{q.section}</MonoLabel>
                      <MonoLabel>
                        {q.missed}/{q.asked} missed
                      </MonoLabel>
                    </div>
                    <div className="h-1 overflow-hidden rounded-full bg-secondary">
                      <div className="h-full bg-error" style={{ width: `${q.missRate * 100}%` }} />
                    </div>
                    <p className="text-sm leading-snug">{q.stem}</p>
                    {q.mostChosenWrongOption && (
                      <p className="text-xs text-ink-2">
                        Most chosen wrong answer ({q.mostChosenWrongOption.count}×):{" "}
                        <span className="text-error">{q.mostChosenWrongOption.text}</span>
                      </p>
                    )}
                  </li>
                ))}
            </ol>
          )}
          {stats.sections.length > 0 && (
            <div className="space-y-2 rounded-2xl bg-card p-4">
              <MonoLabel>by section</MonoLabel>
              <ul className="space-y-1.5">
                {stats.sections.map((s) => (
                  <li key={s.section} className="flex items-center gap-3 text-sm">
                    <span className="w-32 shrink-0 truncate">{s.section}</span>
                    <span className="h-1 flex-1 overflow-hidden rounded-full bg-secondary">
                      <span className="block h-full bg-error" style={{ width: `${s.missRate * 100}%` }} />
                    </span>
                    <MonoLabel className="w-10 text-right">{pct(s.missRate)}</MonoLabel>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

export default function DeskPage({ searchParams }: PageProps<"/desk">) {
  return (
    <Suspense fallback={<div className="h-96 rounded-2xl bg-card" />}>
      <Desk searchParams={searchParams} />
    </Suspense>
  );
}
