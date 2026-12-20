"use client";

import { useState } from "react";
import { MonoLabel } from "@/components/display-title";
import { RuleQuote } from "@/components/rule-quote";
import type { DocBlock } from "@/lib/quiz/rules-document";
import { inlineSegments } from "@/lib/quiz/rules-document";
import { cn } from "@/lib/utils";

export type BankQuestion = {
  id: string;
  status: "approved" | "review" | "rejected";
  section: string;
  stem: string;
  options: string[];
  correctIndices: number[];
  multi: boolean;
  riskScore: number;
  sourceQuote: string;
  explanation: string;
  rejectionReason: string | null;
  rejectionDetail: string | null;
  verifierVerdict: string | null;
  verifierConfidence: number | null;
  blockIds: number[];
};

type Tab = "approved" | "review" | "rejected";

export function BankExplorer({
  blocks,
  approved,
  review,
  rejected,
}: {
  blocks: DocBlock[];
  approved: BankQuestion[];
  review: BankQuestion[];
  rejected: BankQuestion[];
}) {
  const [tab, setTab] = useState<Tab>("approved");
  // review = verifier "ambiguous", an option judged "unclear" (LLM) or in Jev's 0.3–0.7 band, or confidence
  // under the approval bar. Never served to guests; listed here so the desk can see what needs a human.
  const lists = { approved, review, rejected };
  const list = lists[tab];
  const [selectedId, setSelectedId] = useState<string | null>(approved[0]?.id ?? null);
  const selected = [...approved, ...review, ...rejected].find((q) => q.id === selectedId) ?? null;
  const covered = new Set(approved.flatMap((q) => q.blockIds));
  const active = new Set(selected?.blockIds ?? []);

  function select(q: BankQuestion) {
    setSelectedId(q.id);
    const first = q.blockIds[0];
    if (first !== undefined) {
      document.getElementById(`block-${first}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }

  return (
    <div className="grid gap-8 lg:grid-cols-[1fr_1fr]">
      <section className="space-y-4">
        <div className="flex flex-wrap gap-2" role="tablist">
          {(Object.keys(lists) as Tab[]).map((t) => (
            <button
              key={t}
              role="tab"
              aria-selected={tab === t}
              onClick={() => setTab(t)}
              className={cn(
                "rounded-full border px-4 py-1.5 text-sm capitalize",
                tab === t ? "border-ink bg-ink text-primary-foreground" : "border-input text-ink-2 hover:text-ink",
              )}
            >
              {t === "review" ? "review queue" : t} <span className="font-mono text-xs opacity-70">{lists[t].length}</span>
            </button>
          ))}
        </div>
        {list.length === 0 && <p className="text-sm text-ink-2">None.</p>}
        <ul className="space-y-3">
          {list.map((q) => (
            <li key={q.id}>
              <button
                type="button"
                onClick={() => select(q)}
                className={cn(
                  "w-full space-y-3 rounded-2xl border bg-card p-5 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/40",
                  q.id === selectedId ? "border-gold" : "border-transparent hover:border-input",
                )}
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <MonoLabel className="uppercase">{q.section}</MonoLabel>
                  <MonoLabel>
                    risk {q.riskScore} · {q.multi ? "multi" : "single"}
                    {q.verifierVerdict && ` · ${q.verifierVerdict} ${q.verifierConfidence?.toFixed(2) ?? ""}`}
                  </MonoLabel>
                </div>
                <p className="font-medium leading-snug">{q.stem}</p>
                {q.id === selectedId && (
                  <>
                    <ul className="space-y-1 text-sm">
                      {q.options.map((o, i) => (
                        <li key={i} className={cn("flex gap-2", q.correctIndices.includes(i) ? "text-ok" : "text-ink-2")}>
                          <span className="font-mono text-xs leading-5">{q.correctIndices.includes(i) ? "✓" : "·"}</span>
                          {o}
                        </li>
                      ))}
                    </ul>
                    <p className="text-sm text-ink-2">{q.explanation}</p>
                  </>
                )}
                <RuleQuote quote={q.sourceQuote} />
                {(q.rejectionReason || q.rejectionDetail) && (
                  <p className={cn("font-mono text-xs", q.status === "review" ? "text-gold" : "text-error")}>
                    {q.rejectionReason}
                    {q.rejectionReason && q.rejectionDetail && ": "}
                    {q.rejectionDetail}
                  </p>
                )}
                {q.blockIds.length === 0 && <p className="font-mono text-xs text-error">quote not found in the rules</p>}
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section aria-label="House rules document" className="lg:sticky lg:top-6 lg:max-h-[calc(100vh-3rem)] lg:overflow-y-auto">
        <div className="space-y-3 rounded-2xl bg-card p-6">
          <MonoLabel>source document · gold = quoted by an approved question</MonoLabel>
          {blocks.map((b) => (
            <Block key={b.id} block={b} covered={covered.has(b.id)} active={active.has(b.id)} />
          ))}
        </div>
      </section>
    </div>
  );
}

function Block({ block, covered, active }: { block: DocBlock; covered: boolean; active: boolean }) {
  const content = inlineSegments(block.text).map((s, i) => (s.bold ? <strong key={i}>{s.text}</strong> : <span key={i}>{s.text}</span>));
  const mark = cn(
    "-mx-2 rounded-md px-2 py-0.5 transition-colors",
    active ? "bg-gold-soft ring-1 ring-gold" : covered && "bg-gold-soft/40",
  );
  const id = `block-${block.id}`;
  if (block.kind === "h1") return <h2 id={id} className="font-display text-2xl font-light">{content}</h2>;
  if (block.kind === "h2" || block.kind === "h3")
    return <h3 id={id} className="pt-3 font-display text-lg font-normal">{content}</h3>;
  if (block.kind === "li")
    return (
      <p id={id} className={cn("flex gap-2 text-sm leading-relaxed", mark)}>
        <span className="text-ink-2">•</span>
        <span>{content}</span>
      </p>
    );
  return <p id={id} className={cn("text-sm leading-relaxed", mark)}>{content}</p>;
}
