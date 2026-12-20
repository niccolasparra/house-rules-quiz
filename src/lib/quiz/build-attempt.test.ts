import { describe, expect, it } from "vitest";
import { weightsFor } from "@/lib/scoring";
import { BankUnusableError, buildAttempt, seededRng, type BankQuestion } from "./build-attempt";

/** 16 questions: `multi` of them multi-answer, risk scores cycling 1..5. */
function bank(multi: number, size = 16): BankQuestion[] {
  return Array.from({ length: size }, (_, i) => ({ id: `q${i}`, multi: i < multi, riskScore: (i % 5) + 1 }));
}

describe("buildAttempt", () => {
  it("always picks 8 distinct questions with exactly 2 or 3 multi-answer", () => {
    const counts = new Set<number>();
    for (let seed = 1; seed <= 200; seed++) {
      const b = bank(9);
      const { questionIds, multiCount } = buildAttempt(b, seededRng(seed));
      const multi = questionIds.filter((id) => b.find((q) => q.id === id)!.multi).length;
      expect(questionIds).toHaveLength(8);
      expect(new Set(questionIds).size).toBe(8);
      expect([2, 3]).toContain(multi);
      expect(multi).toBe(multiCount);
      counts.add(multi);
    }
    expect(counts).toEqual(new Set([2, 3])); // both counts actually occur
  });

  it("orders questions by riskScore ascending (costliest rules weigh most)", () => {
    for (let seed = 1; seed <= 50; seed++) {
      const b = bank(6);
      const { questionIds } = buildAttempt(b, seededRng(seed));
      const risks = questionIds.map((id) => b.find((q) => q.id === id)!.riskScore);
      expect(risks).toEqual([...risks].sort((x, y) => x - y));
    }
  });

  it("returns the 1.1^i weights for 8 questions", () => {
    expect(buildAttempt(bank(4), seededRng(1)).weights).toEqual(weightsFor(8));
  });

  it("is reproducible with the same seed", () => {
    expect(buildAttempt(bank(5), seededRng(42))).toEqual(buildAttempt(bank(5), seededRng(42)));
  });

  it("uses exactly 2 when the bank has only 2 multi-answer questions", () => {
    for (let seed = 1; seed <= 20; seed++) expect(buildAttempt(bank(2), seededRng(seed)).multiCount).toBe(2);
  });

  it("uses 3 when there are only 5 single-answer questions", () => {
    expect(buildAttempt(bank(11), seededRng(3)).multiCount).toBe(3); // 11 multi, 5 single
  });

  it("refuses a bank that cannot satisfy the constraint, with a clear message", () => {
    expect(() => buildAttempt(bank(1))).toThrow(BankUnusableError); // only 1 multi
    expect(() => buildAttempt(bank(13))).toThrow(/3 single-answer/); // only 3 single
    expect(() => buildAttempt(bank(3, 7))).toThrow(BankUnusableError); // only 7 questions
  });
});
