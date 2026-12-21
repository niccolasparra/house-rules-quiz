/**
 * Changes between two rules versions, on rule units. Same normalized text = same rule (wherever it moved).
 * The rest is paired by section plus word similarity: a pair is a modified rule, a unit left without a
 * pair is added or removed. Pure.
 */
import { jaccard, stemTokens } from "@/lib/generation/normalize";
import { dedupeTags, type UnitTag } from "./tags";

export type DiffUnit = { id: string; section: string; normalizedText: string; tags: UnitTag[] };
export type UnitChange<U extends DiffUnit = DiffUnit> =
  | { type: "added"; oldUnit: null; newUnit: U; tags: UnitTag[] }
  | { type: "removed"; oldUnit: U; newUnit: null; tags: UnitTag[] }
  | { type: "modified"; oldUnit: U; newUnit: U; tags: UnitTag[] };

/** Minimum word overlap (Jaccard) for two sentences of the same section to count as one rule, modified. */
export const PAIR_THRESHOLD = 0.5;

export function diffUnits<U extends DiffUnit>(oldUnits: readonly U[], newUnits: readonly U[]): UnitChange<U>[] {
  // 1. Unchanged: identical normalized text (multiset, so a repeated sentence is matched once per copy).
  const pool = new Map<string, U[]>();
  for (const u of oldUnits) pool.set(u.normalizedText, [...(pool.get(u.normalizedText) ?? []), u]);
  const unmatchedNew: U[] = [];
  for (const u of newUnits) {
    const same = pool.get(u.normalizedText);
    if (same && same.length > 0) same.shift();
    else unmatchedNew.push(u);
  }
  const unmatchedOld = [...pool.values()].flat();

  // 2. Modified: best pairs within the same section, most similar first.
  const tokens = new Map<U, Set<string>>();
  const tok = (u: U) => tokens.get(u) ?? tokens.set(u, stemTokens(u.normalizedText)).get(u)!;
  const candidates: { a: U; b: U; score: number }[] = [];
  for (const a of unmatchedOld)
    for (const b of unmatchedNew) {
      if (a.section.toLowerCase() !== b.section.toLowerCase()) continue;
      const score = jaccard(tok(a), tok(b));
      if (score >= PAIR_THRESHOLD) candidates.push({ a, b, score });
    }
  candidates.sort((x, y) => y.score - x.score);
  const pairedOld = new Set<U>();
  const pairedNew = new Set<U>();
  const changes: UnitChange<U>[] = [];
  for (const { a, b } of candidates) {
    if (pairedOld.has(a) || pairedNew.has(b)) continue;
    pairedOld.add(a);
    pairedNew.add(b);
    changes.push({ type: "modified", oldUnit: a, newUnit: b, tags: dedupeTags([...a.tags, ...b.tags]) });
  }

  // 3. Whatever is left is removed or added.
  for (const a of unmatchedOld) if (!pairedOld.has(a)) changes.push({ type: "removed", oldUnit: a, newUnit: null, tags: a.tags });
  for (const b of unmatchedNew) if (!pairedNew.has(b)) changes.push({ type: "added", oldUnit: null, newUnit: b, tags: b.tags });
  return changes;
}
