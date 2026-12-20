import { z } from "zod";

/**
 * What we ask the model for. Used twice:
 * 1. sent to the provider as the structured-output schema (guidance), and
 * 2. re-checked per candidate by our own validator (truth), so one bad
 *    candidate never sinks the whole batch.
 */
export const candidateSchema = z.object({
  section: z.string().describe("The ## heading the rule sits under, or 'General'"),
  stem: z.string().min(10).describe("The question, in plain English, addressed to the guest"),
  options: z.array(z.string().min(1)).length(4).describe("Exactly 4 answer options"),
  correctIndices: z.array(z.number().int().min(0).max(3)).min(1).max(3),
  multi: z.boolean().describe("true when 2 or 3 options are correct"),
  sourceQuote: z.string().min(1).describe("Verbatim sentence or fragment copied from the document"),
  riskScore: z.number().int().min(1).max(5).describe("1 = minor convenience … 5 = towing, fines, stay terminated"),
  explanation: z.string().min(1).describe("One sentence telling the guest the actual rule"),
});
export type Candidate = z.infer<typeof candidateSchema>;

export const generationSchema = z.object({ questions: z.array(candidateSchema) });

export const REJECTION_REASONS = [
  "schema",
  "options_not_distinct",
  "banned_option",
  "correct_count",
  "quote_too_short",
  "quote_not_in_document",
  "injection_suspect",
  "unsupported_number",
  "duplicate",
  "verifier_rejected",
  "bank_full",
] as const;
export type RejectionReason = (typeof REJECTION_REASONS)[number];

export type QuestionStatus = "approved" | "review" | "rejected";

export type VerifierVerdict = "supported" | "not_supported" | "ambiguous";

export type EvaluatedQuestion = {
  /** Present when the candidate passed the shape check; raw JSON otherwise. */
  candidate: Candidate | null;
  raw: unknown;
  status: QuestionStatus;
  rejectionReason: RejectionReason | null;
  rejectionDetail: string | null;
  verifierVerdict: VerifierVerdict | null;
  verifierConfidence: number | null;
};

export type TokenCounts = { input: number; output: number; reasoning: number; total: number };

export const ZERO_TOKENS: TokenCounts = { input: 0, output: 0, reasoning: 0, total: 0 };

/** From the AI SDK's LanguageModelUsage (fields may be undefined depending on provider). */
export function tokensFrom(usage: {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  outputTokenDetails?: { reasoningTokens?: number };
} | undefined): TokenCounts | undefined {
  if (!usage) return undefined;
  const input = usage.inputTokens ?? 0;
  const output = usage.outputTokens ?? 0;
  return {
    input,
    output,
    reasoning: usage.outputTokenDetails?.reasoningTokens ?? 0,
    total: usage.totalTokens ?? input + output,
  };
}

export function addTokens(a: TokenCounts, b: TokenCounts | undefined): TokenCounts {
  if (!b) return a;
  return { input: a.input + b.input, output: a.output + b.output, reasoning: a.reasoning + b.reasoning, total: a.total + b.total };
}
