import { randomUUID } from "node:crypto";
import { and, desc, eq, isNotNull, ne, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { buildings, generationRuns, questions, ruleVersions, type Building, type Question } from "@/db/schema";
import { AppError, conflict, notFound } from "@/lib/errors";
import { tagAskFrom } from "@/lib/changes/tags";
import { runPipeline, type BankRef, type PipelineDeps, type PipelineResult } from "@/lib/generation/pipeline";

import { ensureUnits } from "./rule-units";

export async function getBuilding(db: Db, slug: string): Promise<Building> {
  const building = db.select().from(buildings).where(eq(buildings.slug, slug)).get();
  if (!building) throw notFound(`Building "${slug}"`);
  return building;
}

export function createBuilding(db: Db, input: { slug: string; name: string; rulesUrl: string }): Building {
  const existing = db.select().from(buildings).where(eq(buildings.slug, input.slug)).get();
  if (existing) throw conflict("BUILDING_EXISTS", `Building "${input.slug}" already exists`);
  return db
    .insert(buildings)
    .values({ id: randomUUID(), ...input })
    .returning()
    .get();
}

/**
 * Banks of a building, newest first. A bank = the approved questions of one generation run.
 * (force=true on unchanged rules adds a new run to the same rule version; questions are immutable.)
 */
function banksOf(db: Db, buildingId: string): (BankRef & { runId: string })[] {
  return db
    .select({
      runId: generationRuns.id,
      ruleVersionId: ruleVersions.id,
      contentHash: ruleVersions.contentHash,
      approvedCount: sql<number>`count(${questions.id})`,
    })
    .from(generationRuns)
    .innerJoin(ruleVersions, eq(ruleVersions.id, generationRuns.ruleVersionId))
    .innerJoin(questions, and(eq(questions.generationRunId, generationRuns.id), eq(questions.status, "approved")))
    .where(eq(generationRuns.buildingId, buildingId))
    .groupBy(generationRuns.id)
    .orderBy(desc(generationRuns.createdAt), desc(sql`${generationRuns}.rowid`))
    .all();
}

/** The rule version most recently fetched for the building (from its latest run that fetched one). */
function latestRuleVersionId(db: Db, buildingId: string): string | null {
  return (
    db
      .select({ id: generationRuns.ruleVersionId })
      .from(generationRuns)
      .where(and(eq(generationRuns.buildingId, buildingId), isNotNull(generationRuns.ruleVersionId)))
      .orderBy(desc(generationRuns.createdAt), desc(sql`${generationRuns}.rowid`))
      .limit(1)
      .get()?.id ?? null
  );
}

export type ServingBank = {
  ruleVersionId: string;
  runId: string;
  contentHash: string;
  questions: Question[];
  /** True when newer rules were fetched but have no usable bank, so an older bank is served. */
  servedFromFallback: boolean;
};

/** The bank new attempts are built from: the newest run that produced approved questions. */
export function servingBank(db: Db, buildingId: string): ServingBank | null {
  const [bank] = banksOf(db, buildingId);
  if (!bank) return null;
  return {
    ruleVersionId: bank.ruleVersionId,
    runId: bank.runId,
    contentHash: bank.contentHash,
    questions: db
      .select()
      .from(questions)
      .where(and(eq(questions.generationRunId, bank.runId), eq(questions.status, "approved")))
      .all(),
    servedFromFallback: latestRuleVersionId(db, buildingId) !== bank.ruleVersionId,
  };
}

export type GenerateSummary = {
  runId: string;
  outcome: PipelineResult["outcome"];
  ruleVersionId: string | null;
  contentHash: string | null;
  warning: string | null;
  stats: PipelineResult["stats"];
};

/**
 * Run the pipeline for a building and persist everything: the rule version (even when generation
 * fails, so admins see what was fetched), every evaluated candidate, and the run record.
 * Reuses the bank when the content hash is unchanged, unless `force`.
 */
export async function generateBank(
  db: Db,
  slug: string,
  deps: Pick<PipelineDeps, "generators" | "verifier" | "log" | "fetchImpl" | "timeouts">,
  { force = false }: { force?: boolean } = {},
): Promise<GenerateSummary> {
  const building = await getBuilding(db, slug);
  const result = await runPipeline(
    { rulesUrl: building.rulesUrl, force },
    {
      ...deps,
      findBankByHash: async (hash) => banksOf(db, building.id).find((b) => b.contentHash === hash) ?? null,
      findLatestBank: async () => banksOf(db, building.id)[0] ?? null,
    },
  );

  const runId = randomUUID();
  let ruleVersionId: string | null = result.reusedBank?.ruleVersionId ?? null;

  db.transaction((tx) => {
    if (result.rules && !result.reusedBank) {
      const existing = tx
        .select({ id: ruleVersions.id })
        .from(ruleVersions)
        .where(and(eq(ruleVersions.buildingId, building.id), eq(ruleVersions.contentHash, result.rules.contentHash)))
        .get();
      ruleVersionId = existing?.id ?? randomUUID();
      if (!existing) {
        tx.insert(ruleVersions)
          .values({
            id: ruleVersionId,
            buildingId: building.id,
            contentHash: result.rules.contentHash,
            markdown: result.rules.markdown,
            fetchedAt: new Date().toISOString(),
          })
          .run();
      }
    }

    tx.insert(generationRuns)
      .values({
        id: runId,
        buildingId: building.id,
        ruleVersionId,
        outcome: result.outcome,
        provider: result.stats.provider,
        model: result.stats.model,
        latencyMs: result.stats.latencyMs,
        attemptCount: result.stats.generateAttempts,
        candidates: result.stats.candidates,
        approved: result.stats.approved,
        review: result.stats.review,
        rejected: result.stats.rejected,
        rejectedByReason: result.stats.rejectedByReason,
        providerCalls: result.stats.providerCalls,
        verifier: result.stats.verifier,
        verifierModel: result.stats.verifierModel,
        verifierIndependent: result.stats.verifierIndependent,
        verifierFallback: result.stats.verifierFallback,
        verifierCostUsd: result.stats.verifierCostUsd,
        generationTokens: result.stats.generationTokens,
        verifierTokens: result.stats.verifierTokens,
        warning: result.warning ?? null,
        error: result.error ? `${result.error.code}: ${result.error.message}` : null,
      })
      .run();

    if (ruleVersionId && !result.reusedBank) {
      for (const q of result.questions) {
        const c = q.candidate;
        tx.insert(questions)
          .values({
            id: randomUUID(),
            ruleVersionId,
            generationRunId: runId,
            // Candidates that failed the shape check are stored as text so the bank view can show them.
            section: c?.section ?? "—",
            stem: c?.stem ?? "(malformed candidate)",
            options: c?.options ?? [],
            correctIndices: c?.correctIndices ?? [],
            multi: c?.multi ?? false,
            sourceQuote: c?.sourceQuote ?? JSON.stringify(q.raw ?? null).slice(0, 500),
            riskScore: c?.riskScore ?? 0,
            explanation: c?.explanation ?? "",
            status: q.status,
            rejectionReason: q.rejectionReason,
            rejectionDetail: q.rejectionDetail,
            verifierVerdict: q.verifierVerdict,
            verifierConfidence: q.verifierConfidence,
          })
          .run();
      }
    }
  });

  // Rule units and their tags (Change 1), for every stored version, even when generation failed.
  if (ruleVersionId && !result.reusedBank) await ensureUnits(db, ruleVersionId, tagAskFrom(deps.generators), deps.log);

  if (result.outcome === "failed") {
    const status = result.error?.code === "NO_BANK" ? 503 : 502;
    throw new AppError(status, result.error?.code ?? "GENERATION_FAILED", result.error?.message ?? "Generation failed");
  }

  return {
    runId,
    outcome: result.outcome,
    ruleVersionId,
    contentHash: result.rules?.contentHash ?? null,
    warning: result.warning ?? null,
    stats: result.stats,
  };
}

/** Everything about the building's newest rule version, for the bank view. */
export async function getBankView(db: Db, slug: string) {
  const building = await getBuilding(db, slug);
  const versionId = latestRuleVersionId(db, building.id);
  const version = versionId ? db.select().from(ruleVersions).where(eq(ruleVersions.id, versionId)).get() : undefined;
  if (!version) throw notFound(`Rules for "${slug}" (run generate first)`);
  const serving = servingBank(db, building.id);
  // Questions of the newest run that evaluated candidates on this version
  // ("reused" runs have none; older runs of the same text are history).
  const run = db
    .select({ id: generationRuns.id })
    .from(generationRuns)
    .where(and(eq(generationRuns.ruleVersionId, version.id), ne(generationRuns.outcome, "reused")))
    .orderBy(desc(generationRuns.createdAt), desc(sql`${generationRuns}.rowid`))
    .limit(1)
    .get();
  const all = run ? db.select().from(questions).where(eq(questions.generationRunId, run.id)).all() : [];
  return {
    building,
    ruleVersion: { id: version.id, contentHash: version.contentHash, fetchedAt: version.fetchedAt, markdown: version.markdown },
    runId: run?.id ?? null,
    servingRuleVersionId: serving?.ruleVersionId ?? null,
    servedFromFallback: serving?.servedFromFallback ?? false,
    approved: all.filter((q) => q.status === "approved"),
    review: all.filter((q) => q.status === "review"),
    rejected: all.filter((q) => q.status === "rejected"),
  };
}

/** Newest run; with `excludeReused`, the newest run that actually called a provider. */
export function latestRun(db: Db, buildingId?: string, opts: { excludeReused?: boolean } = {}) {
  const conditions = [
    buildingId ? eq(generationRuns.buildingId, buildingId) : undefined,
    opts.excludeReused ? ne(generationRuns.outcome, "reused") : undefined,
  ].filter((c) => c !== undefined);
  return db
    .select()
    .from(generationRuns)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(generationRuns.createdAt), desc(sql`${generationRuns}.rowid`))
    .limit(1)
    .get();
}
