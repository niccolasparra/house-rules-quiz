import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { createTestDb, type Db } from "@/db/client";
import { attempts, notifications, questionVoids, questions, ruleChanges, ruleChecks, ruleVersions } from "@/db/schema";
import { changeRelevance, type StayProfile } from "@/lib/changes/relevance";
import { mockGenerator } from "@/lib/generation/providers";
import { HARBOR_URL, PINE_URL, fakeFetch, fixture, silent } from "@/lib/generation/test-helpers";
import { noneVerifier } from "@/lib/generation/verifier";
import { seededRng } from "@/lib/quiz/build-attempt";
import { createAttempt, getAttemptView, retakeAttempt, saveAnswer, saveStayAnswers, submitAttempt } from "./attempts";
import { createBuilding, generateBank } from "./bank";
import { rulesCheck } from "./rules-check";

// Monday 21 December 2026. Fri 25, Sat 26, Mon 28, Tue 29.
const TODAY = "2026-12-21";
const HARBOR_V1 = fixture("house-rules-harbor-lofts.md");
const PINE_V1 = fixture("house-rules-pine-court.md");

let db: Db;

const serving = (harbor: string, pine = PINE_V1) => fakeFetch({ [HARBOR_URL]: { body: harbor }, [PINE_URL]: { body: pine } });
const check = (slug: string, harbor: string, pine = PINE_V1, opts = {}) =>
  rulesCheck(db, slug, { tagAsk: null, fetchImpl: serving(harbor, pine), today: TODAY }, opts);

type Guest = { name: string; checkIn: string; checkOut: string; hasCar?: boolean | null; hasPet?: boolean | null };
async function guests(slug: string, list: Guest[]) {
  for (const g of list)
    await createAttempt(db, {
      buildingSlug: slug,
      guestName: g.name,
      reservationRef: `R-${g.name}`,
      checkIn: g.checkIn,
      checkOut: g.checkOut,
      guestsCount: 2,
      hasCar: g.hasCar ?? null,
      hasPet: g.hasPet ?? null,
    });
}
const names = (gs: { guestName: string }[]) => gs.map((g) => g.guestName).sort();

beforeEach(async () => {
  db = createTestDb();
  const deps = { generators: [mockGenerator()], verifier: noneVerifier, fetchImpl: serving(HARBOR_V1), log: silent };
  createBuilding(db, { slug: "harbor-lofts", name: "Harbor Lofts", rulesUrl: HARBOR_URL });
  createBuilding(db, { slug: "pine-court", name: "Pine Court Residences", rulesUrl: PINE_URL });
  await generateBank(db, "harbor-lofts", deps);
  await generateBank(db, "pine-court", deps);
});

const counts = () => ({
  versions: db.select().from(ruleVersions).all().length,
  changes: db.select().from(ruleChanges).all().length,
  notifications: db.select().from(notifications).all().length,
});

describe("rules check: what counts as a change", () => {
  beforeEach(() => guests("harbor-lofts", [{ name: "Ana", checkIn: "2026-12-22", checkOut: "2026-12-24", hasCar: true }]));

  it("unchanged hash: no version, no changes, no notifications", async () => {
    const before = counts();
    const r = await check("harbor-lofts", HARBOR_V1);
    expect(r.outcome).toBe("no_change");
    expect(counts()).toEqual(before);
  });

  it("formatting-only change: a new version is stored, with zero changes and zero notifications", async () => {
    const reformatted = HARBOR_V1.replace("- Trash goes down the chute", "Trash goes down the chute")
      .replace("- Do not leave bags", "Do not leave bags")
      .replace("**$25**", "$25")
      .replace(/\n/g, "\r\n");
    const before = counts();
    const r = await check("harbor-lofts", reformatted);
    expect(r).toMatchObject({ outcome: "changed", changes: [], notified: [] });
    expect(counts()).toEqual({ ...before, versions: before.versions + 1 });
  });

  it("dry run reports the changes and the guests without writing anything", async () => {
    const before = counts();
    const r = await check("harbor-lofts", fixture("house-rules-harbor-lofts-v2.md"), PINE_V1, { dryRun: true });
    expect(r.changes).toHaveLength(4);
    expect(names(r.notified)).toEqual(["Ana"]);
    expect(counts()).toEqual(before);
    expect(db.select().from(ruleChecks).all()).toHaveLength(0);
  });
});

