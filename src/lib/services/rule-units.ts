/**
 * Stores the rule units of a rules version with their tags. Runs whenever a rules version is stored
 * (seed, generate, rules check); idempotent: a version that already has units is left alone.
 */
import { randomUUID } from "node:crypto";
import { asc, eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { ruleUnits, ruleVersions, type RuleUnit } from "@/db/schema";
import { tagUnits, type TagAsk } from "@/lib/changes/tags";
import { splitUnits } from "@/lib/changes/units";

export function unitsOf(db: Db, ruleVersionId: string): RuleUnit[] {
  return db.select().from(ruleUnits).where(eq(ruleUnits.ruleVersionId, ruleVersionId)).orderBy(asc(ruleUnits.position)).all();
}

/** Units of a markdown document, tagged, not stored (dry runs). One LLM call when `ask` is set. */
export async function draftUnits(ruleVersionId: string, markdown: string, ask: TagAsk | null, log?: (m: string) => void) {
  const drafts = splitUnits(markdown).map((d) => ({ ...d, id: randomUUID(), ruleVersionId }));
  const forTagging = drafts.map((d, i) => ({
    ...d,
    context: i > 0 && drafts[i - 1].section === d.section ? drafts[i - 1].text : undefined,
  }));
  const tagged = await tagUnits(forTagging, ask, log);
  return drafts.map((d): RuleUnit => ({ ...d, ...tagged.get(d.id)! }));
}

export async function ensureUnits(
  db: Db,
  ruleVersionId: string,
  ask: TagAsk | null,
  log?: (m: string) => void,
): Promise<RuleUnit[]> {
  const existing = unitsOf(db, ruleVersionId);
  if (existing.length > 0) return existing;
  const rv = db.select().from(ruleVersions).where(eq(ruleVersions.id, ruleVersionId)).get();
  if (!rv) throw new Error(`Rules version ${ruleVersionId} not found`);
  const units = await draftUnits(ruleVersionId, rv.markdown, ask, log);
  db.transaction((tx) => {
    // Another request may have stored them while the LLM was answering.
    if (tx.select({ id: ruleUnits.id }).from(ruleUnits).where(eq(ruleUnits.ruleVersionId, ruleVersionId)).get()) return;
    for (const u of units) tx.insert(ruleUnits).values(u).run();
  });
  return unitsOf(db, ruleVersionId);
}
