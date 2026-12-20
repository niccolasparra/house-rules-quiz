import { weightsFor } from "@/lib/scoring";

export const QUIZ_SIZE = 8;
/** Exactly 2 or 3 of the 8 questions are multi-answer. */
export const MULTI_CHOICES = [2, 3] as const;

export type BankQuestion = { id: string; multi: boolean; riskScore: number };

export class BankUnusableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BankUnusableError";
  }
}

/** Deterministic in tests: pass a seeded generator. Returns a float in [0, 1). */
export type Rng = () => number;

function shuffle<T>(items: readonly T[], rng: Rng): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Small seeded PRNG (mulberry32) for reproducible tests. */
export function seededRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Pick the 8 questions of a new attempt from an approved bank:
 * - exactly 2 or 3 multi-answer (chosen at random among the counts the bank can satisfy),
 * - the rest single-answer, sampled at random,
 * - ordered by riskScore ascending, so the costliest rules carry the highest weights
 *   (ties in random order).
 * Throws BankUnusableError when the bank cannot satisfy these constraints.
 */
export function buildAttempt(
  bank: readonly BankQuestion[],
  rng: Rng = Math.random,
): { questionIds: string[]; weights: number[]; multiCount: number } {
  const multi = bank.filter((q) => q.multi);
  const single = bank.filter((q) => !q.multi);
  const feasible = MULTI_CHOICES.filter((k) => multi.length >= k && single.length >= QUIZ_SIZE - k);
  if (feasible.length === 0) {
    throw new BankUnusableError(
      `Bank has ${multi.length} multi-answer and ${single.length} single-answer questions; ` +
        `a quiz needs ${QUIZ_SIZE} with exactly 2 or 3 multi-answer. Regenerate the bank.`,
    );
  }
  const k = feasible[Math.floor(rng() * feasible.length)];
  const picked = [...shuffle(multi, rng).slice(0, k), ...shuffle(single, rng).slice(0, QUIZ_SIZE - k)];
  // Shuffle first so equal risk scores land in random order; Array.sort is stable.
  const ordered = shuffle(picked, rng).sort((a, b) => a.riskScore - b.riskScore);
  return { questionIds: ordered.map((q) => q.id), weights: weightsFor(QUIZ_SIZE), multiCount: k };
}
