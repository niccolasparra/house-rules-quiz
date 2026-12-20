/**
 * Jev verifier (TypeSafe's decision model) through OpenRouter's Decisions API.
 * Same per-option design as the llm verifier, but each option is a typed boolean ("noul") question
 * answered with a probability instead of a generated text. Two requests per bank question, all in parallel:
 *   rules request: state = the rules document, opt0..opt3 "Is this answer true according to the rules?"
 *   quote request: state = the source quote only, quote0..quote3 "Is this answer true according to this text?"
 * (A first version put both in one state object and asked Jev to read "only the quote": on real questions it
 * rejected options copied word for word from their quote. Giving the quote its own state fixed that.) The answer key is never sent; the probabilities
 * are turned into judgments here and compared with the key by `verdictFromJudgment`.
 * Any failure (HTTP error, timeout, malformed answer) → the whole batch goes to the fallback
 * verifier (the llm verifier), and the output records why.
 */
import { z } from "zod";
import type { Candidate } from "./types";
import { ZERO_TOKENS, type TokenCounts } from "./types";
import {
  verdictFromJudgment,
  type OptionJudgment,
  type QuestionJudgment,
  type Verifier,
  type VerifierResult,
  type VerifyOutput,
} from "./verifier";

export const JEV_MODEL = "typesafe/jev-1.13"; // pinned; OpenRouter resolves it to a dated build (reported back)
export const JEV_ENDPOINT = "https://openrouter.ai/api/v1/decisions";
export const JEV_TIMEOUT_MS = 15_000;
export const JEV_CONCURRENCY = 8;
/** noul ≥ TRUE_AT → true, ≤ FALSE_AT → false, in between → unclear (→ review). */
export const TRUE_AT = 0.7;
export const FALSE_AT = 0.3;

const answerSchema = z.object({
  model: z.string(),
  answers: z.record(z.string(), z.object({ type: z.literal("noul"), noul: z.number().min(0).max(1) })),
  usage: z.object({ input_tokens: z.number(), output_tokens: z.number(), cost: z.number().optional() }).optional(),
});

export type JevQuestionReport = {
  /** P(true) per option, against the whole rules document. */
  optionTrue: number[];
  /** P(the quote alone establishes it) per option. */
  quoteEstablishes: number[];
  latencyMs: number;
  costUsd: number;
};

export type JevOutput = VerifyOutput & { jev?: { resolvedModel: string; costUsd: number; perQuestion: JevQuestionReport[] } };

export function judgmentFromProbabilities(optionTrue: number[], quote: number[]): QuestionJudgment {
  const options = optionTrue.map((p): OptionJudgment => (p >= TRUE_AT ? "true" : p <= FALSE_AT ? "false" : "unclear"));
  return { options, quoteEstablishes: quote.flatMap((p, i) => (p >= 0.5 ? [i] : [])) };
}

type Noul = { type: "noul"; instructions: string };

function optionQuestions(q: Candidate, prefix: string, source: string): Record<string, Noul> {
  return Object.fromEntries(
    q.options.map((option, i) => [
      `${prefix}${i}`,
      {
        type: "noul",
        instructions: `Question for a hotel guest: "${q.stem}". Proposed answer: "${option}". Is this answer true according to ${source}?`,
      },
    ]),
  );
}

async function decide(
  body: { state: unknown; questions: Record<string, Noul> },
  apiKey: string,
  fetchImpl: typeof fetch,
  signal: AbortSignal,
) {
  const res = await fetchImpl(JEV_ENDPOINT, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: JEV_MODEL, ...body }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(JEV_TIMEOUT_MS)]),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 160)}`);
  return answerSchema.parse(await res.json());
}

async function askJev(
  q: Candidate,
  markdown: string,
  apiKey: string,
  fetchImpl: typeof fetch,
  signal: AbortSignal,
): Promise<{ report: JevQuestionReport; resolvedModel: string }> {
  const started = performance.now();
  const [rules, quote] = await Promise.all([
    decide({ state: markdown, questions: optionQuestions(q, "opt", "the rules") }, apiKey, fetchImpl, signal),
    decide({ state: q.sourceQuote, questions: optionQuestions(q, "quote", "this text") }, apiKey, fetchImpl, signal),
  ]);
  const p = (answers: typeof rules.answers, id: string) => {
    const a = answers[id];
    if (!a) throw new Error(`answer ${id} missing`);
    return a.noul;
  };
  return {
    resolvedModel: rules.model,
    report: {
      optionTrue: q.options.map((_, i) => p(rules.answers, `opt${i}`)),
      quoteEstablishes: q.options.map((_, i) => p(quote.answers, `quote${i}`)),
      latencyMs: Math.round(performance.now() - started),
      costUsd: (rules.usage?.cost ?? 0) + (quote.usage?.cost ?? 0),
    },
  };
}

/** Run `fn` over `items` with at most `limit` in flight; rejects on the first failure. */
async function mapLimited<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

export function jevVerifier(opts: {
  apiKey: string;
  fallback: Verifier;
  fetchImpl?: typeof fetch;
  log?: (msg: string) => void;
}): { readonly name: "jev"; verify(...args: Parameters<Verifier["verify"]>): Promise<JevOutput> } {
  const log = opts.log ?? console.warn;
  const fetchImpl = opts.fetchImpl ?? fetch;
  return {
    name: "jev",
    async verify(questions, markdown, signal, context): Promise<JevOutput> {
      const failFast = new AbortController();
      try {
        const answers = await mapLimited(questions, JEV_CONCURRENCY, (q) =>
          askJev(q, markdown, opts.apiKey, fetchImpl, AbortSignal.any([signal, failFast.signal])),
        );
        const results: VerifierResult[] = answers.map(({ report }, i) =>
          verdictFromJudgment(questions[i], judgmentFromProbabilities(report.optionTrue, report.quoteEstablishes)),
        );
        const perQuestion = answers.map((a) => a.report);
        const costUsd = perQuestion.reduce((sum, r) => sum + r.costUsd, 0);
        const resolvedModel = answers[0]?.resolvedModel ?? JEV_MODEL;
        return {
          results,
          usage: ZERO_TOKENS satisfies TokenCounts,
          model: `openrouter/${resolvedModel}`,
          independent: true, // a different model family from any generator
          costUsd,
          jev: { resolvedModel, costUsd, perQuestion },
        };
      } catch (err) {
        failFast.abort();
        const reason = err instanceof Error ? err.message.slice(0, 160) : String(err);
        log(`[verifier] Jev failed (${reason}); falling back to the ${opts.fallback.name} verifier`);
        const out = await opts.fallback.verify(questions, markdown, signal, context);
        return { ...out, fallbackFrom: `jev: ${reason}` };
      }
    },
  };
}