describe("rules check: who is notified (Harbor Lofts)", () => {
  beforeEach(() =>
    guests("harbor-lofts", [
      { name: "car-yes", checkIn: "2026-12-22", checkOut: "2026-12-24", hasCar: true, hasPet: false },
      { name: "car-unsure", checkIn: "2026-12-22", checkOut: "2026-12-24", hasCar: null, hasPet: false },
      { name: "car-no", checkIn: "2026-12-22", checkOut: "2026-12-24", hasCar: false, hasPet: false },
      { name: "ended-car-yes", checkIn: "2026-12-10", checkOut: "2026-12-14", hasCar: true, hasPet: true },
      { name: "pet-yes", checkIn: "2026-12-26", checkOut: "2026-12-30", hasCar: false, hasPet: true },
      { name: "pet-unsure", checkIn: "2026-12-21", checkOut: "2026-12-21", hasCar: false, hasPet: null },
    ]),
  );

  it("garage price: car yes or not sure with a stay that has not ended; car no and ended stays are skipped", async () => {
    const r = await check("harbor-lofts", HARBOR_V1.replace("**$18 per night**", "**$22 per night**"));
    expect(r.changes.map((c) => [c.type, c.tags])).toEqual([["modified", [{ tag: "car" }]]]);
    expect(names(r.notified)).toEqual(["car-unsure", "car-yes"]);
    expect(r.notified.find((g) => g.guestName === "car-unsure")!.reasons).toEqual(["parking changed, guest did not say (a car)"]);
    expect(Object.fromEntries(r.skipped.map((g) => [g.guestName, g.reasons]))).toEqual({
      "car-no": ["parking changed, guest has no car"],
      "ended-car-yes": ["stay ended"],
      "pet-yes": ["parking changed, guest has no car"],
      "pet-unsure": ["parking changed, guest has no car"],
    });
  });

  it("pet rule: pet yes or not sure", async () => {
    const r = await check(
      "harbor-lofts",
      HARBOR_V1.replace("documentation sent before arrival", "documentation sent at least 48 hours before arrival"),
    );
    expect(names(r.notified)).toEqual(["pet-unsure", "pet-yes"]);
  });

  it("all-stays change (quiet hours): every guest whose stay has not ended, including one checking out today", async () => {
    const r = await check("harbor-lofts", HARBOR_V1.replace("**10:00 PM to 8:00 AM**", "**11:00 PM to 8:00 AM**"));
    expect(names(r.notified)).toEqual(["car-no", "car-unsure", "car-yes", "pet-unsure", "pet-yes"]);
    expect(names(r.skipped)).toEqual(["ended-car-yes"]);
  });

  it("removed rule: notifies the guests it applied to", async () => {
    const r = await check("harbor-lofts", HARBOR_V1.replace("- A car parked in the garage without a booking is towed at the owner's expense.\n", ""));
    expect(r.changes.map((c) => c.type)).toEqual(["removed"]);
    expect(names(r.notified)).toEqual(["car-unsure", "car-yes"]);
  });

  it("two relevant changes in one version: one notification with both, quoting the stored rule text", async () => {
    const v2 = HARBOR_V1.replace("**$18 per night**", "**$22 per night**").replace("**10:00 PM to 8:00 AM**", "**11:00 PM to 8:00 AM**");
    const r = await check("harbor-lofts", v2);
    const carYes = r.notified.find((g) => g.guestName === "car-yes")!;
    const rows = db.select().from(notifications).where(eq(notifications.attemptId, carYes.attemptId)).all();
    expect(rows).toHaveLength(1);
    expect(rows[0].changeIds).toHaveLength(2);
    expect(rows[0].status).toBe("queued");
    expect(rows[0].body).toBe(
      [
        "Rules updated for your stay at Harbor Lofts.",
        "",
        "Parking:",
        "  Before: “A spot must be booked in advance and costs $18 per night; it is not included in the reservation.”",
        "  Now: “A spot must be booked in advance and costs $22 per night; it is not included in the reservation.”",
        "",
        "Noise:",
        "  Before: “Quiet hours are 10:00 PM to 8:00 AM every day.”",
        "  Now: “Quiet hours are 11:00 PM to 8:00 AM every day.”",
      ].join("\n"),
    );
    const token = db.select().from(attempts).where(eq(attempts.id, carYes.attemptId)).get()!.token;
    expect(getAttemptView(db, token).updates[0].changes.map((c) => c.section)).toEqual(["Parking", "Noise"]);
    // The car-no guest gets one message too, with the quiet-hours change only.
    const carNo = r.notified.find((g) => g.guestName === "car-no")!;
    expect(db.select().from(notifications).where(eq(notifications.attemptId, carNo.attemptId)).get()!.changeIds).toHaveLength(1);
  });

  it("running the check twice on the same version never creates a second notification", async () => {
    const v2 = fixture("house-rules-harbor-lofts-v2.md");
    const first = await check("harbor-lofts", v2);
    const after = counts();
    expect(after.notifications).toBe(first.notified.length);
    expect(await check("harbor-lofts", v2)).toMatchObject({ outcome: "no_change", notified: [] });
    expect(counts()).toEqual(after);
  });

  it("a version first fetched by generate still gets its changes and notifications from the check", async () => {
    const v2 = HARBOR_V1.replace("**$18 per night**", "**$22 per night**");
    await generateBank(db, "harbor-lofts", { generators: [mockGenerator()], verifier: noneVerifier, fetchImpl: serving(v2), log: silent });
    const r = await check("harbor-lofts", v2);
    expect(r.outcome).toBe("changed");
    expect(names(r.notified)).toEqual(["car-unsure", "car-yes"]);
  });

  it("the guest sees the update on their quiz page, and it stays visible after a retake", async () => {
    const r = await check("harbor-lofts", HARBOR_V1.replace("**$18 per night**", "**$22 per night**"));
    const ana = r.notified.find((g) => g.guestName === "car-yes")!;
    const a = db.select().from(attempts).where(eq(attempts.id, ana.attemptId)).get()!;
    const { updates } = getAttemptView(db, a.token);
    expect(updates).toHaveLength(1);
    expect(updates[0].changes).toEqual([
      expect.objectContaining({ type: "modified", section: "Parking", oldText: expect.stringContaining("$18"), newText: expect.stringContaining("$22") }),
    ]);
    await submitAttempt(db, a.token);
    const retake = retakeAttempt(db, a.token);
    expect(getAttemptView(db, retake.token).updates).toHaveLength(1);
    expect(getAttemptView(db, retake.token).stay).toMatchObject({ checkIn: "2026-12-22", hasCar: true });
  });
});

