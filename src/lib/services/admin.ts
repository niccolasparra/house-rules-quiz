import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { answers, attempts, buildings, questions } from "@/db/schema";
import { maskSecret, type Env } from "@/lib/env";
import { MAX_POINTS, roundPercent } from "@/lib/scoring";
import { getBuilding, latestRun, servingBank } from "./bank";

/**
 * Front desk view: the latest attempt per guest (guest = reservation ref + name).
 * For submitted attempts, the rules to brief at check-in are the questions the guest missed.
 */
export async function latestAttemptsPerGuest(db: Db, slug: string) {
  const building = await getBuilding(db, slug);
  const rows = db
    .select()
    .from(attempts)
    .where(eq(attempts.buildingId, building.id))
    .orderBy(asc(attempts.createdAt), asc(sql`${attempts}.rowid`))
    .all();

  const latest = new Map<string, (typeof rows)[number]>();
  const count = new Map<string, number>();
  for (const a of rows) {
    const key = guestKey(a);
    latest.set(key, a); // ascending order: the last one wins
    count.set(key, (count.get(key) ?? 0) + 1);
  }

  return [...latest.entries()]
    .map(([key, a]) => {
      const missed =
        a.status === "submitted"
          ? db
              .select({
                questionId: questions.id,
                section: questions.section,
                stem: questions.stem,
                explanation: questions.explanation,
                sourceQuote: questions.sourceQuote,
                riskScore: questions.riskScore,
                score: answers.score,
              })
              .from(answers)
              .innerJoin(questions, eq(questions.id, answers.questionId))
              .where(and(eq(answers.attemptId, a.id), sql`${answers.score} < ${MAX_POINTS}`))
              .all()
              .sort((x, y) => y.riskScore - x.riskScore)
          : [];
      return {
        id: a.id,
        token: a.token,
        guestName: a.guestName,
        reservationRef: a.reservationRef,
        status: a.status,
        attemptNumber: count.get(key)!,
        percent: a.percent,
        percentDisplay: a.percent === null ? null : roundPercent(a.percent),
        passed: a.passed,
        servedFromFallback: a.servedFromFallback,
        createdAt: a.createdAt,
        submittedAt: a.submittedAt,
        rulesToBrief: missed,
      };
    })
    .sort((x, y) => (y.submittedAt ?? y.createdAt).localeCompare(x.submittedAt ?? x.createdAt));
}

const guestKey = (a: { reservationRef: string; guestName: string }) =>
  `${a.reservationRef.trim().toLowerCase()}|${a.guestName.trim().toLowerCase()}`;

/**
 * Most-missed questions and sections for a building, counting only each guest's FIRST submitted
 * attempt: the goal is what guests misunderstand before arrival, and retakes happen after the guest
 * has seen the explanations. Retakes are reported separately.
 * "Missed" = scored below 4 (partial credit and unanswered count as missed).
 */
