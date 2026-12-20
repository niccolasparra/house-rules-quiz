import { Output, generateText, type LanguageModel } from "ai";
import { z } from "zod";
import { VERIFY_SYSTEM, verifyPrompt } from "./prompt";
import {
  ZERO_TOKENS,
  addTokens,
  tokensFrom,
  type Candidate,
  type QuestionStatus,
  type TokenCounts,
  type VerifierVerdict,
} from "./types";

export type VerifierResult = {
  verdict: VerifierVerdict;
  confidence: number;
  /** Why, when the verdict is not "supported" (per-option disagreements, quote problems). */
  detail?: string;
};

export interface Verifier {
  readonly name: "none" | "llm" | "jev";
  /** One result per question, same order. Must not throw: failures become "ambiguous". */
  verify(
    questions: readonly Candidate[],
    markdown: string,
    signal: AbortSignal,
    context?: { generatorProvider?: string },
  ): Promise<VerifyOutput>;
}

export type VerifyOutput = {
  results: VerifierResult[];
  usage?: TokenCounts;
  /** Which model answered (llm verifier). */
  model?: string;
  /** True when no verifier model could answer: results are all "ambiguous" placeholders. */
  unavailable?: boolean;
  /** False when the verdicts came from the same provider that generated the questions. */
  independent?: boolean;
  /** Set when the configured verifier failed and another one answered (e.g. "jev: HTTP 502"). */
  fallbackFrom?: string;
  /** Exact cost reported by the provider, when it reports one (Jev via OpenRouter). */
  costUsd?: number;
};

export const APPROVE_CONFIDENCE = 0.9;
export const REVIEW_CONFIDENCE = 0.6;

/**
 * supported & confidence ≥ 0.9 → approved
 * ambiguous, or supported & 0.6 ≤ confidence < 0.9 → review (never shown to guests)
 * anything else → rejected
 */
export function statusFromVerdict({ verdict, confidence }: VerifierResult): QuestionStatus {
  if (verdict === "supported" && confidence >= APPROVE_CONFIDENCE) return "approved";
  if (verdict === "ambiguous") return "review";
  if (verdict === "supported" && confidence >= REVIEW_CONFIDENCE) return "review";
  return "rejected";
}

/** Default: the deterministic validator is the only gate. */
export const noneVerifier: Verifier = {
  name: "none",
  async verify(questions) {
    return { results: questions.map(() => ({ verdict: "supported", confidence: 1 })) };
  },
};

export type OptionJudgment = "true" | "false" | "unclear";
export type QuestionJudgment = { options: OptionJudgment[]; quoteEstablishes: number[] };

/** The model never sees the answer key, so the judgments are compared with it here. */
const judgmentSchema = z.object({
  results: z.array(
    z.object({
      index: z.number().int(),
      options: z.array(z.enum(["true", "false", "unclear"])),
      quoteEstablishes: z.array(z.number().int()),
    }),
  ),
});

/** Fallback of last resort: nobody could verify, so everything goes to review (never approved). */
export const unavailableVerifier: Verifier = {
  name: "llm",
  async verify(questions) {
    return {
      results: questions.map((): VerifierResult => ({ verdict: "ambiguous", confidence: 0, detail: "No verifier available" })),
      unavailable: true,
    };
  },
};

const LETTER = ["A", "B", "C", "D"];

/**
 * Per-option verification. A question is supported only when, option by option, the model's
 * true/false judgment matches the answer key AND the source quote on its own establishes every
 * marked option. Any definite disagreement → not_supported; only "unclear" judgments → ambiguous.
 */
export function verdictFromJudgment(c: Pick<Candidate, "options" | "correctIndices">, j: QuestionJudgment): VerifierResult {
  const problems: string[] = [];
  let unclear = 0;
  c.options.forEach((_, i) => {
    const marked = c.correctIndices.includes(i);
    const judged = j.options[i] ?? "unclear";
    if (judged === "unclear") unclear++;
    else if (marked && judged === "false") problems.push(`${LETTER[i]} is marked correct but the rules say it is false`);
    else if (!marked && judged === "true") problems.push(`${LETTER[i]} is marked wrong but the rules say it is true`);
    if (marked && judged !== "false" && !j.quoteEstablishes.includes(i)) {
      problems.push(`the quote does not establish ${LETTER[i]}`);
    }
  });
  if (problems.length > 0) return { verdict: "not_supported", confidence: 1, detail: problems.join("; ") };
  if (unclear > 0) return { verdict: "ambiguous", confidence: 0.5, detail: `${unclear} option(s) unclear in the rules` };
  return { verdict: "supported", confidence: 1 };
}

export type VerifierModel = {
  label: string;
  provider: string;
  model: LanguageModel;
  providerOptions?: Record<string, Record<string, string | number | boolean>>;
};

/**
 * Second opinion from a model, per option: each option is judged true/false against the rules without
 * showing the answer key, and the quote is checked on its own; `verdictFromJudgment` compares both with
 * the key. One batched call for the whole bank (free tiers are rate limited).
 * Independence first: models from a provider OTHER than the one that generated the questions are
 * tried first; the same provider is only a fallback, and the output says so (`independent: false`).
 * If every model fails, all questions become "ambiguous" (→ review), never approved.
 */
export function llmVerifier(models: readonly VerifierModel[], log: (msg: string) => void = console.warn): Verifier {
  return {
    name: "llm",
    async verify(questions, markdown, signal, context) {
      const generator = context?.generatorProvider;
      const ordered = [
        ...models.filter((m) => m.provider !== generator),
        ...models.filter((m) => m.provider === generator),
      ];
      const payload = questions.map((q, index) => ({
        index,
        stem: q.stem,
        options: q.options,
        sourceQuote: q.sourceQuote,
      }));
      let usage: TokenCounts | undefined;
      for (const { label, provider, model, providerOptions } of ordered) {
        const independent = generator === undefined ? undefined : provider !== generator;
        if (independent === false) {
          log(`[verifier] no independent verifier answered; falling back to the generator's provider (${label})`);
        }
        try {
          const result = await generateText({
            model,
            system: VERIFY_SYSTEM,
            prompt: verifyPrompt(markdown, JSON.stringify(payload, null, 1)),
            output: Output.object({ schema: judgmentSchema }),
            abortSignal: signal,
            maxRetries: 0,
            telemetry: { functionId: `briefed.verify.${provider}` },
            // ~40 tokens per question + some reasoning. Kept low because Groq's free tier counts
            // input (~4.5K here) + max output against 8K tokens/minute.
            maxOutputTokens: 2_500,
            temperature: 0,
            providerOptions,
          });
          usage = addTokens(usage ?? ZERO_TOKENS, tokensFrom(result.usage));
          const byIndex = new Map(result.output.results.map((r) => [r.index, r]));
          const results = questions.map((q, i): VerifierResult => {
            const r = byIndex.get(i);
            if (!r) return { verdict: "ambiguous", confidence: 0, detail: "No judgment returned for this question" };
            return verdictFromJudgment(q, r);
          });
          return { results, usage, model: label, independent };
        } catch (err) {
          if (signal.aborted) break;
          log(`[verifier] ${label} failed (${err instanceof Error ? err.message.slice(0, 160) : String(err)}); trying next model`);
        }
      }
      log(`[verifier] no verifier model answered; sending all ${questions.length} questions to review`);
      return {
        results: questions.map((): VerifierResult => ({ verdict: "ambiguous", confidence: 0 })),
        usage,
        unavailable: true,
      };
    },
  };
}