describe("rules check: calendar tags (Pine Court)", () => {
  beforeEach(() =>
    guests("pine-court", [
      { name: "tue-thu", checkIn: "2026-12-22", checkOut: "2026-12-24" }, // nights Tue, Wed; leaves Thursday
      { name: "wed-fri", checkIn: "2026-12-23", checkOut: "2026-12-25" }, // nights Wed, Thu; leaves Friday
      { name: "thu-sat", checkIn: "2026-12-24", checkOut: "2026-12-26" }, // nights Thu, Fri; leaves Saturday
      { name: "thu-sun", checkIn: "2026-12-24", checkOut: "2026-12-27" }, // nights Thu, Fri, Sat; leaves Sunday
      { name: "sat-sun", checkIn: "2026-12-26", checkOut: "2026-12-27" }, // night Sat; leaves Sunday
      { name: "sun-mon", checkIn: "2026-12-27", checkOut: "2026-12-28" }, // Sunday night, on site Monday
      { name: "ended", checkIn: "2026-12-11", checkOut: "2026-12-13" },
    ]),
  );

  it("late check-out price: only stays that check out on a Friday or Saturday (the day it can be booked)", async () => {
    const p = await check("pine-court", HARBOR_V1, PINE_V1.replace("**$50**", "**$60**"));
    expect(p.changes.map((c) => c.tags.filter((t) => t.tag === "checkout_weekday").map((t) => t.weekday))).toEqual([["friday", "saturday"]]);
    expect(names(p.notified)).toEqual(["thu-sat", "wed-fri"]);
    expect(p.notified.find((g) => g.guestName === "wed-fri")!.reasons).toEqual(["money changed, checks out on a Friday"]);
    expect(p.skipped.find((g) => g.guestName === "thu-sun")!.reasons).toEqual(["money changed, checks out on a Sunday"]);
    expect(p.skipped.find((g) => g.guestName === "tue-thu")!.reasons).toEqual(["money changed, checks out on a Thursday"]);
  });

  it("weekend nights stay a separate tag: a weekend-noise rule reaches stays with a Friday or Saturday night", async () => {
    const v2 = PINE_V1.replace("Quiet hours are **9:00 PM to 7:00 AM**.", "Quiet hours are **9:00 PM to 7:00 AM**. On Friday and Saturday nights they start at 10:00 PM.");
    const p = await check("pine-court", HARBOR_V1, v2);
    expect(p.changes.map((c) => c.tags)).toEqual([[{ tag: "weekend_stay" }]]);
    expect(names(p.notified)).toEqual(["sat-sun", "thu-sat", "thu-sun"]);
  });

  it("pool weekday: stays that include the old or the new weekday (Monday or Tuesday)", async () => {
    const p = await check("pine-court", HARBOR_V1, PINE_V1.replace("closed on Mondays", "closed on Tuesdays"));
    expect(names(p.notified)).toEqual(["sun-mon", "tue-thu"]);
    expect(names(p.skipped)).toEqual(["ended", "sat-sun", "thu-sat", "thu-sun", "wed-fri"]);
  });

  it("dog weight: pet yes or not sure (nobody said no here)", async () => {
    const p = await check("pine-court", HARBOR_V1, PINE_V1.replace("**15 kg**", "**20 kg**"));
    expect(names(p.notified)).toEqual(["sat-sun", "sun-mon", "thu-sat", "thu-sun", "tue-thu", "wed-fri"]);
  });
});

