/**
 * Front-desk history: one attempt in full, every attempt of a guest, and every rules version and generation
 * run of a building. Read-only; all of it sits behind the /desk Basic Auth.
 */
import { and, asc, desc, eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { answers, attempts, buildings, generationRuns, questions, ruleVersions, type Attempt } from "@/db/schema";
import { notFound } from "@/lib/errors";
import { MAX_POINTS, roundPercent } from "@/lib/scoring";
import { getBuilding, servingBank } from "./bank";

const guestKey = (a: { reservationRef: string; guestName: string }) =>
  `${a.reservationRef.trim().toLowerCase()}|${a.guestName.trim().toLowerCase()}`;

/** Every attempt by the same guest (reservation ref + name) in the same building, oldest first. */
export function guestAttempts(db: Db, attempt: Attempt) {
  const key = guestKey(attempt);
  return db
    .select()
    .from(attempts)
    .where(and(eq(attempts.buildingId, attempt.buildingId), eq(attempts.reservationRef, attempt.reservationRef)))
    .orderBy(asc(attempts.createdAt))
    .all()
    .filter((a) => guestKey(a) === key)
    .map((a, i) => ({
      id: a.id,
      number: i + 1,
      kind: i === 0 ? ("first attempt" as const) : ("retake" as const),
      status: a.status,
      percentDisplay: a.percent === null ? null : roundPercent(a.percent),
      passed: a.passed,
      createdAt: a.createdAt,
      submittedAt: a.submittedAt,
    }));
}

/** Everything the guest saw and how it was graded, against the exact rules version and bank. */
export function attemptDetail(db: Db, attemptId: string) {
  const attempt = db.select().from(attempts).where(eq(attempts.id, attemptId)).get();
  if (!attempt) throw notFound("Attempt");
  const building = db.select().from(buildings).where(eq(buildings.id, attempt.buildingId)).get()!;
  const rules = db.select().from(ruleVersions).where(eq(ruleVersions.id, attempt.ruleVersionId)).get()!;
  const saved = new Map(db.select().from(answers).where(eq(answers.attemptId, attempt.id)).all().map((a) => [a.questionId, a]));
  const qs = attempt.questionIds.map((id) => db.select().from(questions).where(eq(questions.id, id)).get()!);
  const runId = qs[0]?.generationRunId ?? null;
  const run = runId ? (db.select().from(generationRuns).where(eq(generationRuns.id, runId)).get() ?? null) : null;

  return {
    id: attempt.id,
    guestName: attempt.guestName,
    reservationRef: attempt.reservationRef,
    status: attempt.status,
    createdAt: attempt.createdAt,
    submittedAt: attempt.submittedAt,
    finalScore: attempt.finalScore,
    percentDisplay: attempt.percent === null ? null : roundPercent(attempt.percent),
    passed: attempt.passed,
    servedFromFallback: attempt.servedFromFallback,
    building: { slug: building.slug, name: building.name },
    rules: { id: rules.id, contentHash: rules.contentHash, fetchedAt: rules.fetchedAt },
    bank: run && {
      runId: run.id,
      createdAt: run.createdAt,
      provider: run.provider,
      model: run.model,
      verifier: run.verifierModel ?? run.verifier,
    },
    maxPoints: MAX_POINTS,
    questions: qs.map((q, i) => {
      const a = saved.get(q.id);
      return {
        position: i + 1,
        id: q.id,
        section: q.section,
        riskScore: q.riskScore,
        stem: q.stem,
        options: q.options,
        multi: q.multi,
        correctIndices: q.correctIndices,
        selectedIndices: a?.selectedIndices ?? [],
        score: a?.score ?? null,
        weight: attempt.weights[i],
        sourceQuote: q.sourceQuote,
        explanation: q.explanation,
      };
    }),
    history: guestAttempts(db, attempt),
  };
}

/** Past rules versions and generation runs of a building, with the ones serving guests marked active. */
export async function buildingHistory(db: Db, slug: string) {
  const building = await getBuilding(db, slug);
  const active = servingBank(db, building.id);
  const versions = db
    .select({ id: ruleVersions.id, contentHash: ruleVersions.contentHash, fetchedAt: ruleVersions.fetchedAt })
    .from(ruleVersions)
    .where(eq(ruleVersions.buildingId, building.id))
    .orderBy(desc(ruleVersions.fetchedAt))
    .all();
  const runs = db
    .select()
    .from(generationRuns)
    .where(eq(generationRuns.buildingId, building.id))
    .orderBy(desc(generationRuns.createdAt))
    .all();
  return {
    building: { slug: building.slug, name: building.name },
    versions: versions.map((v) => ({ ...v, active: v.id === active?.ruleVersionId })),
    runs: runs.map((r) => ({
      id: r.id,
      createdAt: r.createdAt,
      ruleVersionId: r.ruleVersionId,
      outcome: r.outcome,
      provider: r.provider,
      model: r.model,
      verifier: r.verifierModel ?? r.verifier,
      approved: r.approved,
      review: r.review,
      rejected: r.rejected,
      active: r.id === active?.runId,
    })),
  };
}
