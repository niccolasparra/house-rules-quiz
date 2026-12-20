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

export type VerifierResult = { verdict: VerifierVerdict; confidence: number };

export interface Verifier {
  readonly name: "none" | "llm";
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

const verifySchema = z.object({
  results: z.array(
    z.object({
      index: z.number().int(),
      verdict: z.enum(["supported", "not_supported", "ambiguous"]),
      confidence: z.number(),
    }),
  ),
});

export type VerifierModel = {
  label: string;
  provider: string;
  model: LanguageModel;
  providerOptions?: Record<string, Record<string, string | number | boolean>>;
};

/**
 * Second opinion from a model: does the quote support the marked answer, and is any
 * distractor also true? One batched call for the whole bank (free tiers are rate limited).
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
        markedCorrect: q.correctIndices,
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
            output: Output.object({ schema: verifySchema }),
            abortSignal: signal,
            maxRetries: 0,
            // ~30 tokens per verdict + some reasoning. Kept low because Groq's free tier counts
            // input (~4K here) + max output against 8K tokens/minute.
            maxOutputTokens: 2_000,
            temperature: 0,
            providerOptions,
          });
          usage = addTokens(usage ?? ZERO_TOKENS, tokensFrom(result.usage));
          const byIndex = new Map(result.output.results.map((r) => [r.index, r]));
          const results = questions.map((_, i): VerifierResult => {
            const r = byIndex.get(i);
            if (!r) return { verdict: "ambiguous", confidence: 0 };
            return { verdict: r.verdict, confidence: Math.min(1, Math.max(0, r.confidence)) };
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