describe("relevance rule", () => {
  const stay = (s: Partial<StayProfile>): StayProfile => ({
    checkIn: "2026-12-22",
    checkOut: "2026-12-24",
    guestsCount: 2,
    hasCar: false,
    hasPet: false,
    ...s,
  });
  const carOrPet = { label: "Parking", tags: [{ tag: "car" as const }, { tag: "pet" as const }] };

  it("a change with several restrictive tags applies when ANY of them matches ([car, pet])", () => {
    expect(changeRelevance(carOrPet, stay({ hasCar: true }), TODAY).relevant).toBe(true);
    expect(changeRelevance(carOrPet, stay({ hasPet: true }), TODAY).relevant).toBe(true);
    expect(changeRelevance(carOrPet, stay({ hasPet: null }), TODAY).relevant).toBe(true);
    expect(changeRelevance(carOrPet, stay({}), TODAY)).toEqual({
      relevant: false,
      skip: "no_matching_tag",
      reasons: ["parking changed, guest has no car; guest has no pet or service animal"],
    });
  });

  it("restrictive tags win over general ones: [late_checkout, checkout_weekday friday] reaches Friday check-outs only", () => {
    const c = { label: "Money", tags: [{ tag: "late_checkout" as const }, { tag: "checkout_weekday" as const, weekday: "friday" as const }] };
    expect(changeRelevance(c, stay({}), TODAY).relevant).toBe(false); // leaves Thursday 24
    expect(changeRelevance(c, stay({ checkIn: "2026-12-22", checkOut: "2026-12-25" }), TODAY).relevant).toBe(true);
  });

  it("checkin_weekday matches the arrival day only", () => {
    const c = { label: "Arrival", tags: [{ tag: "checkin_weekday" as const, weekday: "tuesday" as const }] };
    expect(changeRelevance(c, stay({}), TODAY).reasons).toEqual(["arrival changed, checks in on a Tuesday"]);
    expect(changeRelevance(c, stay({ checkIn: "2026-12-23" }), TODAY).reasons).toEqual(["arrival changed, checks in on a Wednesday"]);
  });

  it("general tags only: every stay that has not ended", () => {
    const c = { label: "Smoking", tags: [{ tag: "smoking" as const }] };
    expect(changeRelevance(c, stay({}), TODAY).relevant).toBe(true);
    expect(changeRelevance(c, stay({ checkIn: "2026-12-01", checkOut: "2026-12-20" }), TODAY).reasons).toEqual(["stay ended"]);
  });
});

describe("stay answers", () => {
  it("are optional, three-valued, and shown back to the guest", async () => {
    await guests("harbor-lofts", [{ name: "Bo", checkIn: "2026-12-22", checkOut: "2026-12-24" }]);
    const [a] = db.select().from(attempts).all();
    expect(getAttemptView(db, a.token).stay).toMatchObject({ hasCar: null, hasPet: null });
    saveStayAnswers(db, a.token, { hasCar: false, hasPet: null });
    expect(getAttemptView(db, a.token).stay).toMatchObject({ hasCar: false, hasPet: null, checkIn: "2026-12-22" });
  });
});

