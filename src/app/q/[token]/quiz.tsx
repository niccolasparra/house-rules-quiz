"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { DisplayTitle, MonoLabel } from "@/components/display-title";
import { RuleQuote } from "@/components/rule-quote";
import { Carousel } from "@/components/desk/carousel";
import { Disclosure, Pill } from "@/components/desk/ui";
import { Button } from "@/components/ui/button";
import { apiCall } from "@/lib/client-api";
import { cn } from "@/lib/utils";
import type { AttemptView, GuestQuestion } from "@/lib/services/attempts";
import { StayStep, UpdatesBanner } from "./stay-step";
import { Walkthrough, useFirstVisit } from "./walkthrough";

type Screen = { kind: "question"; index: number } | { kind: "review" };
type SaveState = "idle" | "saving" | "saved" | "error";

const LETTERS = ["A", "B", "C", "D"];

export function Quiz({ initial, buildingName }: { initial: AttemptView; buildingName: string }) {
  const router = useRouter();
  const [view, setView] = useState(initial);
  const [answers, setAnswers] = useState<Record<string, number[]>>(initial.answers);
  const firstUnanswered = initial.questions.findIndex((q) => !(initial.answers[q.id]?.length > 0));
  const [screen, setScreen] = useState<Screen>(
    firstUnanswered === -1 ? { kind: "review" } : { kind: "question", index: firstUnanswered },
  );
  const [save, setSave] = useState<SaveState>("idle");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const pendingSaves = useRef(0);
  // The optional car / pet step, once, before the first answer (not on attempts made before Change 1).
  const [askStay, setAskStay] = useState(
    initial.status === "in_progress" &&
      Object.keys(initial.answers).length === 0 &&
      initial.stay.checkIn !== null &&
      initial.stay.hasCar === null &&
      initial.stay.hasPet === null,
  );
  const showWalkthrough = useFirstVisit(view.status === "in_progress" && Object.keys(initial.answers).length === 0);

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [screen]);

  if (view.status === "submitted" && view.result) {
    return <Result view={view} buildingName={buildingName} onRetake={retake} pending={pending} error={error} />;
  }
  if (showWalkthrough.open) return <Walkthrough onDone={showWalkthrough.close} total={view.questions.length} />;
  if (askStay) {
    return (
      <StayStep
        token={view.token}
        onDone={(stay) => {
          if (stay) setView({ ...view, stay: { ...view.stay, ...stay } });
          setAskStay(false);
        }}
      />
    );
  }

  async function choose(q: GuestQuestion, index: number) {
    const current = answers[q.id] ?? [];
    const next = q.multi
      ? current.includes(index)
        ? current.filter((i) => i !== index)
        : [...current, index].sort((a, b) => a - b)
      : current[0] === index
        ? []
        : [index];
    const previous = answers;
    setAnswers({ ...answers, [q.id]: next });
    setSave("saving");
    setError(null);
    pendingSaves.current++;
    const res = await apiCall(`/api/attempts/${view.token}/answers/${q.id}`, "PUT", { selectedIndices: next });
    pendingSaves.current--;
    if (res.ok) {
      if (pendingSaves.current === 0) setSave("saved");
    } else {
      setAnswers(previous);
      setSave("error");
      setError(res.code === "ATTEMPT_SUBMITTED" ? "This briefing was already submitted. Reload the page." : res.message);
    }
  }

  async function submit() {
    setPending(true);
    setError(null);
    const res = await apiCall<AttemptView>(`/api/attempts/${view.token}/submit`, "POST");
    setPending(false);
    if (res.ok) setView(res.data);
    else setError(res.message);
  }

  async function retake() {
    setPending(true);
    setError(null);
    const res = await apiCall<{ url: string }>(`/api/attempts/${view.token}/retake`, "POST");
    if (res.ok) router.push(res.data.url);
    else {
      setPending(false);
      setError(res.message);
    }
  }

  const total = view.questions.length;
  // A voided question (its rule changed) needs no answer.
  const answeredCount = view.questions.filter((q) => q.voided || answers[q.id]?.length > 0).length;

  if (screen.kind === "review") {
    const unanswered = total - answeredCount;
    return (
      <div className="flex flex-1 flex-col gap-6 pt-6">
        <Header updates={view.updates} buildingName={buildingName} progress={`${answeredCount} / ${total} answered`} />
        <DisplayTitle as="h2" accent="submit" className="text-3xl sm:text-4xl">
          Ready to{" "}
        </DisplayTitle>
        <ol className="divide-y divide-border rounded-2xl bg-card">
          {view.questions.map((q, i) => {
            const done = q.voided !== null || answers[q.id]?.length > 0;
            return (
              <li key={q.id}>
                <button
                  type="button"
                  onClick={() => setScreen({ kind: "question", index: i })}
                  className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-secondary/60"
                >
                  <MonoLabel className="pt-0.5">{String(i + 1).padStart(2, "0")}</MonoLabel>
                  <span className="flex-1 text-sm leading-snug">{q.stem}</span>
                  <MonoLabel className={q.voided ? "text-ink-2" : done ? "text-gold" : "text-error"}>
                    {q.voided ? "not counted" : done ? "answered" : "empty"}
                  </MonoLabel>
                </button>
              </li>
            );
          })}
        </ol>
        {unanswered > 0 && (
          <p className="rounded-xl bg-error-soft px-4 py-3 text-sm text-error">
            {unanswered === 1 ? "1 question is" : `${unanswered} questions are`} unanswered and will score 0.
          </p>
        )}
        {error && <ErrorNote message={error} />}
        <div className="mt-auto flex gap-3 pb-2">
          <Button variant="outline" size="lg" onClick={() => setScreen({ kind: "question", index: total - 1 })}>
            Back
          </Button>
          <Button size="lg" className="flex-1" onClick={submit} disabled={pending}>
            {pending ? "Scoring…" : "Submit answers"}
          </Button>
        </div>
      </div>
    );
  }

  const q = view.questions[screen.index];
  const selected = answers[q.id] ?? [];
  const isLast = screen.index === total - 1;

  return (
    <div className="flex flex-1 flex-col gap-6 pt-6">
      <Header updates={view.updates}
        buildingName={buildingName}
        progress={`${String(screen.index + 1).padStart(2, "0")} / ${String(total).padStart(2, "0")}`}
        save={save}
      />
      <div className="h-1 overflow-hidden rounded-full bg-secondary" aria-hidden>
        <div className="h-full bg-gold transition-[width]" style={{ width: `${(answeredCount / total) * 100}%` }} />
      </div>
      <div className="space-y-3">
        <MonoLabel className="uppercase">{q.section}</MonoLabel>
        <h2 className="text-xl leading-snug font-medium text-ink sm:text-2xl">{q.stem}</h2>
        {!q.voided && <p className="text-sm text-ink-2">{q.multi ? "Select every true statement." : "Choose one answer."}</p>}
      </div>
      {q.voided && (
        <div role="note" className="space-y-2 rounded-2xl border border-gold/40 bg-gold-soft/50 px-4 py-3">
          <p className="text-sm font-medium text-ink">Rule updated, this question does not count</p>
          {q.voided.newText ? (
            <p className="border-l-2 border-gold/70 pl-3 text-sm text-ink">“{q.voided.newText}”</p>
          ) : (
            <p className="text-sm text-ink-2">The rule this question was about was removed.</p>
          )}
        </div>
      )}
      <div role={q.multi ? "group" : "radiogroup"} aria-label={q.stem} className={cn("space-y-3", q.voided && "hidden")}>
        {q.options.map((option, i) => {
          const on = selected.includes(i);
          return (
            <button
              key={i}
              type="button"
              role={q.multi ? "checkbox" : "radio"}
              aria-checked={on}
              onClick={() => choose(q, i)}
              className={cn(
                "flex w-full items-start gap-4 rounded-2xl border bg-card px-4 py-4 text-left transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/40",
                on ? "border-gold bg-gold-soft/60" : "border-transparent hover:border-input",
              )}
            >
              <span
                aria-hidden
                className={cn(
                  "mt-0.5 flex size-7 shrink-0 items-center justify-center border font-mono text-xs",
                  q.multi ? "rounded-md" : "rounded-full",
                  on ? "border-gold bg-gold text-primary-foreground" : "border-input text-ink-2",
                )}
              >
                {LETTERS[i]}
              </span>
              <span className="text-[16px] leading-snug">{option}</span>
            </button>
          );
        })}
      </div>
      {error && <ErrorNote message={error} />}
      <div className="mt-auto flex gap-3 pb-2">
        <Button
          variant="outline"
          size="lg"
          disabled={screen.index === 0}
          onClick={() => setScreen({ kind: "question", index: screen.index - 1 })}
        >
          Back
        </Button>
        <Button
          size="lg"
          className="flex-1"
          onClick={() => setScreen(isLast ? { kind: "review" } : { kind: "question", index: screen.index + 1 })}
        >
          {isLast ? "Review answers" : selected.length || q.voided ? "Next" : "Skip for now"}
        </Button>
      </div>
    </div>
  );
}

