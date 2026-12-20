import { describe, expect, it } from "vitest";
import {
  MAX_POINTS,
  PASS_PERCENT,
  finalScore,
  formatPercent,
  gradeAttempt,
  isPassed,
  roundPercent,
  scoreQuestion,
  toPercent,
  weightsFor,
} from "./scoring";

describe("scoreQuestion — single answer", () => {
  const q = { correctIndices: [2], multi: false };

  it("gives 4 when the one correct option is selected", () => {
    expect(scoreQuestion(q, [2])).toBe(4);
  });

  it("gives 0 when a wrong option is selected", () => {
    expect(scoreQuestion(q, [1])).toBe(0);
  });

  it("gives 0 when more than one option is selected (single accepts exactly one)", () => {
    expect(scoreQuestion(q, [2, 1])).toBe(0);
  });
});

describe("scoreQuestion — multi answer", () => {
  // 2 correct (0, 3), 2 wrong (1, 2)
  const q = { correctIndices: [0, 3], multi: true };

  it("gives 4 when exactly the correct options are selected", () => {
    expect(scoreQuestion(q, [0, 3])).toBe(4);
    expect(scoreQuestion(q, [3, 0])).toBe(4); // order does not matter
  });

  it("gives partial credit for a subset of the correct options", () => {
    // 4 * (1 - 0) / 2
    expect(scoreQuestion(q, [0])).toBe(2);
  });

  it("subtracts wrong selections (over-selection)", () => {
    // 4 * (2 - 1) / 2
    expect(scoreQuestion(q, [0, 3, 1])).toBe(2);
    // 4 * max(0, (1 - 1) / 2)
    expect(scoreQuestion(q, [0, 1])).toBe(0);
  });

  it("gives 0 when all four options are selected", () => {
    // 4 * max(0, (2 - 2) / 2)
    expect(scoreQuestion(q, [0, 1, 2, 3])).toBe(0);
  });

  it("never goes below 0", () => {
    expect(scoreQuestion(q, [1, 2])).toBe(0);
  });

  it("handles 3 correct answers with partial credit", () => {
    const q3 = { correctIndices: [0, 1, 2], multi: true };
    expect(scoreQuestion(q3, [0, 1])).toBeCloseTo(8 / 3, 10);
    // 4 * (3 - 1) / 3; with 3 correct, all four options = 3 right, 1 wrong
    expect(scoreQuestion(q3, [0, 1, 2, 3])).toBeCloseTo(8 / 3, 10);
  });

  it("ignores duplicate indices in the selection", () => {
    expect(scoreQuestion(q, [0, 0, 0])).toBe(2);
  });
});

describe("scoreQuestion — unanswered and invalid input", () => {
  it("gives 0 for an unanswered question (undefined or empty)", () => {
    expect(scoreQuestion({ correctIndices: [1], multi: false }, undefined)).toBe(0);
    expect(scoreQuestion({ correctIndices: [1], multi: false }, [])).toBe(0);
    expect(scoreQuestion({ correctIndices: [0, 1], multi: true }, [])).toBe(0);
  });

  it("throws on an option index outside 0..3", () => {
    expect(() => scoreQuestion({ correctIndices: [1], multi: false }, [4])).toThrow(RangeError);
    expect(() => scoreQuestion({ correctIndices: [1], multi: false }, [-1])).toThrow(RangeError);
  });

  it("throws on a malformed question key", () => {
    expect(() => scoreQuestion({ correctIndices: [], multi: false }, [0])).toThrow();
    expect(() => scoreQuestion({ correctIndices: [0, 1], multi: false }, [0])).toThrow();
  });
});

describe("weightsFor", () => {
  it("is a geometric sequence starting at 1.0 growing 10% (n = 5)", () => {
    const w = weightsFor(5);
    const expected = [1, 1.1, 1.21, 1.331, 1.4641];
    expect(w).toHaveLength(5);
    w.forEach((x, i) => expect(x).toBeCloseTo(expected[i], 12));
  });

  it("n = 8", () => {
    const w = weightsFor(8);
    const expected = [1, 1.1, 1.21, 1.331, 1.4641, 1.61051, 1.771561, 1.9487171];
    expect(w).toHaveLength(8);
    w.forEach((x, i) => expect(x).toBeCloseTo(expected[i], 12));
  });

  it("rejects n < 1", () => {
    expect(() => weightsFor(0)).toThrow(RangeError);
  });
});