describe("stale questions after a rules change", () => {
  const GARAGE_V2 = HARBOR_V1.replace("**$18 per night**", "**$22 per night**");
  const garageQuestion = () => db.select().from(questions).where(sql`${questions.sourceQuote} like '%$18 per night%'`).get()!;

  /** An in-progress attempt whose draw includes the garage question (seeded, so deterministic). */
  async function attemptWithGarage(name: string) {
    for (let seed = 1; seed < 200; seed++) {
      const a = await createAttempt(
        db,
        { buildingSlug: "harbor-lofts", guestName: name, reservationRef: `R-${name}`, checkIn: "2026-12-22", checkOut: "2026-12-24", guestsCount: 2, hasCar: true },
        seededRng(seed),
      );
      if (a.questionIds.includes(garageQuestion().id)) return a;
    }
    throw new Error("no draw includes the garage question");
  }
  const key = (id: string) => db.select().from(questions).where(eq(questions.id, id)).get()!;

  it("voids the question that quotes a changed rule, shows the new rule, and leaves it out of score and weights", async () => {
    const a = await attemptWithGarage("Ana");
    const snapshot = { questionIds: [...a.questionIds], weights: [...a.weights] };
    const r = await check("harbor-lofts", GARAGE_V2);
    expect(r.voided.filter((v) => v.attemptId === a.id).map((v) => v.questionId)).toEqual([garageQuestion().id]);

    const view = getAttemptView(db, a.token);
    const voidedQ = view.questions.find((q) => q.voided)!;
    expect(voidedQ.voided).toEqual({ section: "Parking", newText: expect.stringContaining("$22 per night") });
    expect(view.questions.filter((q) => q.voided)).toHaveLength(1);

    // Every kept question right except the first one; the voided one answered "with the new rule" (wrong under v1).
    const kept = a.questionIds.map((id, i) => ({ id, w: a.weights[i] })).filter((x) => x.id !== garageQuestion().id);
    const wrongId = kept[0].id;
    for (const id of a.questionIds) {
      const q = key(id);
      const right = q.correctIndices;
      const pick = id === garageQuestion().id || id === wrongId ? [0, 1, 2, 3].filter((i) => !right.includes(i)).slice(0, 1) : right;
      saveAnswer(db, a.token, id, pick);
    }
    const result = submitAttempt(db, a.token).result!;

    // Weighted over the 7 kept questions with their snapshot weights; the voided weight is not in the sum.
    const keptWeight = kept.reduce((sum, x) => sum + x.w, 0);
    const expected = (kept.slice(1).reduce((sum, x) => sum + x.w * 4, 0) / keptWeight / 4) * 100;
    expect(result.percent).toBeCloseTo(expected, 10);
    expect(result.perQuestion.find((p) => p.questionId === garageQuestion().id)).toMatchObject({ voided: true, missed: false });
    expect(result.perQuestion.find((p) => p.questionId === wrongId)).toMatchObject({ voided: false, missed: true });

    // The snapshot is untouched.
    const after = db.select().from(attempts).where(eq(attempts.id, a.id)).get()!;
    expect({ questionIds: after.questionIds, weights: after.weights }).toEqual(snapshot);
  });

  it("never re-grades a submitted attempt, and the database refuses a void for one", async () => {
    const a = await attemptWithGarage("Bo");
    const before = submitAttempt(db, a.token);
    const r = await check("harbor-lofts", GARAGE_V2);
    expect(r.voided.filter((v) => v.attemptId === a.id)).toEqual([]);
    const after = getAttemptView(db, a.token);
    expect(after.result).toEqual(before.result);
    expect(after.questions.every((q) => q.voided === null)).toBe(true);
    const change = db.select().from(ruleChanges).get()!;
    expect(() =>
      db.insert(questionVoids).values({ id: "v1", attemptId: a.id, questionId: garageQuestion().id, ruleChangeId: change.id }).run(),
    ).toThrow(/attempt is submitted/);
  });

  it("questions quoting unchanged rules are not voided; voids are insert-only", async () => {
    const a = await attemptWithGarage("Cy");
    await check("harbor-lofts", GARAGE_V2);
    const rows = db.select().from(questionVoids).where(eq(questionVoids.attemptId, a.id)).all();
    expect(rows.map((v) => v.questionId)).toEqual([garageQuestion().id]);
    expect(() => db.update(questionVoids).set({ questionId: "x" }).run()).toThrow(/insert-only/);
    expect(() => db.delete(questionVoids).run()).toThrow(/insert-only/);
  });

  it("regenerates the bank after a check with changes, so new attempts use the new rules", async () => {
    const r = await rulesCheck(
      db,
      "harbor-lofts",
      {
        tagAsk: null,
        fetchImpl: serving(GARAGE_V2),
        today: TODAY,
        regenerate: (slug) => generateBank(db, slug, { generators: [mockGenerator()], verifier: noneVerifier, fetchImpl: serving(GARAGE_V2), log: silent }),
      },
    );
    expect(r.bank).toMatchObject({ ruleVersionId: r.toVersionId });
    const fresh = await createAttempt(db, { buildingSlug: "harbor-lofts", guestName: "New", reservationRef: "R-new", checkIn: "2026-12-28", checkOut: "2026-12-30", guestsCount: 1 });
    expect(fresh.ruleVersionId).toBe(r.toVersionId);
    // The mock's question quoting "$18 per night" no longer grounds in the new rules, so it is not served.
    expect(fresh.questionIds.map(key).some((q) => q.sourceQuote.includes("$18"))).toBe(false);
  });
});
