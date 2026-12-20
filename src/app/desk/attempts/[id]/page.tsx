import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { getDb } from "@/db/client";
import { DisplayTitle, MonoLabel } from "@/components/display-title";
import { RuleQuote } from "@/components/rule-quote";
import { AppError } from "@/lib/errors";
import { formatPercent } from "@/lib/scoring";
import { attemptDetail } from "@/lib/services/history";
import { checkInBriefing } from "@/lib/quiz/briefing";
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

  return (
    <div className="space-y-10">
      <div className="space-y-3">
        <Link href={`/desk?building=${d.building.slug}`} className="text-sm text-ink-2 hover:text-ink">
          ← {d.building.name}
        </Link>
        <DisplayTitle accent={d.guestName} className="text-4xl sm:text-5xl">
          Briefing of{" "}
        </DisplayTitle>
        <MonoLabel>
          {d.reservationRef} · started {when(d.createdAt)} · submitted {when(d.submittedAt)}
        </MonoLabel>
        <p className={cn("font-mono text-lg", d.status !== "submitted" ? "text-ink-2" : d.passed ? "text-ok" : "text-error")}>
          {d.status !== "submitted"
            ? "in progress"
            : `${formatPercent(d.percentDisplay!)}% · ${d.passed ? "passed" : "not passed"} · final score ${d.finalScore?.toFixed(2)} of ${(d.maxPoints * totalWeight).toFixed(2)}`}
        </p>
        <MonoLabel>
          graded against rules {d.rules.contentHash.slice(0, 12)} (fetched {when(d.rules.fetchedAt)})
          {d.bank && ` · bank ${d.bank.runId.slice(0, 8)} from ${when(d.bank.createdAt)}, ${d.bank.provider ?? "?"}/${d.bank.model ?? "?"}, verifier ${d.bank.verifier}`}
          {d.servedFromFallback && " · served from an older bank"}
        </MonoLabel>
      </div>

      {d.status === "submitted" && (
        <section className="space-y-3">
          <h2 className="font-display text-2xl font-light">Check-in briefing</h2>
          <MonoLabel>only the rules&apos; own words and the stored explanations, costliest first · no AI-written text</MonoLabel>
          {briefing.lines.length === 0 ? (
            <p className="text-sm text-ink-2">Nothing to brief: every answer was right.</p>
          ) : (
            <ol className="space-y-3">
              {briefing.lines.map((l) => (
                <li key={l.sourceQuote} className="space-y-1 rounded-2xl bg-card p-4">
                  <MonoLabel className="uppercase">
                    {l.section} · risk {l.riskScore}
                  </MonoLabel>
                  <RuleQuote quote={l.sourceQuote} />
                  <p className="text-sm text-ink-2">{l.explanation}</p>
                </li>
              ))}
            </ol>
          )}
        </section>
      )}

      <section className="space-y-3">
        <h2 className="font-display text-2xl font-light">Attempts by this guest</h2>
        <ul className="flex flex-wrap gap-2">
          {d.history.map((h) => (
            <li key={h.id}>
              <Link
                href={`/desk/attempts/${h.id}`}
                className={cn(
                  "inline-block rounded-full border px-4 py-1.5 font-mono text-xs",
                  h.id === d.id ? "border-ink bg-ink text-primary-foreground" : "border-input text-ink-2 hover:text-ink",
                )}
              >
                #{h.number} {h.kind} · {h.percentDisplay === null ? h.status : `${formatPercent(h.percentDisplay)}%`}
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <section className="space-y-4">
        <h2 className="font-display text-2xl font-light">Every question, in the order shown</h2>
        <ol className="space-y-4">
          {d.questions.map((q) => (
            <li key={q.id} className="space-y-3 rounded-2xl bg-card p-5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <MonoLabel className="uppercase">
                  {q.position}. {q.section} · {q.multi ? "multi" : "single"}
                </MonoLabel>
                <MonoLabel>
                  score {q.score === null ? "—" : q.score} / {d.maxPoints} × weight {q.weight.toFixed(3)}
                </MonoLabel>
              </div>
              <p className="font-medium leading-snug">{q.stem}</p>
              <ul className="space-y-1 text-sm">
                {q.options.map((o, i) => {
                  const picked = q.selectedIndices.includes(i);
                  const right = q.correctIndices.includes(i);
                  return (
                    <li key={i} className={cn("flex gap-2", right ? "text-ok" : picked ? "text-error" : "text-ink-2")}>
                      <span className="w-14 shrink-0 font-mono text-xs leading-5">
                        {picked ? "chose" : ""} {right ? "✓" : ""}
                      </span>
                      {o}
                    </li>
                  );
                })}
              </ul>
              {q.selectedIndices.length === 0 && d.status === "submitted" && <p className="font-mono text-xs text-error">unanswered</p>}
              <RuleQuote quote={q.sourceQuote} />
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}

export default function AttemptPage({ params }: PageProps<"/desk/attempts/[id]">) {
  return (
    <Suspense fallback={<div className="h-96 rounded-2xl bg-card" />}>
      <Detail params={params} />
    </Suspense>
  );
}
