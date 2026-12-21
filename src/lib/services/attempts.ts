import { randomBytes, randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { answers, attempts, questions, type Attempt, type Question } from "@/db/schema";
import { AppError, badRequest, conflict, notFound, unavailable } from "@/lib/errors";
import { BankUnusableError, buildAttempt, type Rng } from "@/lib/quiz/build-attempt";
import { gradeAttempt, roundPercent } from "@/lib/scoring";
import { getBuilding, servingBank } from "./bank";
import { updatesForAttempt, voidsOf, type ChangeView, type GuestUpdate } from "./rules-check";

/** 32 random bytes, base64url: unguessable, safe in a URL (as if sent in a pre-arrival email). */
function newToken(): string {
  return randomBytes(32).toString("base64url");
}

const now = () => new Date().toISOString();

function attemptByToken(db: Db, token: string): Attempt {
  const attempt = db.select().from(attempts).where(eq(attempts.token, token)).get();
  if (!attempt) throw notFound("Attempt");
  return attempt;
}

/** The attempt's questions in its frozen order. */
function questionsOf(db: Db, attempt: Attempt): Question[] {
  const rows = db.select().from(questions).where(inArray(questions.id, attempt.questionIds)).all();
  const byId = new Map(rows.map((q) => [q.id, q]));
  return attempt.questionIds.map((id) => {
    const q = byId.get(id);
    if (!q) throw new AppError(500, "SNAPSHOT_BROKEN", `Question ${id} of attempt ${attempt.id} is missing`);
    return q;
  });
}

function answersOf(db: Db, attemptId: string) {
  return db.select().from(answers).where(eq(answers.attemptId, attemptId)).all();
}

// ---------- create / retake ----------

/** Stay profile. Dates and guest count come from the reservation (here: entered when the attempt is created). */
export type StayInput = { checkIn: string; checkOut: string; guestsCount: number; hasCar?: boolean | null; hasPet?: boolean | null };
type StayFields = Pick<Attempt, "checkIn" | "checkOut" | "guestsCount" | "hasCar" | "hasPet">;

function insertAttempt(
  db: Db,
  input: { buildingId: string; guestName: string; reservationRef: string; previousAttemptId: string | null } & StayFields,
  rng?: Rng,
): Attempt {
  const bank = servingBank(db, input.buildingId);
  if (!bank) {
    throw unavailable("NO_BANK", "This building has no approved question bank yet. An admin must run generate first.");
  }
  let built;
  try {
    built = buildAttempt(bank.questions, rng);
  } catch (err) {
    if (err instanceof BankUnusableError) throw unavailable("BANK_UNUSABLE", err.message);
    throw err;
  }
  if (bank.servedFromFallback) {
    console.warn(`[attempts] building ${input.buildingId}: serving an older bank (newer rules have no usable bank)`);
  }
  return db
    .insert(attempts)
    .values({
      id: randomUUID(),
      token: newToken(),
      buildingId: input.buildingId,
      ruleVersionId: bank.ruleVersionId,
      guestName: input.guestName,
      reservationRef: input.reservationRef,
      questionIds: built.questionIds,
      weights: built.weights,
      servedFromFallback: bank.servedFromFallback,
      previousAttemptId: input.previousAttemptId,
      checkIn: input.checkIn,
      checkOut: input.checkOut,
      guestsCount: input.guestsCount,
      hasCar: input.hasCar,
      hasPet: input.hasPet,
    })
    .returning()
    .get();
}

export async function createAttempt(
  db: Db,
  input: { buildingSlug: string; guestName: string; reservationRef: string } & StayInput,
  rng?: Rng,
): Promise<Attempt> {
  if (input.checkOut < input.checkIn) throw badRequest("INVALID_STAY", "checkOut must be on or after checkIn");
  const building = await getBuilding(db, input.buildingSlug);
  return insertAttempt(
    db,
    {
      buildingId: building.id,
      guestName: input.guestName,
      reservationRef: input.reservationRef,
      previousAttemptId: null,
      checkIn: input.checkIn,
      checkOut: input.checkOut,
      guestsCount: input.guestsCount,
      hasCar: input.hasCar ?? null,
      hasPet: input.hasPet ?? null,
    },
    rng,
  );
}

/** A new attempt for the same guest, linked to the previous one. The previous one is kept. */
export function retakeAttempt(db: Db, token: string, rng?: Rng): Attempt {
  const previous = attemptByToken(db, token);
  if (previous.status !== "submitted") {
    throw conflict("NOT_SUBMITTED", "Submit this attempt before starting a retake");
  }
  return insertAttempt(
    db,
    {
      buildingId: previous.buildingId,
      guestName: previous.guestName,
      reservationRef: previous.reservationRef,
      previousAttemptId: previous.id,
      // Same reservation, same stay.
      checkIn: previous.checkIn,
      checkOut: previous.checkOut,
      guestsCount: previous.guestsCount,
      hasCar: previous.hasCar,
      hasPet: previous.hasPet,
    },
    rng,
  );
}

/** The two optional start-page answers: true / false, null = "not sure". Only before submit. */
export function saveStayAnswers(db: Db, token: string, answers: { hasCar: boolean | null; hasPet: boolean | null }) {
  const attempt = attemptByToken(db, token);
  if (attempt.status === "submitted") throw conflict("ATTEMPT_SUBMITTED", "This attempt is submitted and read-only");
  db.update(attempts).set(answers).where(eq(attempts.id, attempt.id)).run();
  return { hasCar: answers.hasCar, hasPet: answers.hasPet };
}

// ---------- read ----------

export type GuestQuestion = {
  id: string;
  position: number;
  section: string;
  stem: string;
  options: string[];
  multi: boolean;
  weight: number;
  /** Set when a rules update changed or removed the rule this question quotes: it does not count. */
  voided: { section: string; newText: string | null } | null;
};

export type QuestionResult = {
  questionId: string;
  score: number;
  missed: boolean;
  selectedIndices: number[];
  correctIndices: number[];
  explanation: string;
  sourceQuote: string;
  /** Excluded from the score and the weights (the rule changed before submit). */
  voided: boolean;
};

export type AttemptView = {
  token: string;
  status: Attempt["status"];
  guestName: string;
  reservationRef: string;
  createdAt: string;
  submittedAt: string | null;
  previousAttemptId: string | null;
  servedFromFallback: boolean;
  questions: GuestQuestion[];
  answers: Record<string, number[]>;
  /** Present only after submit. */
  result: AttemptResult | null;
  stay: { checkIn: string | null; checkOut: string | null; guestsCount: number | null; hasCar: boolean | null; hasPet: boolean | null };
  /** Rule updates queued for this guest (Change 1), newest first. */
  updates: GuestUpdate[];
};

export type AttemptResult = {
  finalScore: number;
  percent: number;
  /** Rounded to 1 decimal: the value the pass rule uses. */
  percentDisplay: number;
  passed: boolean;
  perQuestion: QuestionResult[];
};

function resultOf(
  attempt: Attempt,
  qs: Question[],
  saved: ReturnType<typeof answersOf>,
  voids: Map<string, ChangeView>,
): AttemptResult | null {
  if (attempt.status !== "submitted") return null;
  const byQuestion = new Map(saved.map((a) => [a.questionId, a]));
  return {
    finalScore: attempt.finalScore!,
    percent: attempt.percent!,
    percentDisplay: roundPercent(attempt.percent!),
    passed: attempt.passed!,
    perQuestion: qs.map((q) => {
      const a = byQuestion.get(q.id);
      const score = a?.score ?? 0;
      const voided = voids.has(q.id);
      return {
        questionId: q.id,
        score,
        missed: !voided && score < 4,
        voided,
        selectedIndices: a?.selectedIndices ?? [],
        correctIndices: q.correctIndices,
        explanation: q.explanation,
        sourceQuote: q.sourceQuote,
      };
    }),
  };
}

/** What the guest sees. Correct answers are never included before submit. */
export function getAttemptView(db: Db, token: string): AttemptView {
  const attempt = attemptByToken(db, token);
  const qs = questionsOf(db, attempt);
  const saved = answersOf(db, attempt.id);
  const voids = voidsOf(db, attempt.id);
  return {
    token: attempt.token,
    status: attempt.status,
    guestName: attempt.guestName,
    reservationRef: attempt.reservationRef,
    createdAt: attempt.createdAt,
    submittedAt: attempt.submittedAt,
    previousAttemptId: attempt.previousAttemptId,
    servedFromFallback: attempt.servedFromFallback,
    questions: qs.map((q, i) => ({
      id: q.id,
      position: i + 1,
      section: q.section,
      stem: q.stem,
      options: q.options,
      multi: q.multi,
      weight: attempt.weights[i],
      voided: voids.has(q.id) ? { section: voids.get(q.id)!.section, newText: voids.get(q.id)!.newText } : null,
    })),
    answers: Object.fromEntries(saved.map((a) => [a.questionId, a.selectedIndices])),
    result: resultOf(attempt, qs, saved, voids),
    stay: {
      checkIn: attempt.checkIn,
      checkOut: attempt.checkOut,
      guestsCount: attempt.guestsCount,
      hasCar: attempt.hasCar,
      hasPet: attempt.hasPet,
    },
    updates: updatesForAttempt(db, attempt.id),
  };
}

// ---------- answer ----------

/** Validate a selection against the question type. [] clears the answer (unanswered = 0 points). */
export function checkSelection(question: Pick<Question, "multi">, selected: number[]): number[] {
  const unique = [...new Set(selected)].sort((a, b) => a - b);
  if (unique.length !== selected.length) throw badRequest("INVALID_SELECTION", "Duplicate option indices");
  if (unique.some((i) => !Number.isInteger(i) || i < 0 || i > 3)) {
    throw badRequest("INVALID_SELECTION", "Option indices must be integers from 0 to 3");
  }
  if (!question.multi && unique.length > 1) {
    throw badRequest("INVALID_SELECTION", "This question accepts exactly one option");
  }
  return unique;
}

/** Upsert one answer while the attempt is in progress. */
export function saveAnswer(db: Db, token: string, questionId: string, selected: number[]) {
  const attempt = attemptByToken(db, token);
  if (attempt.status === "submitted") throw conflict("ATTEMPT_SUBMITTED", "This attempt is submitted and read-only");
  if (!attempt.questionIds.includes(questionId)) throw notFound("Question in this attempt");
  const question = db.select({ multi: questions.multi }).from(questions).where(eq(questions.id, questionId)).get()!;
  const selectedIndices = checkSelection(question, selected);
  const answeredAt = now();
  db.insert(answers)
    .values({ attemptId: attempt.id, questionId, selectedIndices, answeredAt })
    .onConflictDoUpdate({ target: [answers.attemptId, answers.questionId], set: { selectedIndices, answeredAt } })
    .run();
  return { questionId, selectedIndices, answeredAt };
}

// ---------- submit ----------

/** Score every question (unanswered = 0), freeze the attempt, return the result with feedback. */
export function submitAttempt(db: Db, token: string): AttemptView {
  const attempt = attemptByToken(db, token);
  if (attempt.status === "submitted") throw conflict("ATTEMPT_SUBMITTED", "This attempt is already submitted");
  const all = questionsOf(db, attempt);
  const saved = new Map(answersOf(db, attempt.id).map((a) => [a.questionId, a.selectedIndices]));
  // Voided questions (their rule changed) are left out of the score and the weight sum; the others keep the
  // weight frozen in the snapshot. The snapshot itself is not touched.
  const voids = voidsOf(db, attempt.id);
  const kept = all.map((q, i) => ({ q, w: attempt.weights[i] })).filter((x) => !voids.has(x.q.id));
  if (kept.length === 0) throw conflict("ALL_VOIDED", "Every question of this briefing quotes a rule that changed; start a new one");
  const grade = gradeAttempt(
    kept.map((x) => x.q),
    Object.fromEntries(saved),
    kept.map((x) => x.w),
  );
  const submittedAt = now();

  db.transaction((tx) => {
    // Answers first: the triggers make them read-only once the attempt is submitted.
    for (const r of grade.perQuestion) {
      tx.insert(answers)
        .values({
          attemptId: attempt.id,
          questionId: r.questionId,
          selectedIndices: saved.get(r.questionId) ?? [],
          score: r.score,
          answeredAt: submittedAt, // only used for unanswered questions; existing rows keep theirs
        })
        .onConflictDoUpdate({ target: [answers.attemptId, answers.questionId], set: { score: r.score } })
        .run();
    }
    tx.update(attempts)
      .set({
        status: "submitted",
        finalScore: grade.finalScore,
        percent: grade.percent,
        passed: grade.passed,
        submittedAt,
      })
      .where(and(eq(attempts.id, attempt.id), eq(attempts.status, "in_progress")))
      .run();
  });

  return getAttemptView(db, token);
}
