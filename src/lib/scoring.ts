/**
 * Deterministic quiz scoring. Pure functions only: no I/O, no clock, no randomness.
 *
 * - Per question: 0..4 points. Single-answer is all-or-nothing; multi-answer is
 *   4 * max(0, (correctSelected - wrongSelected) / totalCorrect).
 * - Final: weighted average with weights 1.1^i (later = riskier = heavier), on a 0..4 scale.
 * - Percent is stored unrounded. Display AND the pass decision both go through
 *   roundPercent(), so a guest can never see "75.0%" next to "not passed".
 */

export const MAX_POINTS = 4;
export const OPTION_COUNT = 4;
export const WEIGHT_GROWTH = 1.1;
export const PASS_PERCENT = 75;

export type ScorableQuestion = {
  correctIndices: readonly number[];
  multi: boolean;
};

function assertOptionIndex(i: number): void {
  if (!Number.isInteger(i) || i < 0 || i >= OPTION_COUNT) {
    throw new RangeError(`Option index ${i} is outside 0..${OPTION_COUNT - 1}`);
  }
}

function assertQuestionKey(q: ScorableQuestion): void {
  const correct = new Set(q.correctIndices);
  correct.forEach(assertOptionIndex);
  if (correct.size !== q.correctIndices.length) {
    throw new Error("Question key has duplicate correct indices");
  }
  if (!q.multi && correct.size !== 1) {
    throw new Error("Single-answer question must have exactly 1 correct index");
  }
  if (q.multi && (correct.size < 2 || correct.size > 3)) {
    throw new Error("Multi-answer question must have 2 or 3 correct indices");
  }
}

/** Points for one question, 0..4. `undefined` or `[]` = unanswered = 0. */
export function scoreQuestion(
  question: ScorableQuestion,
  selected: readonly number[] | undefined,
): number {
  assertQuestionKey(question);
  if (!selected || selected.length === 0) return 0;

  selected.forEach(assertOptionIndex);
  const picked = new Set(selected);
  const correct = new Set(question.correctIndices);

  if (!question.multi) {
    // Single-answer accepts exactly one option; anything else earns nothing.
    if (picked.size !== 1) return 0;
    const [only] = picked;
    return correct.has(only) ? MAX_POINTS : 0;
  }

  let correctSelected = 0;
  let wrongSelected = 0;
  for (const i of picked) {
    if (correct.has(i)) correctSelected++;
    else wrongSelected++;
  }
  return MAX_POINTS * Math.max(0, (correctSelected - wrongSelected) / correct.size);
}

/** weights[i] = 1.1^i, i = 0..n-1. */
export function weightsFor(n: number): number[] {
  if (!Number.isInteger(n) || n < 1) {
    throw new RangeError(`Weights need n >= 1, got ${n}`);
  }
  return Array.from({ length: n }, (_, i) => WEIGHT_GROWTH ** i);
}

/** Σ(w_i·s_i) / Σ(w_i), 0..4. Scores must already be in attempt order. */
export function finalScore(scores: readonly number[], weights = weightsFor(scores.length)): number {
  if (scores.length === 0) throw new RangeError("Cannot score an attempt with no questions");
  if (weights.length !== scores.length) {
    throw new RangeError(`Got ${scores.length} scores but ${weights.length} weights`);
  }
  let weighted = 0;
  let total = 0;
  scores.forEach((s, i) => {
    if (!Number.isFinite(s) || s < 0 || s > MAX_POINTS) {
      throw new RangeError(`Score ${s} at position ${i} is outside 0..${MAX_POINTS}`);
    }
    weighted += weights[i] * s;
    total += weights[i];
  });
  return weighted / total;
}

/** Unrounded percent. */
export function toPercent(final: number): number {
  return (final / MAX_POINTS) * 100;
}

/**
 * Round half-up to 1 decimal. The single rounding rule for both display and pass/fail.
 * (Not toFixed alone: toFixed rounds the binary value, which can disagree with Math.round.)
 */
export function roundPercent(percent: number): number {
  return Math.round(percent * 10) / 10;
}

/** Passed is decided on the displayed value: roundPercent(percent) >= 75.0. */
export function isPassed(percent: number): boolean {
  return roundPercent(percent) >= PASS_PERCENT;
}

/** Display string, e.g. "74.9". Uses the same rounding as isPassed. */
export function formatPercent(percent: number): string {
  return roundPercent(percent).toFixed(1);
}

export type GradedQuestion = { questionId: string; score: number; missed: boolean };

export type GradeResult = {
  perQuestion: GradedQuestion[];
  weights: number[];
  finalScore: number;
  percent: number;
  passed: boolean;
};

/**
 * Grade a whole attempt. `questions` must be in the attempt's snapshotted order;
 * `weights` defaults to 1.1^i but callers should pass the snapshotted weights.
 * A question is "missed" when it scored below the maximum (including partial credit).
 */
export function gradeAttempt(
  questions: readonly (ScorableQuestion & { id: string })[],
  answers: Readonly<Record<string, readonly number[] | undefined>>,
  weights: readonly number[] = weightsFor(questions.length),
): GradeResult {
  const perQuestion = questions.map((q) => {
    const score = scoreQuestion(q, answers[q.id]);
    return { questionId: q.id, score, missed: score < MAX_POINTS };
  });
  const final = finalScore(
    perQuestion.map((r) => r.score),
    [...weights],
  );
  const percent = toPercent(final);
  return { perQuestion, weights: [...weights], finalScore: final, percent, passed: isPassed(percent) };
}
