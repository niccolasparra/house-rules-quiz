/**
 * Rules check (Change 1): fetch a building's rules; if they changed since the last check, store the new
 * version with its tagged units, compute the changes, and queue one update per affected guest.
 * Regenerating the question bank stays a separate step.
 *
 * The baseline is the version the last check ended on; before any check, the newest version guests were
 * briefed on (their attempts), else the newest stored. So a version first fetched by "generate" still gets
 * its changes and notifications here.
 */
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import {
  attempts,
  notifications,
  questions,
  questionVoids,
  ruleChanges,
  ruleChecks,
  ruleUnits,
  ruleVersions,
  type Attempt,
  type CheckGuest,
  type RuleUnit,
  type RuleVersion,
} from "@/db/schema";
import { diffUnits, type UnitChange } from "@/lib/changes/diff";
import { changeRelevance } from "@/lib/changes/relevance";
import type { TagAsk, UnitTag } from "@/lib/changes/tags";
import { AppError } from "@/lib/errors";
import { RulesFetchError, fetchRules } from "@/lib/generation/fetch-rules";
import { normalizeQuote } from "@/lib/generation/normalize";
import { getBuilding } from "./bank";
import { draftUnits, ensureUnits, unitsOf } from "./rule-units";

export type CheckDeps = {
  tagAsk: TagAsk | null;
  fetchImpl?: typeof fetch;
  log?: (m: string) => void;
  /** YYYY-MM-DD; defaults to today (UTC). */
  today?: string;
  /**
   * Regenerate the bank after a check with changes, so new attempts use the new rules (the existing
   * "generate"). Omitted in most tests. A failure is reported, never thrown: the updates are already queued.
   */
  regenerate?: (slug: string) => Promise<{ outcome: string; ruleVersionId: string | null }>;
};

export type VoidView = { attemptId: string; guestName: string; questionId: string; changeId: string | null };

export type ChangeView = {
  id: string | null;
  type: UnitChange["type"];
  section: string;
  oldText: string | null;
  newText: string | null;
  tags: UnitTag[];
};

export type CheckResult = {
  outcome: "no_change" | "changed" | "first_version";
  dryRun: boolean;
  checkId: string | null;
  contentHash: string;
  fromVersionId: string | null;
  toVersionId: string | null;
  changes: ChangeView[];
  notified: CheckGuest[];
  skipped: CheckGuest[];
  /** Questions of unsubmitted attempts that quote a changed or removed rule: they no longer count. */
  voided: VoidView[];
  /** The bank regeneration that followed the check (null when not run). */
  bank: { outcome: string; ruleVersionId: string | null; error?: string } | null;
};

/** A question is stale when its quote overlaps a rule unit that changed or was removed. */
export function quoteHitsUnit(sourceQuote: string, unitNormalized: string): boolean {
  const q = normalizeQuote(sourceQuote);
  return q.length > 0 && (unitNormalized.includes(q) || q.includes(unitNormalized));
}

const todayUtc = () => new Date().toISOString().slice(0, 10);

function baselineVersion(db: Db, buildingId: string): RuleVersion | null {
  const lastCheck = db
    .select({ id: ruleChecks.toVersionId })
    .from(ruleChecks)
    .where(eq(ruleChecks.buildingId, buildingId))
    .orderBy(desc(ruleChecks.createdAt), desc(sql`${ruleChecks}.rowid`))
    .get();
  // Before any check: the newest version guests were briefed on (their attempts), else the newest stored.
  const id =
    lastCheck?.id ??
    db
      .select({ id: attempts.ruleVersionId })
      .from(attempts)
      .innerJoin(ruleVersions, eq(ruleVersions.id, attempts.ruleVersionId))
      .where(eq(attempts.buildingId, buildingId))
      .orderBy(desc(ruleVersions.fetchedAt), desc(sql`${ruleVersions}.rowid`))
      .get()?.id ??
    db
      .select({ id: ruleVersions.id })
      .from(ruleVersions)
      .where(eq(ruleVersions.buildingId, buildingId))
      .orderBy(desc(ruleVersions.fetchedAt), desc(sql`${ruleVersions}.rowid`))
      .get()?.id;
  return id ? (db.select().from(ruleVersions).where(eq(ruleVersions.id, id)).get() ?? null) : null;
}

