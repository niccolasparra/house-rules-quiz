import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { getDb } from "@/db/client";
import { Carousel } from "@/components/desk/carousel";
import { Code, Disclosure, PageTitle, Pill, SectionTitle, Stat } from "@/components/desk/ui";
import { RuleQuote } from "@/components/rule-quote";
import { AppError } from "@/lib/errors";
import { checkInBriefing } from "@/lib/quiz/briefing";
import { formatPercent } from "@/lib/scoring";
import { attemptDetail } from "@/lib/services/history";
import { updatesForAttempt, voidsOf } from "@/lib/services/rules-check";
import { attempts } from "@/db/schema";
import { eq } from "drizzle-orm";
import { RuleChange } from "@/components/rule-change";
import { cn } from "@/lib/utils";

function load(id: string) {
  try {
    return attemptDetail(getDb(), id);
  } catch (err) {
    if (err instanceof AppError && err.status === 404) return null;
    throw err;
  }
}

const when = (iso: string | null) => (iso ? iso.slice(0, 16).replace("T", " ") : "—");

async function Detail({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await params;
  const d = load(id);
  if (!d) notFound();
  const totalWeight = d.questions.reduce((s, q) => s + q.weight, 0);
  const briefing = checkInBriefing(d.questions.filter((q) => q.score !== null && q.score < d.maxPoints));
  const submitted = d.status === "submitted";
  const right = d.questions.filter((q) => q.score === d.maxPoints).length;
  const stay = getDb()
    .select({ checkIn: attempts.checkIn, checkOut: attempts.checkOut, guestsCount: attempts.guestsCount, hasCar: attempts.hasCar, hasPet: attempts.hasPet })
    .from(attempts)
    .where(eq(attempts.id, d.id))
    .get();
  const updates = updatesForAttempt(getDb(), d.id);
  const voids = voidsOf(getDb(), d.id);
  const answer = (v: boolean | null | undefined) => (v === true ? "yes" : v === false ? "no" : "not sure");

  return (
    <div className="space-y-10">
      <div className="rise flex flex-wrap items-end justify-between gap-4">
        <PageTitle back={{ href: `/desk?building=${d.building.slug}`, label: d.building.name }} meta={`${d.reservationRef} · ${submitted ? `submitted ${when(d.submittedAt)}` : `started ${when(d.createdAt)}`}`}>
          {d.guestName}
        </PageTitle>
        {d.history.length > 1 && (
          <div className="inline-flex gap-1 rounded-full bg-secondary p-1" aria-label="Attempts by this guest">
            {d.history.map((h) => (
              <Link
                key={h.id}
                href={`/desk/attempts/${h.id}`}
                aria-current={h.id === d.id ? "page" : undefined}
                className={cn(
                  "rounded-full px-3 py-1.5 text-sm transition-colors duration-200",
                  h.id === d.id ? "bg-ink font-medium text-primary-foreground" : "text-ink-2 hover:text-ink",
                )}
              >
                {h.number === 1 ? "First" : `Retake ${h.number - 1}`}
                {h.percentDisplay !== null && <span className="ml-1.5 opacity-70 tabular-nums">{formatPercent(h.percentDisplay)}%</span>}
              </Link>
            ))}
          </div>
        )}
      </div>

      <div className="rise grid grid-cols-2 gap-3 lg:grid-cols-3" style={{ animationDelay: "60ms" }}>
        <Stat
          label={submitted ? (d.passed ? "Passed" : "Not passed") : "In progress"}
          value={submitted ? `${formatPercent(d.percentDisplay!)}%` : "—"}
          meter={submitted ? (d.percentDisplay ?? 0) / 100 : null}
          tone={d.passed ? "ok" : "error"}
          detail="75% to pass"
        />
        <Stat label="Fully right" value={`${right} of ${d.questions.length}`} detail="partial credit on multi-answer" />
        <Stat label="Weighted score" value={submitted ? `${d.finalScore?.toFixed(1)}` : "—"} detail={`of ${(d.maxPoints * totalWeight).toFixed(1)} points`} />
      </div>

      {stay?.checkIn && (
        <p className="rise text-sm text-ink-2" style={{ animationDelay: "90ms" }}>
          Stay {stay.checkIn} → {stay.checkOut} · {stay.guestsCount} guest{stay.guestsCount === 1 ? "" : "s"} · car: {answer(stay.hasCar)} · pet or
          service animal: {answer(stay.hasPet)}
        </p>
      )}

      {updates.length > 0 && (
        <section className="rise min-w-0 space-y-4" style={{ animationDelay: "100ms" }}>
          <SectionTitle aside={<span className="text-xs text-ink-2">Queued in the outbox; delivery is simulated</span>}>Rule updates sent</SectionTitle>
          {updates.map((u) => (
            <article key={u.id} className="surface space-y-4 px-5 py-4">
              <div className="flex items-center gap-2 text-sm text-ink-2">
                <span className="tabular-nums">{when(u.createdAt)}</span>
                <Pill>{u.status}</Pill>
              </div>
              {u.changes.map((c) => (
                <RuleChange key={c.id} change={c} showTags />
              ))}
            </article>
          ))}
        </section>
      )}

      {submitted && (
        <section className="rise min-w-0 space-y-4" style={{ animationDelay: "120ms" }}>
          <SectionTitle aside={<span className="text-xs text-ink-2">The rules&apos; own words, costliest first</span>}>Check-in briefing</SectionTitle>
          {briefing.lines.length === 0 ? (
            <p className="text-sm text-ink-2">Nothing to brief: every answer was right.</p>
          ) : (
            <Carousel label="Rules to brief at check-in">
              {briefing.lines.map((l) => (
                <article key={l.sourceQuote} className="surface flex h-full flex-col gap-3 p-5">
                  <div className="flex items-center justify-between gap-2">
                    <Pill tone="gold">{l.section}</Pill>
                    <span className="text-xs text-ink-2">risk {l.riskScore} of 5</span>
                  </div>
                  <RuleQuote quote={l.sourceQuote} />
                  <p className="mt-auto text-sm text-ink-2">{l.explanation}</p>
                </article>
              ))}
            </Carousel>
          )}
        </section>
      )}

      <section className="rise space-y-4" style={{ animationDelay: "180ms" }}>
        <SectionTitle>Answers</SectionTitle>
        <ol className="space-y-2">
          {d.questions.map((q) => {
            const full = q.score === d.maxPoints;
            return (
              <li key={q.id} className="surface px-4 py-3">
                <Disclosure
                  summary={
                    <div className="flex items-center justify-between gap-3">
                      <p className="min-w-0 text-sm font-medium">
                        <span className="mr-2 text-ink-2 tabular-nums">{q.position}</span>
                        {q.stem}
                      </p>
                      {voids.has(q.id) ? (
                        <Pill tone="gold">Rule updated, not counted</Pill>
                      ) : q.score === null ? (
                        <Pill>—</Pill>
                      ) : (
                        <Pill tone={full ? "ok" : q.score > 0 ? "gold" : "error"}>
                          {q.score}/{d.maxPoints}
                        </Pill>
                      )}
                    </div>
                  }
                >
                  <div className="space-y-3 pb-1">
                    <ul className="space-y-1.5 text-sm">
                      {q.options.map((o, i) => {
                        const picked = q.selectedIndices.includes(i);
                        const correct = q.correctIndices.includes(i);
                        return (
                          <li key={i} className={cn("flex items-start gap-2", correct ? "text-ok" : picked ? "text-error" : "text-ink-2")}>
                            <span
                              className={cn(
                                "mt-0.5 grid size-4 shrink-0 place-items-center rounded-full text-[10px]",
                                picked ? (correct ? "bg-ok text-primary-foreground" : "bg-error text-primary-foreground") : correct ? "ring-1 ring-ok" : "ring-1 ring-ink/15",
                              )}
                              aria-label={picked ? "chosen" : undefined}
                            >
                              {picked ? "✓" : ""}
                            </span>
                            {o}
                          </li>
                        );
                      })}
                    </ul>
                    {q.selectedIndices.length === 0 && submitted && <Pill tone="error">Unanswered</Pill>}
                    <RuleQuote quote={q.sourceQuote} />
                    <p className="text-xs text-ink-2">
                      {q.section} · {q.multi ? "several answers" : "one answer"} · weight {q.weight.toFixed(2)}
                    </p>
                  </div>
                </Disclosure>
              </li>
            );
          })}
        </ol>
        <p className="text-xs text-ink-2">
          Graded against rules <Code>{d.rules.contentHash.slice(0, 12)}</Code> fetched {when(d.rules.fetchedAt)}
          {d.bank && (
            <>
              {" "}· bank from {when(d.bank.createdAt)} by {d.bank.provider ?? "?"}/{d.bank.model ?? "?"}
            </>
          )}
          {d.servedFromFallback && " · served from an older bank"}
        </p>
      </section>
    </div>
  );
}

export default function AttemptPage({ params }: PageProps<"/desk/attempts/[id]">) {
  return (
    <Suspense fallback={<div className="surface h-96" />}>
      <Detail params={params} />
    </Suspense>
  );
}
