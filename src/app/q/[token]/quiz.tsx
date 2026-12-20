"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { DisplayTitle, MonoLabel } from "@/components/display-title";
import { RuleQuote } from "@/components/rule-quote";
import { Button } from "@/components/ui/button";
import { apiCall } from "@/lib/client-api";
import { cn } from "@/lib/utils";
import type { AttemptView, GuestQuestion } from "@/lib/services/attempts";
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
  const showWalkthrough = useFirstVisit(view.status === "in_progress" && Object.keys(initial.answers).length === 0);

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [screen]);

  if (view.status === "submitted" && view.result) {
    return <Result view={view} buildingName={buildingName} onRetake={retake} pending={pending} error={error} />;
  }
  if (showWalkthrough.open) return <Walkthrough onDone={showWalkthrough.close} total={view.questions.length} />;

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
  const answeredCount = view.questions.filter((q) => answers[q.id]?.length > 0).length;

  if (screen.kind === "review") {
    const unanswered = total - answeredCount;
    return (
      <div className="flex flex-1 flex-col gap-6 pt-6">
        <Header buildingName={buildingName} progress={`${answeredCount} / ${total} answered`} />
        <DisplayTitle as="h2" accent="submit" className="text-3xl sm:text-4xl">
          Ready to{" "}
        </DisplayTitle>
        <ol className="divide-y divide-border rounded-2xl bg-card">
          {view.questions.map((q, i) => {
            const done = answers[q.id]?.length > 0;
            return (
              <li key={q.id}>
                <button
                  type="button"
                  onClick={() => setScreen({ kind: "question", index: i })}
                  className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-secondary/60"
                >
                  <MonoLabel className="pt-0.5">{String(i + 1).padStart(2, "0")}</MonoLabel>
                  <span className="flex-1 text-sm leading-snug">{q.stem}</span>
                  <MonoLabel className={done ? "text-gold" : "text-error"}>{done ? "answered" : "empty"}</MonoLabel>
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
      <Header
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
        <p className="text-sm text-ink-2">{q.multi ? "Select every true statement." : "Choose one answer."}</p>
      </div>
      <div role={q.multi ? "group" : "radiogroup"} aria-label={q.stem} className="space-y-3">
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
          {isLast ? "Review answers" : selected.length ? "Next" : "Skip for now"}
        </Button>
      </div>
    </div>
  );
}

function Header({ buildingName, progress, save }: { buildingName: string; progress: string; save?: SaveState }) {
  return (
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
  const byId = new Map(view.questions.map((q) => [q.id, q]));
  return (
    <div className="flex flex-col gap-8 pt-6">
      <Header buildingName={buildingName} progress="submitted" />
      <div className="space-y-3">
        <p className="font-display text-7xl font-light tracking-tight text-ink">
          {result.percentDisplay.toFixed(1)}
          <span className="text-4xl text-ink-2">%</span>
        </p>
        {result.passed ? (
          <DisplayTitle as="h2" accent="briefed" className="text-3xl sm:text-4xl">
            You&apos;re{" "}
          </DisplayTitle>
        ) : (
          <DisplayTitle as="h2" accent="yet" className="text-3xl sm:text-4xl">
            Not passed{" "}
          </DisplayTitle>
        )}
        <p className="text-ink-2">
          {result.passed
            ? missed.length
              ? "You passed. The front desk will go over the points below with you at check-in."
              : "Every answer was right. See you at check-in."
            : "You need 75.0% to pass. Read the points below, then try a new set of questions."}
        </p>
        <MonoLabel>
          weighted score {result.finalScore.toFixed(2)} / 4 · later questions cover costlier rules and weigh more
        </MonoLabel>
      </div>

      {missed.length > 0 && (
        <section className="space-y-4">
          <h3 className="font-display text-2xl font-light">What to remember</h3>
          <MonoLabel>✓ right pick · → right answer you missed · ✕ wrong pick</MonoLabel>
          {missed.map((r) => {
            const q = byId.get(r.questionId)!;
            return (
              <article key={r.questionId} className="space-y-3 rounded-2xl bg-card p-5">
                <div className="flex items-baseline justify-between gap-3">
                  <MonoLabel className="uppercase">{q.section}</MonoLabel>
                  <MonoLabel>{r.score.toFixed(1)} / 4</MonoLabel>
                </div>
                <p className="font-medium leading-snug">{q.stem}</p>
                <ul className="space-y-1.5 text-sm">
                  {q.options.map((o, i) => {
                    const correct = r.correctIndices.includes(i);
                    const chosen = r.selectedIndices.includes(i);
                    if (!correct && !chosen) return null;
                    return (
                      <li key={i} className={cn("flex gap-2", correct ? "text-ok" : "text-error line-through decoration-1")}>
                        <span className="font-mono text-xs leading-5">{correct ? (chosen ? "✓" : "→") : "✕"}</span>
                        <span>{o}</span>
                      </li>
                    );
                  })}
                </ul>
                <p className="text-sm text-ink-2">{r.explanation}</p>
                <RuleQuote quote={r.sourceQuote} />
              </article>
            );
          })}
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
