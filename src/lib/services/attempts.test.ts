import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { createTestDb, type Db } from "@/db/client";
import { answers, attempts, questions } from "@/db/schema";
import { mockGenerator } from "@/lib/generation/providers";
import { HARBOR_URL, PINE_URL, fakeFetch, silent } from "@/lib/generation/test-helpers";
import { noneVerifier } from "@/lib/generation/verifier";
import { seededRng } from "@/lib/quiz/build-attempt";
import { weightsFor } from "@/lib/scoring";
import { insights, latestAttemptsPerGuest } from "./admin";
import { createBuilding, generateBank, getBankView } from "./bank";
import { createAttempt, getAttemptView, retakeAttempt, saveAnswer, submitAttempt } from "./attempts";

const deps = { generators: [mockGenerator()], verifier: noneVerifier, fetchImpl: fakeFetch(), log: silent };
const guest = {
  buildingSlug: "harbor-lofts",
  guestName: "Ana Ruiz",
  reservationRef: "HL-1001",
  checkIn: "2026-12-22",
  checkOut: "2026-12-26",
  guestsCount: 2,
};

let db: Db;

beforeEach(async () => {
  db = createTestDb();
  createBuilding(db, { slug: "harbor-lofts", name: "Harbor Lofts", rulesUrl: HARBOR_URL });
  await generateBank(db, "harbor-lofts", deps);
});

/** Correct answers straight from the DB (the guest view never exposes them before submit). */
function keyOf(questionId: string) {
  return db.select().from(questions).where(eq(questions.id, questionId)).get()!;
}