function Header({
  buildingName,
  progress,
  save,
  updates = [],
}: {
  buildingName: string;
  progress: string;
  save?: SaveState;
  updates?: AttemptView["updates"];
}) {
  return (
    <>
      <div className="flex items-baseline justify-between gap-3">
      <span className="text-sm text-ink-2">{buildingName}</span>
      <span className="flex items-baseline gap-3">
        {save && save !== "idle" && (
          <MonoLabel className={cn(save === "error" && "text-error")} aria-live="polite">
            {save === "saving" ? "saving…" : save === "saved" ? "saved" : "not saved"}
          </MonoLabel>
        )}
        <MonoLabel>{progress}</MonoLabel>
      </span>
      </div>
      <UpdatesBanner updates={updates} />
    </>
  );
}

function ErrorNote({ message }: { message: string }) {
  return (
    <p role="alert" className="rounded-xl bg-error-soft px-4 py-3 text-sm text-error">
      {message}
    </p>
  );
}

function Result({
  view,
  buildingName,
  onRetake,
  pending,
  error,
}: {
  view: AttemptView;
  buildingName: string;
  onRetake: () => void;
  pending: boolean;
  error: string | null;
}) {
  const result = view.result!;
  const missed = result.perQuestion.filter((r) => r.missed);
  const counted = result.perQuestion.filter((r) => !r.voided);
  const fullyRight = counted.length - missed.length;
  const byId = new Map(view.questions.map((q) => [q.id, q]));
  return (
    <div className="flex flex-col gap-8 pt-6">
      <Header updates={view.updates} buildingName={buildingName} progress="submitted" />

      <section className="rise surface space-y-5 p-6">
        <div className="flex items-start justify-between gap-3">
          <h2 className="text-2xl font-semibold tracking-tight text-balance">
            {result.passed ? (
              <>
                You&apos;re <span className="text-gold">briefed</span>
              </>
            ) : (
              "Not passed yet"
            )}
          </h2>
          <Pill tone={result.passed ? "ok" : "error"}>{result.passed ? "Passed" : "Below 75%"}</Pill>
        </div>
        <p className="text-6xl font-semibold tracking-tight text-ink tabular-nums">
          {result.percentDisplay.toFixed(1)}
          <span className="text-3xl text-ink-2">%</span>
        </p>
        <div className="space-y-1.5">
          <div className="relative h-2 overflow-hidden rounded-full bg-secondary" aria-hidden>
            <div
              className={cn("h-full rounded-full transition-[width] duration-700", result.passed ? "bg-ok" : "bg-error")}
              style={{ width: `${Math.min(100, result.percentDisplay)}%` }}
            />
            <div className="absolute inset-y-0 left-[75%] w-0.5 bg-ink/40" />
          </div>
          <div className="flex justify-between text-xs text-ink-2">
            <span>
              {fullyRight} of {counted.length} fully right
              {counted.length < result.perQuestion.length && ` · ${result.perQuestion.length - counted.length} did not count (rule updated)`}
            </span>
            <span>75% to pass</span>
          </div>
        </div>
        <p className="text-sm text-ink-2">
          {result.passed
            ? missed.length
              ? "The front desk will go over the points below with you at check-in."
              : "Every answer was right. See you at check-in."
            : "Read the points below, then try a new set of questions."}
        </p>
        <Disclosure summary={<span className="text-sm text-ink-2">How the score works</span>}>
          <p className="pb-1 text-sm text-ink-2">
            Weighted score {result.finalScore.toFixed(2)} of 4. Later questions cover costlier rules and weigh more; a
            multi-answer question gives partial credit.
          </p>
        </Disclosure>
      </section>

      {missed.length > 0 && (
        <section className="rise space-y-4" style={{ animationDelay: "80ms" }}>
          <div className="flex items-baseline justify-between gap-3">
            <h3 className="text-lg font-semibold tracking-tight">What to remember</h3>
            <span className="text-xs text-ink-2 tabular-nums">{missed.length} to review</span>
          </div>
          <Carousel label="Rules to remember">
            {missed.map((r) => {
              const q = byId.get(r.questionId)!;
              return (
                <article key={r.questionId} className="surface flex h-full flex-col gap-3 p-5">
                  <div className="flex items-center justify-between gap-2">
                    <Pill>{q.section}</Pill>
                    <Pill tone={r.score > 0 ? "gold" : "error"}>{r.score.toFixed(1)} / 4</Pill>
                  </div>
                  <p className="font-medium leading-snug">{q.stem}</p>
                  <ul className="space-y-1.5 text-sm">
                    {q.options.map((o, i) => {
                      const correct = r.correctIndices.includes(i);
                      const chosen = r.selectedIndices.includes(i);
                      if (!correct && !chosen) return null;
                      return (
                        <li key={i} className={cn("flex items-start gap-2", correct ? "text-ok" : "text-error")}>
                          <span
                            className={cn(
                              "mt-0.5 grid size-4 shrink-0 place-items-center rounded-full text-[10px]",
                              correct ? (chosen ? "bg-ok text-primary-foreground" : "ring-1 ring-ok") : "bg-error text-primary-foreground",
                            )}
                            aria-label={correct ? (chosen ? "your right pick" : "right answer you missed") : "your wrong pick"}
                          >
                            {correct ? (chosen ? "✓" : "") : "✕"}
                          </span>
                          <span className={cn(!correct && "line-through decoration-1")}>{o}</span>
                        </li>
                      );
                    })}
                  </ul>
                  <p className="text-sm text-ink-2">{r.explanation}</p>
                  <div className="mt-auto border-t border-border/60 pt-3">
                    <Disclosure summary={<span className="text-sm font-medium text-gold">See the rule</span>}>
                      <RuleQuote quote={r.sourceQuote} />
                    </Disclosure>
                  </div>
                </article>
              );
            })}
          </Carousel>
          <div className="flex flex-wrap gap-2 text-xs text-ink-2">
            <span className="inline-flex items-center gap-1.5">
              <span className="grid size-4 place-items-center rounded-full bg-ok text-[10px] text-primary-foreground">✓</span> your right pick
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-4 rounded-full ring-1 ring-ok" /> right answer you missed
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="grid size-4 place-items-center rounded-full bg-error text-[10px] text-primary-foreground">✕</span> your wrong pick
            </span>
          </div>
        </section>
      )}

      {error && <ErrorNote message={error} />}
      <div className="space-y-2 pb-2">
        <Button size="lg" variant={result.passed ? "outline" : "default"} className="w-full" onClick={onRetake} disabled={pending}>
          {pending ? "Preparing…" : "Try a new set of questions"}
        </Button>
        <p className="text-center text-xs text-ink-2">This result is saved. A retake gets a fresh link and keeps this one.</p>
      </div>
    </div>
  );
}
