import { sql } from "drizzle-orm";
import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import type { ProviderCall } from "@/lib/generation/pipeline";
import type { RejectionReason, TokenCounts } from "@/lib/generation/types";
import type { UnitTag } from "@/lib/changes/tags";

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
    /** Stay profile (Change 1). Dates as YYYY-MM-DD; null only on attempts created before the change. */
    checkIn: text("check_in"),
    checkOut: text("check_out"),
    guestsCount: integer("guests_count"),
    /** Optional answers on the start page: true / false, null = "not sure" or not answered. */
    hasCar: integer("has_car", { mode: "boolean" }),
    hasPet: integer("has_pet", { mode: "boolean" }),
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

/** One rule (a sentence of the rules document) of a rules version, with its applicability tags. Insert-only. */
export const ruleUnits = sqliteTable(
  "rule_units",
  {
    id: text("id").primaryKey(),
    ruleVersionId: text("rule_version_id")
      .notNull()
      .references(() => ruleVersions.id),
    /** Stable within a version: hash of section + normalized text. */
    unitKey: text("unit_key").notNull(),
    position: integer("position").notNull(),
    section: text("section").notNull(),
    text: text("text").notNull(),
    normalizedText: text("normalized_text").notNull(),
    tags: text("tags", { mode: "json" }).$type<UnitTag[]>().notNull(),
    tagSource: text("tag_source", { enum: ["llm", "keyword", "default"] }).notNull(),
  },
  (t) => [uniqueIndex("rule_units_version_key").on(t.ruleVersionId, t.unitKey)],
);

/** A rule added, removed or modified between two rules versions. Insert-only. */
export const ruleChanges = sqliteTable(
  "rule_changes",
  {
    id: text("id").primaryKey(),
    fromVersionId: text("from_version_id")
      .notNull()
      .references(() => ruleVersions.id),
    toVersionId: text("to_version_id")
      .notNull()
      .references(() => ruleVersions.id),
    type: text("type", { enum: ["added", "removed", "modified"] }).notNull(),
    oldUnitId: text("old_unit_id").references(() => ruleUnits.id),
    newUnitId: text("new_unit_id").references(() => ruleUnits.id),
    /** Union of the old and new unit tags. */
    tags: text("tags", { mode: "json" }).$type<UnitTag[]>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("rule_changes_versions").on(t.fromVersionId, t.toVersionId)],
);

export type CheckGuest = { attemptId: string; guestName: string; reservationRef: string; reasons: string[] };
export type CheckReport = { notified: CheckGuest[]; skipped: CheckGuest[] };

/** One run of the rules check (dry runs are not stored). */
export const ruleChecks = sqliteTable(
  "rule_checks",
  {
    id: text("id").primaryKey(),
    buildingId: text("building_id")
      .notNull()
      .references(() => buildings.id),
    outcome: text("outcome", { enum: ["no_change", "changed", "first_version"] }).notNull(),
    fromVersionId: text("from_version_id").references(() => ruleVersions.id),
    toVersionId: text("to_version_id")
      .notNull()
      .references(() => ruleVersions.id),
    changeCount: integer("change_count").notNull(),
    report: text("report", { mode: "json" }).$type<CheckReport>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("rule_checks_building_created").on(t.buildingId, t.createdAt)],
);

/**
 * The update a guest gets for a new rules version: every relevant change in one message, built from stored
 * rule text only. Doubles as the outbox (status "queued"; delivery is simulated). Unique per attempt and version.
 */
export const notifications = sqliteTable(
  "notifications",
  {
    id: text("id").primaryKey(),
    attemptId: text("attempt_id")
      .notNull()
      .references(() => attempts.id),
    toVersionId: text("to_version_id")
      .notNull()
      .references(() => ruleVersions.id),
    checkId: text("check_id").references(() => ruleChecks.id),
    changeIds: text("change_ids", { mode: "json" }).$type<string[]>().notNull(),
    body: text("body").notNull(),
    status: text("status", { enum: ["queued", "sent", "failed"] }).notNull().default("queued"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("notifications_attempt_version").on(t.attemptId, t.toVersionId)],
);

/**
 * A question of an unsubmitted attempt whose quoted rule changed or was removed by a rules check. It does not
 * count: excluded from the score and the weights at submit. The attempt snapshot itself is never edited.
 * Insert-only; never written for a submitted attempt (a trigger enforces both).
 */
export const questionVoids = sqliteTable(
  "question_voids",
  {
    id: text("id").primaryKey(),
    attemptId: text("attempt_id")
      .notNull()
      .references(() => attempts.id),
    questionId: text("question_id")
      .notNull()
      .references(() => questions.id),
    ruleChangeId: text("rule_change_id")
      .notNull()
      .references(() => ruleChanges.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("question_voids_attempt_question").on(t.attemptId, t.questionId)],
);

export type Building = typeof buildings.$inferSelect;
export type RuleVersion = typeof ruleVersions.$inferSelect;
export type Question = typeof questions.$inferSelect;
export type GenerationRun = typeof generationRuns.$inferSelect;
export type Attempt = typeof attempts.$inferSelect;
export type Answer = typeof answers.$inferSelect;
export type RuleLint = typeof ruleLints.$inferSelect;
export type RuleUnit = typeof ruleUnits.$inferSelect;
export type RuleChange = typeof ruleChanges.$inferSelect;
export type RuleCheck = typeof ruleChecks.$inferSelect;
export type Notification = typeof notifications.$inferSelect;
export type QuestionVoid = typeof questionVoids.$inferSelect;
