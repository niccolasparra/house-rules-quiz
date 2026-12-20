import { sql } from "drizzle-orm";
import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import type { ProviderCall } from "@/lib/generation/pipeline";
import type { RejectionReason, TokenCounts } from "@/lib/generation/types";

/** ISO-8601 UTC timestamps as text: readable in the DB and sortable. */
const createdAt = () =>
  text("created_at")
    .notNull()
    .default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`);

export const buildings = sqliteTable("buildings", {
  id: text("id").primaryKey(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  rulesUrl: text("rules_url").notNull(),
  createdAt: createdAt(),
});

/** One row per distinct rules document (content hash) per building. */
export const ruleVersions = sqliteTable(
  "rule_versions",
  {
    id: text("id").primaryKey(),
    buildingId: text("building_id")
      .notNull()
      .references(() => buildings.id),
    contentHash: text("content_hash").notNull(),
    markdown: text("markdown").notNull(),
    fetchedAt: text("fetched_at").notNull(),
  },
  (t) => [uniqueIndex("rule_versions_building_hash").on(t.buildingId, t.contentHash)],
);

/**
 * Every candidate the pipeline evaluated, with its status. Never updated after insert
 * (a trigger in the migrations enforces it). A rules change creates a new rule version
 * and new questions.
 */
export const questions = sqliteTable(
  "questions",
  {
    id: text("id").primaryKey(),
    ruleVersionId: text("rule_version_id")
      .notNull()
      .references(() => ruleVersions.id),
    generationRunId: text("generation_run_id").references(() => generationRuns.id),
    section: text("section").notNull(),
    stem: text("stem").notNull(),
    options: text("options", { mode: "json" }).$type<string[]>().notNull(),
    correctIndices: text("correct_indices", { mode: "json" }).$type<number[]>().notNull(),
    multi: integer("multi", { mode: "boolean" }).notNull(),
    sourceQuote: text("source_quote").notNull(),
    riskScore: integer("risk_score").notNull(),
    explanation: text("explanation").notNull(),
    status: text("status", { enum: ["approved", "review", "rejected"] }).notNull(),
    rejectionReason: text("rejection_reason").$type<RejectionReason>(),
    rejectionDetail: text("rejection_detail"),
    verifierVerdict: text("verifier_verdict", { enum: ["supported", "not_supported", "ambiguous"] }),
    verifierConfidence: real("verifier_confidence"),
    createdAt: createdAt(),
  },
  (t) => [index("questions_rule_version_status").on(t.ruleVersionId, t.status)],
);

/** Built-in observability: one row per pipeline run, whatever the outcome. */
export const generationRuns = sqliteTable(
  "generation_runs",
  {
    id: text("id").primaryKey(),
    buildingId: text("building_id")
      .notNull()
      .references(() => buildings.id),
    ruleVersionId: text("rule_version_id").references(() => ruleVersions.id),
    outcome: text("outcome", { enum: ["done", "done_with_warning", "reused", "fallback", "failed"] }).notNull(),
    provider: text("provider"),
    model: text("model"),
    latencyMs: integer("latency_ms").notNull(),
    attemptCount: integer("attempt_count").notNull(),
    candidates: integer("candidates").notNull(),
    approved: integer("approved").notNull(),
    review: integer("review").notNull(),
    rejected: integer("rejected").notNull(),
    rejectedByReason: text("rejected_by_reason", { mode: "json" })
      .$type<Partial<Record<RejectionReason, number>>>()
      .notNull(),
    providerCalls: text("provider_calls", { mode: "json" }).$type<ProviderCall[]>().notNull(),
    verifier: text("verifier").notNull(),
    verifierModel: text("verifier_model"),
    /** null with verifier "none"; false when the verifier used the generator's own provider. */
    verifierIndependent: integer("verifier_independent", { mode: "boolean" }),
    /** Why the configured verifier fell back (e.g. "jev: HTTP 502"); null when it answered. */
    verifierFallback: text("verifier_fallback"),
    /** Exact verifier cost in USD when the provider reports it (Jev). */
    verifierCostUsd: real("verifier_cost_usd"),
    generationTokens: text("generation_tokens", { mode: "json" }).$type<TokenCounts>().notNull(),
    verifierTokens: text("verifier_tokens", { mode: "json" }).$type<TokenCounts>().notNull(),
    warning: text("warning"),
    error: text("error"),
    createdAt: createdAt(),
  },
  (t) => [index("generation_runs_building_created").on(t.buildingId, t.createdAt)],
);

/** A guest's quiz. Question order and weights are frozen at creation. */
export const attempts = sqliteTable(
  "attempts",
  {
    id: text("id").primaryKey(),
    token: text("token").notNull().unique(),
    buildingId: text("building_id")
      .notNull()
      .references(() => buildings.id),
    ruleVersionId: text("rule_version_id")
      .notNull()
      .references(() => ruleVersions.id),
    guestName: text("guest_name").notNull(),
    reservationRef: text("reservation_ref").notNull(),
    questionIds: text("question_ids", { mode: "json" }).$type<string[]>().notNull(),
    weights: text("weights", { mode: "json" }).$type<number[]>().notNull(),
    status: text("status", { enum: ["in_progress", "submitted"] })
      .notNull()
      .default("in_progress"),
    finalScore: real("final_score"),
    percent: real("percent"),
    passed: integer("passed", { mode: "boolean" }),
    servedFromFallback: integer("served_from_fallback", { mode: "boolean" }).notNull(),
    previousAttemptId: text("previous_attempt_id"),
    createdAt: createdAt(),
    submittedAt: text("submitted_at"),
  },
  (t) => [index("attempts_building_guest").on(t.buildingId, t.reservationRef, t.guestName, t.createdAt)],
);

export const answers = sqliteTable(
  "answers",
  {
    attemptId: text("attempt_id")
      .notNull()
      .references(() => attempts.id),
    questionId: text("question_id")
      .notNull()
      .references(() => questions.id),
    selectedIndices: text("selected_indices", { mode: "json" }).$type<number[]>().notNull(),
    /** Null until the attempt is submitted. Unanswered questions get a row with [] and 0 at submit. */
    score: real("score"),
    answeredAt: text("answered_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.attemptId, t.questionId] }), index("answers_question").on(t.questionId)],
);

/** A finding from the rules-ambiguity lint: an exact phrase from the rules a guest could misread. */
export type RuleLintItem = { quote: string; issue: string; suggestion: string };

/**
 * Rules-ambiguity lint, one row per run, per rules version. Only findings whose quote exists in the
 * document are stored in `items`; the rest are counted in `dropped`.
 */
export const ruleLints = sqliteTable(
  "rule_lints",
  {
    id: text("id").primaryKey(),
    ruleVersionId: text("rule_version_id")
      .notNull()
      .references(() => ruleVersions.id),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    items: text("items", { mode: "json" }).$type<RuleLintItem[]>().notNull(),
    dropped: integer("dropped").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("rule_lints_rule_version").on(t.ruleVersionId, t.createdAt)],
);

export type Building = typeof buildings.$inferSelect;
export type RuleVersion = typeof ruleVersions.$inferSelect;
export type Question = typeof questions.$inferSelect;
export type GenerationRun = typeof generationRuns.$inferSelect;
export type Attempt = typeof attempts.$inferSelect;
export type Answer = typeof answers.$inferSelect;
export type RuleLint = typeof ruleLints.$inferSelect;