/** Each guest's latest attempt (a retake replaces the earlier one): the guest gets one message. */
export function latestAttemptPerGuest(db: Db, buildingId: string): Attempt[] {
  const rows = db
    .select()
    .from(attempts)
    .where(eq(attempts.buildingId, buildingId))
    .orderBy(asc(attempts.createdAt), asc(sql`${attempts}.rowid`))
    .all();
  const latest = new Map<string, Attempt>();
  for (const a of rows) latest.set(`${a.reservationRef.trim().toLowerCase()}|${a.guestName.trim().toLowerCase()}`, a);
  return [...latest.values()];
}

const quote = (t: string) => `“${t}”`;

/** The guest message: stored rule text only, no generated wording beyond these fixed labels. */
export function notificationBody(buildingName: string, changes: readonly ChangeView[]): string {
  const lines = [`Rules updated for your stay at ${buildingName}.`, ""];
  for (const c of changes) {
    lines.push(`${c.section}:`);
    if (c.type === "modified") lines.push(`  Before: ${quote(c.oldText!)}`, `  Now: ${quote(c.newText!)}`);
    else if (c.type === "added") lines.push(`  New rule: ${quote(c.newText!)}`);
    else lines.push(`  Removed: ${quote(c.oldText!)}`);
    lines.push("");
  }
  return lines.join("\n").trimEnd();
}

function view(c: UnitChange<RuleUnit>, id: string | null): ChangeView {
  return {
    id,
    type: c.type,
    section: (c.newUnit ?? c.oldUnit)!.section,
    oldText: c.oldUnit?.text ?? null,
    newText: c.newUnit?.text ?? null,
    tags: c.tags,
  };
}