export async function insights(db: Db, slug: string) {
  const building = await getBuilding(db, slug);
  const submitted = db
    .select({
      id: attempts.id,
      reservationRef: attempts.reservationRef,
      guestName: attempts.guestName,
      passed: attempts.passed,
    })
    .from(attempts)
    .where(and(eq(attempts.buildingId, building.id), eq(attempts.status, "submitted")))
    .orderBy(asc(attempts.submittedAt), asc(sql`${attempts}.rowid`))
    .all();

  const firstByGuest = new Map<string, (typeof submitted)[number]>();
  const later: typeof submitted = [];
  for (const a of submitted) {
    const key = guestKey(a);
    if (firstByGuest.has(key)) later.push(a);
    else firstByGuest.set(key, a);
  }
  const first = [...firstByGuest.values()];
  const firstIds = first.map((a) => a.id);
  const passRate = (list: typeof submitted) => (list.length ? list.filter((a) => a.passed).length / list.length : null);

  const rows = firstIds.length
    ? db
        .select({
          questionId: questions.id,
          section: questions.section,
          stem: questions.stem,
          options: questions.options,
          correctIndices: questions.correctIndices,
          sourceQuote: questions.sourceQuote,
          riskScore: questions.riskScore,
          selected: answers.selectedIndices,
          score: answers.score,
        })
        .from(answers)
        .innerJoin(questions, eq(questions.id, answers.questionId))
        .where(inArray(answers.attemptId, firstIds))
        .all()
    : [];

  type Agg = {
    questionId: string;
    section: string;
    stem: string;
    options: string[];
    correctIndices: number[];
    sourceQuote: string;
    riskScore: number;
    asked: number;
    missed: number;
    unanswered: number;
    wrongPicks: number[];
  };
  const byQuestion = new Map<string, Agg>();
  for (const r of rows) {
    const agg: Agg = byQuestion.get(r.questionId) ?? {
      questionId: r.questionId,
      section: r.section,
      stem: r.stem,
      options: r.options,
      correctIndices: r.correctIndices,
      sourceQuote: r.sourceQuote,
      riskScore: r.riskScore,
      asked: 0,
      missed: 0,
      unanswered: 0,
      wrongPicks: [0, 0, 0, 0],
    };
    agg.asked += 1;
    if ((r.score ?? 0) < MAX_POINTS) agg.missed += 1;
    if (r.selected.length === 0) agg.unanswered += 1;
    for (const i of r.selected) if (!r.correctIndices.includes(i)) agg.wrongPicks[i] += 1;
    byQuestion.set(r.questionId, agg);
  }

  const questionsOut = [...byQuestion.values()]
    .map((q) => {
      const top = Math.max(...q.wrongPicks);
      const idx = top > 0 ? q.wrongPicks.indexOf(top) : -1;
      return {
        questionId: q.questionId,
        section: q.section,
        stem: q.stem,
        riskScore: q.riskScore,
        sourceQuote: q.sourceQuote,
        asked: q.asked,
        missed: q.missed,
        missRate: q.missed / q.asked,
        unanswered: q.unanswered,
        mostChosenWrongOption: idx >= 0 ? { index: idx, text: q.options[idx], count: top } : null,
      };
    })
    .sort((a, b) => b.missed - a.missed || b.missRate - a.missRate || b.riskScore - a.riskScore);

  const sections = new Map<string, { section: string; asked: number; missed: number }>();
  for (const q of questionsOut) {
    const s = sections.get(q.section) ?? { section: q.section, asked: 0, missed: 0 };
    s.asked += q.asked;
    s.missed += q.missed;
    sections.set(q.section, s);
  }
  const sectionsOut = [...sections.values()]
    .map((s) => ({ ...s, missRate: s.missed / s.asked }))
    .sort((a, b) => b.missRate - a.missRate || b.missed - a.missed);

  return {
    building: { slug: building.slug, name: building.name },
    scope: "first submitted attempt per guest" as const,
    firstAttempts: { count: first.length, passRate: passRate(first) },
    retakes: { count: later.length, passRate: passRate(later) },
    questions: questionsOut,
    sections: sectionsOut,
  };
}

/** Provider configuration (keys masked) and the last generation run per building. */
export function status(db: Db, env: Env) {
  const all = db.select().from(buildings).all();
  return {
    provider: { name: env.LLM_PROVIDER, model: env.LLM_PROVIDER === "mock" ? "mock-fixture" : (env.LLM_MODEL ?? null) },
    fallback: env.LLM_FALLBACK_PROVIDER ? { name: env.LLM_FALLBACK_PROVIDER, model: env.LLM_FALLBACK_MODEL ?? null } : null,
    verifier: env.VERIFIER,
    keys: {
      GROQ_API_KEY: maskSecret(env.GROQ_API_KEY),
      GOOGLE_GENERATIVE_AI_API_KEY: maskSecret(env.GOOGLE_GENERATIVE_AI_API_KEY),
      ANTHROPIC_API_KEY: maskSecret(env.ANTHROPIC_API_KEY),
      OPENROUTER_API_KEY: maskSecret(env.OPENROUTER_API_KEY),
      ADMIN_TOKEN: maskSecret(env.ADMIN_TOKEN),
    },
    langfuse: Boolean(env.LANGFUSE_PUBLIC_KEY && env.LANGFUSE_SECRET_KEY),
    buildings: all.map((b) => {
      const last = latestRun(db, b.id);
      const run = latestRun(db, b.id, { excludeReused: true });
      const bank = servingBank(db, b.id);
      return {
        slug: b.slug,
        name: b.name,
        bank: bank
          ? { approved: bank.questions.length, contentHash: bank.contentHash, servedFromFallback: bank.servedFromFallback }
          : null,
        lastCheck: last ? { createdAt: last.createdAt, outcome: last.outcome } : null,
        /** The newest run that called a provider (a "reused" run has nothing to show). */
        lastRun: run
          ? {
              id: run.id,
              createdAt: run.createdAt,
              outcome: run.outcome,
              provider: run.provider,
              model: run.model,
              latencyMs: run.latencyMs,
              attempts: run.attemptCount,
              candidates: run.candidates,
              approved: run.approved,
              review: run.review,
              rejected: run.rejected,
              rejectedByReason: run.rejectedByReason,
              providerCalls: run.providerCalls,
              generationTokens: run.generationTokens,
              verifierTokens: run.verifierTokens,
              verifier: run.verifier,
              verifierModel: run.verifierModel,
              verifierIndependent: run.verifierIndependent,
              verifierFallback: run.verifierFallback,
              verifierCostUsd: run.verifierCostUsd,
              warning: run.warning,
              error: run.error,
            }
          : null,
      };
    }),
  };
}
