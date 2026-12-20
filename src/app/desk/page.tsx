import { Suspense } from "react";
import { connection } from "next/server";
import { getDb } from "@/db/client";
import { buildings } from "@/db/schema";
import { Carousel } from "@/components/desk/carousel";
import { ArrowLink, Disclosure, PageTitle, Pill, SectionTitle, Stat } from "@/components/desk/ui";
import { formatPercent } from "@/lib/scoring";
import { insights, latestAttemptsPerGuest } from "@/lib/services/admin";
import { servingBank } from "@/lib/services/bank";
import { BuildingTabs } from "./building-tabs";
import { GenerateButton } from "./generate-button";

const pct = (r: number | null) => (r === null ? "No data" : `${Math.round(r * 100)}%`);

async function Desk({ searchParams }: { searchParams: Promise<{ building?: string | string[] }> }) {
  await connection();
  const db = getDb();
  const all = db.select({ id: buildings.id, slug: buildings.slug, name: buildings.name }).from(buildings).all();
  if (all.length === 0) return <p className="text-ink-2">No buildings yet. Run npm run db:seed.</p>;
  const requested = (await searchParams).building;
  const building = all.find((b) => b.slug === requested) ?? all[0];
  const bank = servingBank(db, building.id);
  const [guests, stats] = await Promise.all([latestAttemptsPerGuest(db, building.slug), insights(db, building.slug)]);
  const missed = stats.questions.filter((q) => q.missed > 0).slice(0, 8);
  const toBrief = guests.filter((g) => g.rulesToBrief.length > 0).length;

  return (
    <div className="space-y-10">
      <div className="rise flex flex-wrap items-end justify-between gap-4">
        <PageTitle
          meta={
            bank
              ? `${guests.length} guest${guests.length === 1 ? "" : "s"} · ${toBrief} to brief at check-in`
              : "No question bank yet: guests cannot start a briefing."
          }
        >
          Before arrivals
        </PageTitle>
        <BuildingTabs buildings={all} active={building.slug} base="/desk" />
      </div>

      {!bank && (
        <div className="surface flex flex-wrap items-center justify-between gap-4 p-5">
          <p className="text-sm">Generate the bank so guests can start.</p>
          <GenerateButton slug={building.slug} label="Generate bank" />
        </div>
      )}
      {bank?.servedFromFallback && (
        <Pill tone="error">Serving an older bank: the newest rules failed to generate</Pill>
      )}

      <div className="rise grid grid-cols-2 gap-3 lg:grid-cols-4" style={{ animationDelay: "60ms" }}>
        <Stat label="First-attempt pass rate" value={pct(stats.firstAttempts.passRate)} meter={stats.firstAttempts.passRate} tone="ok" detail={`${stats.firstAttempts.count} guests`} />
        <Stat label="Retake pass rate" value={pct(stats.retakes.passRate)} meter={stats.retakes.passRate} detail={`${stats.retakes.count} retakes`} />
        <Stat label="Guests to brief" value={String(toBrief)} detail="missed at least one rule" />
        <div className="surface flex flex-col justify-between gap-3 p-4">
          <span className="text-xs text-ink-2">Question bank</span>
          <span className="text-2xl font-semibold tracking-tight tabular-nums">{bank ? bank.questions.length : 0}</span>
          <ArrowLink href={`/desk/bank/${building.slug}`}>See against the rules</ArrowLink>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-10 lg:grid-cols-[1.3fr_1fr]">
        <section className="rise min-w-0 space-y-4" style={{ animationDelay: "120ms" }}>
          <SectionTitle>Guests</SectionTitle>
          {guests.length === 0 && <p className="text-sm text-ink-2">No briefings yet for {building.name}.</p>}
          <ul className="space-y-2">
            {guests.map((g) => (
              <li key={g.token} className="surface surface-hover px-4 py-3">
                <Disclosure
                  summary={
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate font-medium">{g.guestName}</p>
                        <p className="text-xs text-ink-2">
                          {g.reservationRef}
                          {g.attemptNumber > 1 && ` · attempt ${g.attemptNumber}`}
                        </p>
                      </div>
                      {g.status === "submitted" ? (
                        <Pill tone={g.passed ? "ok" : "error"}>{formatPercent(g.percent!)}%</Pill>
                      ) : (
                        <Pill>In progress</Pill>
                      )}
                    </div>
                  }
                >
                  <div className="space-y-3 pb-1">
                    {g.status === "submitted" && g.rulesToBrief.length === 0 && (
                      <p className="text-sm text-ink-2">Nothing to brief: every answer was right.</p>
                    )}
                    {g.rulesToBrief.length > 0 && (
                      <ul className="space-y-2">
                        {g.rulesToBrief.slice(0, 3).map((r) => (
                          <li key={r.questionId} className="flex gap-2 text-sm">
                            <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-gold" aria-hidden />
                            <span>{r.explanation}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                    {g.rulesToBrief.length > 3 && <p className="text-xs text-ink-2">+{g.rulesToBrief.length - 3} more in the full briefing</p>}
                    <ArrowLink href={`/desk/attempts/${g.id}`}>{g.status === "submitted" ? "Full briefing and answers" : "See progress"}</ArrowLink>
                  </div>
                </Disclosure>
              </li>
            ))}
          </ul>
        </section>

        <section className="rise min-w-0 space-y-4" style={{ animationDelay: "180ms" }}>
          <SectionTitle>Most missed</SectionTitle>
          {missed.length === 0 ? (
            <p className="text-sm text-ink-2">No misses yet.</p>
          ) : (
            <Carousel label="Most missed questions">
              {missed.map((q) => (
                <article key={q.questionId} className="surface flex h-full flex-col gap-3 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <Pill>{q.section}</Pill>
                    <span className="text-xs text-ink-2 tabular-nums">
                      {q.missed} of {q.asked} missed
                    </span>
                  </div>
                  <p className="text-sm leading-snug font-medium">{q.stem}</p>
                  <div className="h-1.5 overflow-hidden rounded-full bg-secondary" aria-hidden>
                    <div className="h-full rounded-full bg-error" style={{ width: `${q.missRate * 100}%` }} />
                  </div>
                  {q.mostChosenWrongOption && (
                    <p className="mt-auto text-xs text-ink-2">
                      Often chosen: <span className="text-error">{q.mostChosenWrongOption.text}</span>
                    </p>
                  )}
                </article>
              ))}
            </Carousel>
          )}
          {stats.sections.length > 0 && (
            <div className="surface px-4 py-3">
              <Disclosure summary={<span className="text-sm font-medium">Misses by section</span>}>
                <ul className="space-y-2 pb-1">
                  {stats.sections.map((s) => (
                    <li key={s.section} className="flex items-center gap-3 text-sm">
                      <span className="w-32 shrink-0 truncate text-ink-2">{s.section}</span>
                      <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-secondary">
                        <span className="block h-full rounded-full bg-error" style={{ width: `${s.missRate * 100}%` }} />
                      </span>
                      <span className="w-10 text-right text-xs text-ink-2 tabular-nums">{pct(s.missRate)}</span>
                    </li>
                  ))}
                </ul>
              </Disclosure>
            </div>
          )}
          <p className="text-xs text-ink-2">Pass rates count each guest&apos;s first attempt, before they saw any answer.</p>
        </section>
      </div>
    </div>
  );
}

export default function DeskPage({ searchParams }: PageProps<"/desk">) {
  return (
    <Suspense fallback={<div className="surface h-96" />}>
      <Desk searchParams={searchParams} />
    </Suspense>
  );
}
