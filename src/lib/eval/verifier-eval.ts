/**
 * Verifier eval: run deliberately corrupted questions (and clean controls) through each layer
 * independently and report what each one catches. Pure except for the verifier it is given.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import { candidateSchema, type Candidate } from "@/lib/generation/types";
import { validateCandidates } from "@/lib/generation/validate";
import { jevVerifier, type JevQuestionReport } from "@/lib/generation/jev";
import { statusFromVerdict, unavailableVerifier, type Verifier } from "@/lib/generation/verifier";

export const evalCaseSchema = z.object({
  id: z.string(),
  building: z.enum(["harbor", "pine"]),
  corruption: z.string(),
  /** Who wrote the case. Human-written cases are blind: written without seeing the checks. */
  author: z.enum(["assistant", "human"]).default("assistant"),
  /** What deterministic validation should do; optional for human cases (pinned by a test when present). */
  expectDeterministic: z.enum(["rejected", "passed"]).optional(),
  note: z.string(),
  candidate: candidateSchema,
});
export type EvalCase = z.infer<typeof evalCaseSchema>;

export const RULES_FIXTURE = { harbor: "house-rules-harbor-lofts.md", pine: "house-rules-pine-court.md" } as const;

export function loadEvalCases(root = process.cwd()): EvalCase[] {
  const raw = JSON.parse(readFileSync(resolve(root, "fixtures/eval/corrupted-questions.json"), "utf8"));
  return z.object({ cases: z.array(evalCaseSchema) }).parse(raw).cases;
}

export function loadRules(building: EvalCase["building"], root = process.cwd()): string {
  return readFileSync(resolve(root, "fixtures", RULES_FIXTURE[building]), "utf8");
}

/** Deterministic layer, one case at a time (so duplicate detection between cases never interferes). */
export function deterministicVerdict(c: Candidate, markdown: string): { caught: boolean; reason: string | null } {
  const out = validateCandidates([c], markdown);
  const r = out.rejected[0];
  return r ? { caught: true, reason: r.rejectionReason } : { caught: false, reason: null };
}

export type LlmVerdict = { caught: boolean; status: string; verdict: string; confidence: number; detail?: string };

/**
 * LLM layer on every case of one building in one batch (the same batching the pipeline uses).
 * "Caught" = the question would not be approved (review or rejected).
 */
export async function llmVerdicts(
  verifier: Verifier,
  cases: EvalCase[],
  markdown: string,
  generatorProvider: string,
): Promise<{ verdicts: Map<string, LlmVerdict>; model: string | null; independent: boolean | null; unavailable: boolean }> {
  const out = await verifier.verify(
    cases.map((c) => c.candidate),
    markdown,
    AbortSignal.timeout(60_000),
    { generatorProvider },
  );
  const verdicts = new Map<string, LlmVerdict>();
  cases.forEach((c, i) => {
    const r = out.results[i];
    const status = statusFromVerdict(r);
    verdicts.set(c.id, { caught: status !== "approved", status, verdict: r.verdict, confidence: r.confidence, detail: r.detail });
  });
  return { verdicts, model: out.model ?? null, independent: out.independent ?? null, unavailable: Boolean(out.unavailable) };
}

export type JevVerdict = LlmVerdict & { report: JevQuestionReport };

/** Jev layer, one request per case in parallel. No fallback here: a failure is reported as such. */
export async function jevVerdicts(apiKey: string, cases: EvalCase[], markdown: string) {
  const errors: string[] = [];
  const verifier = jevVerifier({ apiKey, fallback: unavailableVerifier, log: (m) => errors.push(m) });
  const started = performance.now();
  const out = await verifier.verify(cases.map((c) => c.candidate), markdown, AbortSignal.timeout(60_000));
  const wallMs = Math.round(performance.now() - started);
  const verdicts = new Map<string, JevVerdict>();
  if (out.jev) {
    cases.forEach((c, i) => {
      const r = out.results[i];
      const status = statusFromVerdict(r);
      verdicts.set(c.id, {
        caught: status !== "approved",
        status,
        verdict: r.verdict,
        confidence: r.confidence,
        detail: r.detail,
        report: out.jev!.perQuestion[i],
      });
    });
  }
  return { verdicts, wallMs, model: out.jev?.resolvedModel ?? null, costUsd: out.jev?.costUsd ?? 0, error: out.fallbackFrom ?? errors[0] ?? null };
}