describe("finalScore", () => {
  it("matches a hand-computed example (n = 5)", () => {
    // weights:  1      1.1    1.21   1.331   1.4641   Σw = 6.1051
    // scores:   4      0      2      4       0
    // w*s:      4      0      2.42   5.324   0        Σ  = 11.744
    // final = 11.744 / 6.1051 = 1.923637614453...
    const final = finalScore([4, 0, 2, 4, 0]);
    expect(final).toBeCloseTo(11.744 / 6.1051, 12);
    expect(final).toBeCloseTo(1.9236376, 6);
    // percent = 1.9236376 / 4 * 100 = 48.09...
    expect(formatPercent(toPercent(final))).toBe("48.1");
  });

  it("weights later questions more: same scores, different order, different result", () => {
    expect(finalScore([0, 4])).toBeGreaterThan(finalScore([4, 0]));
  });

  it("is 4 for a perfect attempt and 0 for an empty one", () => {
    expect(finalScore([4, 4, 4, 4, 4, 4, 4, 4])).toBeCloseTo(4, 12);
    expect(finalScore([0, 0, 0, 0, 0, 0, 0, 0])).toBe(0);
  });

  it("throws on an empty attempt or an out-of-range score", () => {
    expect(() => finalScore([])).toThrow(RangeError);
    expect(() => finalScore([5])).toThrow(RangeError);
    expect(() => finalScore([-1])).toThrow(RangeError);
  });
});

describe("percent and passed", () => {
  it("percent = final / 4 * 100, unrounded", () => {
    expect(toPercent(3)).toBe(75);
    expect(toPercent(1.9236376)).toBeCloseTo(48.09094, 5);
  });

  it("formats to 1 decimal", () => {
    expect(formatPercent(74.96)).toBe("75.0");
    expect(formatPercent(48.0909)).toBe("48.1");
  });

  it("passes at exactly 75", () => {
    expect(PASS_PERCENT).toBe(75);
    expect(isPassed(75)).toBe(true);
  });

  it("decides on the displayed value: 74.94 fails and shows 74.9", () => {
    expect(formatPercent(74.94)).toBe("74.9");
    expect(isPassed(74.94)).toBe(false);
  });

  it("74.95 rounds to 75.0 and passes", () => {
    expect(formatPercent(74.95)).toBe("75.0");
    expect(isPassed(74.95)).toBe(true);
  });

  it("75.00000000000001 (float noise) passes", () => {
    expect(formatPercent(75.00000000000001)).toBe("75.0");
    expect(isPassed(75.00000000000001)).toBe(true);
  });

  it("display and pass/fail never disagree around the boundary", () => {
    for (let p = 74.5; p <= 75.5; p += 0.001) {
      expect(isPassed(p)).toBe(Number(formatPercent(p)) >= 75);
    }
    expect(roundPercent(74.949999)).toBe(74.9);
  });

  it("all-3 scores land exactly on the boundary and pass", () => {
    const final = finalScore([3, 3, 3, 3, 3, 3, 3, 3]);
    expect(isPassed(toPercent(final))).toBe(true);
  });
});

describe("gradeAttempt", () => {
  it("scores each question in attempt order, unanswered = 0", () => {
    const questions = [
      { id: "a", correctIndices: [0], multi: false },
      { id: "b", correctIndices: [1, 2], multi: true },
      { id: "c", correctIndices: [3], multi: false },
    ];
    const result = gradeAttempt(questions, { a: [0], b: [1] /* c unanswered */ });

    expect(result.perQuestion.map((r) => r.score)).toEqual([4, 2, 0]);
    expect(result.perQuestion.map((r) => r.missed)).toEqual([false, true, true]);
    expect(result.weights).toEqual(weightsFor(3));
    // (1*4 + 1.1*2 + 1.21*0) / 3.31
    expect(result.finalScore).toBeCloseTo(6.2 / 3.31, 12);
    expect(result.percent).toBeCloseTo((6.2 / 3.31 / MAX_POINTS) * 100, 12);
    expect(result.passed).toBe(false);
  });
});