export async function rulesCheck(db: Db, slug: string, deps: CheckDeps, { dryRun = false } = {}): Promise<CheckResult> {
  const building = await getBuilding(db, slug);
  const today = deps.today ?? todayUtc();

  let fetched;
  try {
    fetched = await fetchRules(building.rulesUrl, { fetchImpl: deps.fetchImpl });
  } catch (err) {
    if (err instanceof RulesFetchError) throw new AppError(502, `RULES_${err.code}`, err.message);
    throw err;
  }

  const baseline = baselineVersion(db, building.id);
  const base = { dryRun, contentHash: fetched.contentHash, notified: [], skipped: [], voided: [], bank: null };
  if (baseline && baseline.contentHash === fetched.contentHash) {
    return { ...base, outcome: "no_change", checkId: null, fromVersionId: baseline.id, toVersionId: baseline.id, changes: [] };
  }

  // The new version may already exist if "generate" fetched it first.
  const existing = db
    .select()
    .from(ruleVersions)
    .where(and(eq(ruleVersions.buildingId, building.id), eq(ruleVersions.contentHash, fetched.contentHash)))
    .get();
  const toVersionId = existing?.id ?? randomUUID();

  // Units (one tagging call per version, never repeated once stored).
  const stored = existing ? unitsOf(db, existing.id) : [];
  const newUnits = stored.length > 0 ? stored : await draftUnits(toVersionId, fetched.markdown, deps.tagAsk, deps.log);
  const oldUnits = baseline
    ? dryRun
      ? unitsOf(db, baseline.id).length > 0
        ? unitsOf(db, baseline.id)
        : await draftUnits(baseline.id, baseline.markdown, deps.tagAsk, deps.log)
      : await ensureUnits(db, baseline.id, deps.tagAsk, deps.log)
    : [];

  const diff = baseline ? diffUnits(oldUnits, newUnits) : [];
  const changeIds = diff.map(() => randomUUID());
  const changes = diff.map((c, i) => view(c, dryRun ? null : changeIds[i]));

  // Who is affected: every relevant change of a guest goes into one message.
  const notified: CheckGuest[] = [];
  const skipped: CheckGuest[] = [];
  const messages: { attemptId: string; changeIds: string[]; body: string }[] = [];
  if (changes.length > 0) {
    for (const a of latestAttemptPerGuest(db, building.id)) {
      const guest = { attemptId: a.id, guestName: a.guestName, reservationRef: a.reservationRef };
      const results = changes.map((c, i) => ({ i, r: changeRelevance({ label: c.section, tags: c.tags }, a, today) }));
      const hits = results.filter((x) => x.r.relevant);
      if (hits.length === 0) {
        const first = results[0].r;
        const reasons = !first.relevant && first.skip !== "no_matching_tag" ? first.reasons : results.flatMap((x) => x.r.reasons);
        skipped.push({ ...guest, reasons });
        continue;
      }
      notified.push({ ...guest, reasons: hits.flatMap((x) => x.r.reasons) });
      messages.push({
        attemptId: a.id,
        changeIds: hits.map((x) => changeIds[x.i]),
        body: notificationBody(building.name, hits.map((x) => changes[x.i])),
      });
    }
  }

  // Stale questions: unsubmitted attempts whose question quotes a rule that changed or was removed.
  const stale = diff.map((c, i) => ({ c, i })).filter((x) => x.c.oldUnit !== null);
  const voided: VoidView[] = [];
  if (stale.length > 0) {
    const open = db
      .select()
      .from(attempts)
      .where(and(eq(attempts.buildingId, building.id), eq(attempts.status, "in_progress")))
      .all();
    for (const a of open) {
      const qs = db.select({ id: questions.id, sourceQuote: questions.sourceQuote }).from(questions).where(inArray(questions.id, a.questionIds)).all();
      for (const q of qs) {
        const hit = stale.find((x) => quoteHitsUnit(q.sourceQuote, x.c.oldUnit!.normalizedText));
        if (hit) voided.push({ attemptId: a.id, guestName: a.guestName, questionId: q.id, changeId: dryRun ? null : changeIds[hit.i] });
      }
    }
  }

  const outcome: CheckResult["outcome"] = baseline ? "changed" : "first_version";
  if (dryRun) {
    return { ...base, outcome, checkId: null, fromVersionId: baseline?.id ?? null, toVersionId: existing?.id ?? null, changes, notified, skipped, voided };
  }

  const checkId = randomUUID();
  db.transaction((tx) => {
    if (!existing) {
      tx.insert(ruleVersions)
        .values({
          id: toVersionId,
          buildingId: building.id,
          contentHash: fetched.contentHash,
          markdown: fetched.markdown,
          fetchedAt: new Date().toISOString(),
        })
        .run();
    }
    if (stored.length === 0) for (const u of newUnits) tx.insert(ruleUnits).values(u).run();
    diff.forEach((c, i) =>
      tx.insert(ruleChanges)
        .values({
          id: changeIds[i],
          fromVersionId: baseline!.id,
          toVersionId,
          type: c.type,
          oldUnitId: c.oldUnit?.id ?? null,
          newUnitId: c.newUnit?.id ?? null,
          tags: c.tags,
        })
        .run(),
    );
    tx.insert(ruleChecks)
      .values({
        id: checkId,
        buildingId: building.id,
        outcome,
        fromVersionId: baseline?.id ?? null,
        toVersionId,
        changeCount: diff.length,
        report: { notified, skipped },
      })
      .run();
    // Unique (attempt, version): a second check of the same version never queues a second message.
    for (const m of messages)
      tx.insert(notifications)
        .values({ id: randomUUID(), attemptId: m.attemptId, toVersionId, checkId, changeIds: m.changeIds, body: m.body })
        .onConflictDoNothing()
        .run();
    for (const v of voided)
      tx.insert(questionVoids)
        .values({ id: randomUUID(), attemptId: v.attemptId, questionId: v.questionId, ruleChangeId: v.changeId! })
        .onConflictDoNothing()
        .run();
  });

  // New attempts should use the new rules: regenerate the bank (reuses "generate"; separate from the updates).
  let bank: CheckResult["bank"] = null;
  if (diff.length > 0 && deps.regenerate) {
    try {
      bank = await deps.regenerate(slug);
    } catch (err) {
      bank = { outcome: "failed", ruleVersionId: null, error: err instanceof Error ? err.message : String(err) };
    }
  }
  return { ...base, outcome, checkId, fromVersionId: baseline?.id ?? null, toVersionId, changes, notified, skipped, voided, bank };
}

