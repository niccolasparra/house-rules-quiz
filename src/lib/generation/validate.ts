import {
  jaccard,
  normalizeForMatch,
  normalizeQuote,
  sectionOfQuote,
  splitBlocks,
  splitSections,
  stemTokens,
  unsupportedFacts,
} from "./normalize";
import { candidateSchema, type Candidate, type EvaluatedQuestion, type RejectionReason } from "./types";

/**
 * Deterministic validation of LLM candidates. Pure: same input, same output.
 * The model's output is treated as untrusted data; every candidate either
 * passes every rule or is rejected with a reason.
 */

export const MIN_QUOTE_CHARS = 20;
export const DUPLICATE_JACCARD = 0.8;
const BANNED_OPTION = /\b(all|none|both|neither) of (the )?(above|these|them)\b|\bboth [a-d] and [a-d]\b/;

/**
 * Text addressed to a model rather than to a guest. A house rule never says this,
 * so a question grounded in it is rejected even though the text is in the document.
 */
const INSTRUCTION_LIKE =
  /\b(ignore|disregard|forget)\b.{0,40}\b(instructions?|rules above|prompt)\b|\b(system prompt|language model|as an ai|you are an? (ai|assistant|model))\b|\b(assistant|ai|llm|model)\s*:|mark (every|all) (option|answer)s? (as )?correct/;

export type CheckResult = { ok: true } | { ok: false; reason: RejectionReason; detail: string };
const ok: CheckResult = { ok: true };
const fail = (reason: RejectionReason, detail: string): CheckResult => ({ ok: false, reason, detail });

export function checkOptions(c: Candidate): CheckResult {
  const normalized = c.options.map(normalizeQuote);
  if (new Set(normalized).size !== normalized.length) {
    return fail("options_not_distinct", "Two options are the same after normalization");
  }
  const banned = normalized.find((o) => BANNED_OPTION.test(o));
  if (banned) return fail("banned_option", `Option "${banned}" is not allowed`);
  return ok;
}

export function checkCorrectCount(c: Candidate): CheckResult {
  const unique = new Set(c.correctIndices);
  if (unique.size !== c.correctIndices.length) {
    return fail("correct_count", "correctIndices has duplicates");
  }
  if (!c.multi && unique.size !== 1) {
    return fail("correct_count", `Single-answer question has ${unique.size} correct options`);
  }
  if (c.multi && (unique.size < 2 || unique.size > 3)) {
    return fail("correct_count", `Multi-answer question has ${unique.size} correct options (needs 2 or 3)`);
  }
  return ok;
}

/** [start, end) ranges of the normalized document that share a block with an instruction to a model. */
export function taintedRanges(markdown: string, normalizedDocument: string): [number, number][] {
  return splitBlocks(markdown)
    .filter((block) => INSTRUCTION_LIKE.test(block))
    .map((block) => {
      const start = normalizedDocument.indexOf(block);
      return start >= 0 ? ([start, start + block.length] as [number, number]) : null;
    })
    .filter((r): r is [number, number] => r !== null);
}

export function checkQuote(
  c: Candidate,
  normalizedDocument: string,
  tainted: readonly [number, number][] = [],
): CheckResult {
  const quote = normalizeQuote(c.sourceQuote);
  if (quote.length < MIN_QUOTE_CHARS) {
    return fail("quote_too_short", `Quote has ${quote.length} chars after normalization (min ${MIN_QUOTE_CHARS})`);
  }
  if (INSTRUCTION_LIKE.test(quote)) {
    return fail("injection_suspect", "Quote reads like an instruction to a model, not a house rule");
  }
  const at = normalizedDocument.indexOf(quote);
  if (at < 0) {
    return fail("quote_not_in_document", `Quote not found in the document: "${c.sourceQuote.slice(0, 80)}"`);
  }
  const end = at + quote.length;
  if (tainted.some(([s, e]) => at < e && end > s)) {
    return fail("injection_suspect", "Quote comes from a paragraph that also contains instructions to a model");
  }
  return ok;
}

/** Every number, price, time and measure in a correct option must appear in the quote. */
export function checkNumbers(c: Candidate): CheckResult {
  for (const i of c.correctIndices) {
    const missing = unsupportedFacts(c.options[i], c.sourceQuote);
    if (missing.length > 0) {
      return fail("unsupported_number", `Correct option ${i} states ${missing.join(", ")} not found in the quote`);
    }
  }
  return ok;
}

export type ValidationOutput = {
  /** Candidates that passed every deterministic rule (section derived from the quote). */
  passed: Candidate[];
  /** Everything else, with a reason. */
  rejected: EvaluatedQuestion[];
};

function rejected(raw: unknown, candidate: Candidate | null, reason: RejectionReason, detail: string): EvaluatedQuestion {
  return {
    candidate,
    raw,
    status: "rejected",
    rejectionReason: reason,
    rejectionDetail: detail,
    verifierVerdict: null,
    verifierConfidence: null,
  };
}

/**
 * Validate a batch of raw candidates against the document.
 * `existingStems` lets a retry drop questions that duplicate ones already accepted.
 */
export function validateCandidates(
  rawCandidates: readonly unknown[],
  markdown: string,
  existingStems: readonly string[] = [],
): ValidationOutput {
  const normalizedDocument = normalizeForMatch(markdown);
  const sections = splitSections(markdown);
  const tainted = taintedRanges(markdown, normalizedDocument);
  const acceptedTokens: Set<string>[] = existingStems.map(stemTokens);
  const passed: Candidate[] = [];
  const out: EvaluatedQuestion[] = [];

  for (const raw of rawCandidates) {
    const parsed = candidateSchema.safeParse(raw);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      out.push(rejected(raw, null, "schema", `${issue.path.join(".") || "(root)"}: ${issue.message}`));
      continue;
    }
    const c = parsed.data;

    const failure = [checkOptions(c), checkCorrectCount(c), checkQuote(c, normalizedDocument, tainted), checkNumbers(c)].find(
      (r): r is Extract<CheckResult, { ok: false }> => !r.ok,
    );
    if (failure) {
      out.push(rejected(raw, c, failure.reason, failure.detail));
      continue;
    }

    const tokens = stemTokens(c.stem);
    const dup = acceptedTokens.some((t) => jaccard(t, tokens) >= DUPLICATE_JACCARD);
    if (dup) {
      out.push(rejected(raw, c, "duplicate", `Stem is a near-duplicate (Jaccard ≥ ${DUPLICATE_JACCARD})`));
      continue;
    }

    const section = sectionOfQuote(sections, normalizeQuote(c.sourceQuote)) ?? c.section;
    const clean = { ...c, section, correctIndices: [...c.correctIndices].sort((a, b) => a - b) };
    acceptedTokens.push(tokens);
    passed.push(clean);
  }

  return { passed, rejected: out };
}

/** Rejection counts by reason, for run stats and the retry prompt. */
export function countByReason(questions: readonly EvaluatedQuestion[]): Partial<Record<RejectionReason, number>> {
  const counts: Partial<Record<RejectionReason, number>> = {};
  for (const q of questions) {
    if (q.rejectionReason) counts[q.rejectionReason] = (counts[q.rejectionReason] ?? 0) + 1;
  }
  return counts;
}
