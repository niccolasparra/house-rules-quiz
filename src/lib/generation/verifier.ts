import { Output, generateText, type LanguageModel } from "ai";
import { z } from "zod";
import { VERIFY_SYSTEM, verifyPrompt } from "./prompt";
import type { Candidate, QuestionStatus, VerifierVerdict } from "./types";

export type VerifierResult = { verdict: VerifierVerdict; confidence: number };

export interface Verifier {
  readonly name: "none" | "llm";
  /** One result per question, same order. Must not throw: failures become "ambiguous". */
  verify(questions: readonly Candidate[], markdown: string, signal: AbortSignal): Promise<VerifierResult[]>;
}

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
    return questions.map(() => ({ verdict: "supported", confidence: 1 }));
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

/**
 * Second opinion from a model: does the quote support the marked answer, and is any
 * distractor also true? One batched call for the whole bank (free tiers are rate limited).
 * If the call fails, every question becomes "ambiguous" (→ review), never approved.
 */
export function llmVerifier(model: LanguageModel, log: (msg: string) => void = console.warn): Verifier {
  return {
    name: "llm",
    async verify(questions, markdown, signal) {
      const payload = questions.map((q, index) => ({
        index,
        stem: q.stem,
        options: q.options,
        markedCorrect: q.correctIndices,
        sourceQuote: q.sourceQuote,
      }));
      try {
        const { output } = await generateText({
          model,
          system: VERIFY_SYSTEM,
          prompt: verifyPrompt(markdown, JSON.stringify(payload, null, 1)),
          output: Output.object({ schema: verifySchema }),
          abortSignal: signal,
          maxRetries: 0,
          temperature: 0,
        });
        const byIndex = new Map(output.results.map((r) => [r.index, r]));
        return questions.map((_, i) => {
          const r = byIndex.get(i);
          if (!r) return { verdict: "ambiguous", confidence: 0 };
          return { verdict: r.verdict, confidence: Math.min(1, Math.max(0, r.confidence)) };
        });
      } catch (err) {
        log(`[verifier] llm verifier failed, sending all ${questions.length} questions to review: ${String(err)}`);
        return questions.map(() => ({ verdict: "ambiguous", confidence: 0 }));
      }
    },
  };
}