// ---------- reads for the desk and the guest ----------

/** Changes of a check, with the quotes. */
export function changesBetween(db: Db, fromVersionId: string | null, toVersionId: string): ChangeView[] {
  if (!fromVersionId) return [];
  const rows = db
    .select()
    .from(ruleChanges)
    .where(and(eq(ruleChanges.fromVersionId, fromVersionId), eq(ruleChanges.toVersionId, toVersionId)))
    .orderBy(asc(sql`${ruleChanges}.rowid`))
    .all();
  return withTexts(db, rows);
}

function withTexts(db: Db, rows: (typeof ruleChanges.$inferSelect)[]): ChangeView[] {
  const unitIds = rows.flatMap((r) => [r.oldUnitId, r.newUnitId]).filter((x): x is string => !!x);
  const units = new Map(
    (unitIds.length ? db.select().from(ruleUnits).where(inArray(ruleUnits.id, unitIds)).all() : []).map((u) => [u.id, u]),
  );
  return rows.map((r) => {
    const o = r.oldUnitId ? units.get(r.oldUnitId) : undefined;
    const n = r.newUnitId ? units.get(r.newUnitId) : undefined;
    return { id: r.id, type: r.type, section: (n ?? o)!.section, oldText: o?.text ?? null, newText: n?.text ?? null, tags: r.tags };
  });
}

/** Rules checks of a building, newest first, with their changes. */
export async function checksOf(db: Db, slug: string) {
  const building = await getBuilding(db, slug);
  const rows = db
    .select()
    .from(ruleChecks)
    .where(eq(ruleChecks.buildingId, building.id))
    .orderBy(desc(ruleChecks.createdAt), desc(sql`${ruleChecks}.rowid`))
    .all();
  return { building, checks: rows.map((c) => ({ ...c, changes: changesBetween(db, c.fromVersionId, c.toVersionId) })) };
}

/** Voided questions of an attempt, with the change that voided each (for the guest and the desk). */
export function voidsOf(db: Db, attemptId: string): Map<string, ChangeView> {
  const rows = db.select().from(questionVoids).where(eq(questionVoids.attemptId, attemptId)).all();
  if (rows.length === 0) return new Map();
  const changes = new Map(
    withTexts(db, db.select().from(ruleChanges).where(inArray(ruleChanges.id, rows.map((r) => r.ruleChangeId))).all()).map((c) => [c.id!, c]),
  );
  return new Map(rows.map((r) => [r.questionId, changes.get(r.ruleChangeId)!]));
}

export type GuestUpdate = { id: string; createdAt: string; status: string; body: string; changes: ChangeView[] };

/** Updates sent to a guest (any of their attempts at this building), newest first. */
export function updatesForAttempt(db: Db, attemptId: string): GuestUpdate[] {
  const a = db.select().from(attempts).where(eq(attempts.id, attemptId)).get();
  if (!a) return [];
  const sameGuest = db
    .select({ id: attempts.id })
    .from(attempts)
    .where(
      and(
        eq(attempts.buildingId, a.buildingId),
        sql`lower(trim(${attempts.reservationRef})) = ${a.reservationRef.trim().toLowerCase()}`,
        sql`lower(trim(${attempts.guestName})) = ${a.guestName.trim().toLowerCase()}`,
      ),
    )
    .all()
    .map((r) => r.id);
  const rows = db
    .select()
    .from(notifications)
    .where(inArray(notifications.attemptId, sameGuest))
    .orderBy(desc(notifications.createdAt), desc(sql`${notifications}.rowid`))
    .all();
  return rows.map((n) => ({
    id: n.id,
    createdAt: n.createdAt,
    status: n.status,
    body: n.body,
    // In the message's order (the order of the rules document).
    changes: n.changeIds.length
      ? withTexts(db, db.select().from(ruleChanges).where(inArray(ruleChanges.id, n.changeIds)).all()).sort(
          (x, y) => n.changeIds.indexOf(x.id!) - n.changeIds.indexOf(y.id!),
        )
      : [],
  }));
}