describe("attempt creation", () => {
  it("snapshots 8 questions with 2-3 multi-answer, risk-ascending order and 1.1^i weights", async () => {
    const attempt = await createAttempt(db, guest, seededRng(7));
    expect(attempt.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(attempt.questionIds).toHaveLength(8);
    expect(attempt.weights).toEqual(weightsFor(8));
    const qs = attempt.questionIds.map(keyOf);
    expect([2, 3]).toContain(qs.filter((q) => q.multi).length);
    const risks = qs.map((q) => q.riskScore);
    expect(risks).toEqual([...risks].sort((a, b) => a - b));
    expect(qs.every((q) => q.status === "approved")).toBe(true);
  });

  it("never exposes correct answers before submit", async () => {
    const { token } = await createAttempt(db, guest);
    const view = getAttemptView(db, token);
    expect(JSON.stringify(view)).not.toMatch(/correctIndices|explanation|sourceQuote/);
    expect(view.result).toBeNull();
  });

  it("returns 503 NO_BANK when the building has no bank", async () => {
    createBuilding(db, { slug: "pine-court", name: "Pine Court", rulesUrl: PINE_URL });
    await expect(createAttempt(db, { ...guest, buildingSlug: "pine-court" })).rejects.toMatchObject({
      status: 503,
      code: "NO_BANK",
    });
  });

  it("returns 404 for an unknown building", async () => {
    await expect(createAttempt(db, { ...guest, buildingSlug: "nope" })).rejects.toMatchObject({ status: 404 });
  });
});

describe("reload and answers", () => {
  it("reload returns the same attempt with saved answers", async () => {
    const { token } = await createAttempt(db, guest);
    const first = getAttemptView(db, token);
    saveAnswer(db, token, first.questions[0].id, [1]);
    const reloaded = getAttemptView(db, token);
    expect(reloaded.questions).toEqual(first.questions);
    expect(reloaded.answers).toEqual({ [first.questions[0].id]: [1] });
  });

  it("answers are upserted until submission", async () => {
    const { token } = await createAttempt(db, guest);
    const q = getAttemptView(db, token).questions[0];
    saveAnswer(db, token, q.id, [0]);
    saveAnswer(db, token, q.id, [2]);
    expect(getAttemptView(db, token).answers[q.id]).toEqual([2]);
    expect(db.select().from(answers).all()).toHaveLength(1);
  });

  it("validates selections against the question type", async () => {
    const { token } = await createAttempt(db, guest);
    const qs = getAttemptView(db, token).questions;
    const single = qs.find((q) => !q.multi)!;
    const multi = qs.find((q) => q.multi)!;
    expect(() => saveAnswer(db, token, single.id, [0, 1])).toThrow(/exactly one/);
    expect(() => saveAnswer(db, token, single.id, [4])).toThrow(/0 to 3/);
    expect(() => saveAnswer(db, token, multi.id, [1, 1])).toThrow(/Duplicate/);
    expect(saveAnswer(db, token, multi.id, [3, 0]).selectedIndices).toEqual([0, 3]);
    expect(() => saveAnswer(db, token, "not-in-attempt", [0])).toThrow(/not found/);
  });
});

describe("submit", () => {
  it("scores, freezes the attempt and returns feedback for missed questions", async () => {
    const { token } = await createAttempt(db, guest, seededRng(3));
    const qs = getAttemptView(db, token).questions;
    // All correct except the last question (highest weight), which stays unanswered.
    for (const q of qs.slice(0, 7)) saveAnswer(db, token, q.id, keyOf(q.id).correctIndices);

    const view = submitAttempt(db, token);
    const r = view.result!;
    // (Σ_{i<7} 1.1^i · 4) / Σ_{i<8} 1.1^i
    const w = weightsFor(8);
    const expected = (4 * w.slice(0, 7).reduce((a, b) => a + b)) / w.reduce((a, b) => a + b);
    expect(r.finalScore).toBeCloseTo(expected, 12);
    // Σw(7) = 9.4871710, Σw(8) = 11.4358881 → 4 · 0.829597 = 3.3184 → 82.96 % → displayed 83.0
    expect(r.percentDisplay).toBe(83);
    expect(r.passed).toBe(true);
    expect(r.perQuestion.filter((p) => p.missed).map((p) => p.questionId)).toEqual([qs[7].id]);
    expect(r.perQuestion[7]).toMatchObject({ score: 0, selectedIndices: [] });
    expect(r.perQuestion[7].sourceQuote.length).toBeGreaterThan(0);
    // Every question has a scored answer row, unanswered included.
    expect(db.select().from(answers).all().every((a) => a.score !== null)).toBe(true);
  });

  it("is read-only after submit (service and database)", async () => {
    const { token, id } = await createAttempt(db, guest);
    const q = getAttemptView(db, token).questions[0];
    submitAttempt(db, token);
    expect(() => saveAnswer(db, token, q.id, [0])).toThrow(expect.objectContaining({ status: 409 }));
    expect(() => submitAttempt(db, token)).toThrow(expect.objectContaining({ status: 409 }));
    // Even a direct write is refused by the triggers.
    expect(() => db.update(attempts).set({ percent: 100 }).where(eq(attempts.id, id)).run()).toThrow(/submitted/);
    expect(() =>
      db.update(answers).set({ score: 4 }).where(eq(answers.attemptId, id)).run(),
    ).toThrow(/submitted/);
  });

  it("questions and attempt snapshots are immutable in the database", async () => {
    const { id, questionIds } = await createAttempt(db, guest);
    expect(() => db.update(questions).set({ stem: "edited" }).where(eq(questions.id, questionIds[0])).run()).toThrow(
      /immutable/,
    );
    expect(() =>
      db
        .update(attempts)
        .set({ questionIds: [...questionIds].reverse() })
        .where(eq(attempts.id, id))
        .run(),
    ).toThrow(/immutable/);
  });
});

describe("retake", () => {
  it("creates a new attempt linked to the previous one, which is kept", async () => {
    const first = await createAttempt(db, guest);
    expect(() => retakeAttempt(db, first.token)).toThrow(expect.objectContaining({ code: "NOT_SUBMITTED" }));
    submitAttempt(db, first.token);

    const second = retakeAttempt(db, first.token);
    expect(second.token).not.toBe(first.token);
    expect(second.previousAttemptId).toBe(first.id);
    expect(second.status).toBe("in_progress");
    expect(getAttemptView(db, first.token).status).toBe("submitted");
    expect(db.select({ n: sql<number>`count(*)` }).from(attempts).get()!.n).toBe(2);
  });

  it("the front desk sees the latest attempt per guest", async () => {
    const first = await createAttempt(db, guest);
    submitAttempt(db, first.token);
    const second = retakeAttempt(db, first.token);
    await createAttempt(db, { ...guest, guestName: "Bo Chen", reservationRef: "HL-2002" });

    const list = await latestAttemptsPerGuest(db, "harbor-lofts");
    expect(list).toHaveLength(2);
    const ana = list.find((a) => a.reservationRef === "HL-1001")!;
    expect(ana.token).toBe(second.token);
    expect(ana.attemptNumber).toBe(2);
  });
});

describe("insights", () => {
  /** Submit an attempt: `wrongOnFirst` picks a wrong option on question 1, everything else correct. */
  function answerAndSubmit(token: string, wrongOnFirst: boolean) {
    const qs = getAttemptView(db, token).questions;
    const key = keyOf(qs[0].id);
    const wrong = [0, 1, 2, 3].find((i) => !key.correctIndices.includes(i))!;
    saveAnswer(db, token, qs[0].id, wrongOnFirst ? [wrong] : key.correctIndices);
    for (const q of qs.slice(1)) saveAnswer(db, token, q.id, keyOf(q.id).correctIndices);
    submitAttempt(db, token);
    return { questionId: qs[0].id, wrong };
  }

  it("aggregates most-missed questions, sections and the most-chosen wrong option", async () => {
    let missed = { questionId: "", wrong: -1 };
    for (const ref of ["A-1", "A-2", "A-3"]) {
      const { token } = await createAttempt(db, { ...guest, reservationRef: ref }, seededRng(11));
      missed = answerAndSubmit(token, true);
    }
    const out = await insights(db, "harbor-lofts");
    expect(out.firstAttempts.count).toBe(3);
    expect(out.questions[0]).toMatchObject({ questionId: missed.questionId, asked: 3, missed: 3, missRate: 1 });
    expect(out.questions[0].mostChosenWrongOption).toMatchObject({ index: missed.wrong, count: 3 });
    expect(out.sections[0].section).toBe(keyOf(missed.questionId).section);
  });

  it("counts only each guest's first submitted attempt; retakes are reported separately", async () => {
    const first = await createAttempt(db, guest, seededRng(11));
    const { questionId } = answerAndSubmit(first.token, true); // fails question 1
    const retake = retakeAttempt(db, first.token, seededRng(11)); // same seed → same sample
    answerAndSubmit(retake.token, false); // all correct after reading the explanations

    const out = await insights(db, "harbor-lofts");
    expect(out.scope).toBe("first submitted attempt per guest");
    expect(out.firstAttempts).toEqual({ count: 1, passRate: 1 });
    expect(out.retakes).toEqual({ count: 1, passRate: 1 });
    // The retake's correct answer does not dilute the first-attempt miss.
    expect(out.questions.find((q) => q.questionId === questionId)).toMatchObject({ asked: 1, missed: 1 });
  });
});

describe("bank generation persistence", () => {
  it("reuses the bank when the hash is unchanged; force=true makes a new bank on the same rule version", async () => {
    const reused = await generateBank(db, "harbor-lofts", deps);
    expect(reused.outcome).toBe("reused");
    const forced = await generateBank(db, "harbor-lofts", deps, { force: true });
    expect(forced.outcome).toBe("done");
    expect(forced.ruleVersionId).toBe(reused.ruleVersionId);
  });

  it("the bank view still shows the questions after a 'reused' run", async () => {
    await generateBank(db, "harbor-lofts", deps); // reused
    const view = await getBankView(db, "harbor-lofts");
    expect(view.approved).toHaveLength(16);
    expect(view.rejected.map((q) => q.rejectionReason)).toContain("unsupported_number");
    expect(view.ruleVersion.markdown).toContain("Harbor Lofts");
  });

  it("serves the older bank, flagged, when newer rules fail to generate", async () => {
    const down = {
      ...deps,
      generators: [mockGenerator(() => ({ candidates: [], salvaged: false }))],
      fetchImpl: fakeFetch({ [HARBOR_URL]: { body: `# Harbor Lofts v2\n\n${"Quiet hours changed. ".repeat(20)}` } }),
    };
    const run = await generateBank(db, "harbor-lofts", down);
    expect(run.outcome).toBe("fallback");
    const attempt = await createAttempt(db, guest);
    expect(attempt.servedFromFallback).toBe(true);
  });
});

describe("front-desk history", () => {
  it("attempt detail lists what the guest saw, their answers, the key and the rules/bank it was graded on", async () => {
    const { attemptDetail } = await import("./history");
    const first = await createAttempt(db, guest, seededRng(3));
    const view = getAttemptView(db, first.token);
    saveAnswer(db, first.token, view.questions[0].id, [0]);
    submitAttempt(db, first.token);
    const second = retakeAttempt(db, first.token);

    const d = attemptDetail(db, first.id);
    expect(d.questions.map((q) => q.id)).toEqual(first.questionIds);
    expect(d.questions[0].selectedIndices).toEqual([0]);
    expect(d.questions[1].selectedIndices).toEqual([]);
    expect(d.questions.every((q) => q.score !== null && q.correctIndices.length > 0 && q.sourceQuote.length > 0)).toBe(true);
    expect(d.questions.map((q) => q.weight)).toEqual(first.weights);
    expect(d.rules.id).toBe(first.ruleVersionId);
    expect(d.bank?.runId).toBe(keyOf(first.questionIds[0]).generationRunId);
    expect(d.history.map((h) => [h.id, h.kind])).toEqual([
      [first.id, "first attempt"],
      [second.id, "retake"],
    ]);
  });

  it("building history marks the rules version and run serving guests", async () => {
    const { buildingHistory } = await import("./history");
    await generateBank(db, "harbor-lofts", deps); // same rules: a reused run
    const h = await buildingHistory(db, "harbor-lofts");
    expect(h.versions).toHaveLength(1);
    expect(h.versions[0].active).toBe(true);
    expect(h.runs.length).toBeGreaterThanOrEqual(2);
    expect(h.runs.filter((r) => r.active)).toHaveLength(1);
    expect(h.runs.find((r) => r.active)?.outcome).not.toBe("reused");
  });
});
