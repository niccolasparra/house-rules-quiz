import type { Candidate } from "./types";

export const BANK_SIZE = 16;
export const BANK_MIN_MULTI = 4;
export const MIN_BANK_FOR_QUIZ = 8;

/** Round-robin over sections, taking items that match `want`, until `limit`. */
function roundRobin(
  bySection: Map<string, Candidate[]>,
  limit: number,
  want: (c: Candidate) => boolean,
  taken: Set<Candidate>,
): Candidate[] {
  const picked: Candidate[] = [];
  let progress = true;
  while (picked.length < limit && progress) {
    progress = false;
    for (const items of bySection.values()) {
      if (picked.length >= limit) break;
      const next = items.find((c) => !taken.has(c) && want(c));
      if (next) {
        taken.add(next);
        picked.push(next);
        progress = true;
      }
    }
  }
  return picked;
}

/**
 * Keep up to 16 approved questions: at least 4 multi-answer when available,
 * then spread across sections. Pure and order-stable.
 */
export function selectBank(
  approved: readonly Candidate[],
  size = BANK_SIZE,
  minMulti = BANK_MIN_MULTI,
): { kept: Candidate[]; surplus: Candidate[] } {
  const bySection = new Map<string, Candidate[]>();
  for (const c of approved) bySection.set(c.section, [...(bySection.get(c.section) ?? []), c]);

  const taken = new Set<Candidate>();
  const multi = roundRobin(bySection, Math.min(minMulti, size), (c) => c.multi, taken);
  const rest = roundRobin(bySection, size - multi.length, () => true, taken);

  const keptSet = new Set([...multi, ...rest]);
  // Preserve the original order for readability in the bank view.
  return {
    kept: approved.filter((c) => keptSet.has(c)),
    surplus: approved.filter((c) => !keptSet.has(c)),
  };
}
