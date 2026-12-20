import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  extractNumericFacts,
  normalizeForMatch,
  normalizeQuote,
  splitSections,
  unsupportedFacts,
} from "./normalize";
import type { Candidate } from "./types";
import { validateCandidates } from "./validate";

const harbor = readFileSync("fixtures/house-rules-harbor-lofts.md", "utf8");
const pine = readFileSync("fixtures/house-rules-pine-court.md", "utf8");

/** A valid Harbor Lofts candidate; each test breaks one thing. */
const base: Candidate = {
  section: "Check-in and check-out",
  stem: "How much does late check-out cost?",
  options: ["$40 per hour", "$25 per hour", "Free until 1:00 PM", "$60 flat fee"],
  correctIndices: [0],
  multi: false,
  sourceQuote: "Late check-out costs **$40 per hour** and must be requested before 8:00 PM the night before.",
  riskScore: 2,
  explanation: "Late check-out is $40 per hour and must be requested by 8:00 PM the night before.",
};
const one = (c: unknown) => validateCandidates([c], harbor);

describe("normalization", () => {
  it("strips bold, bullets and headings, collapses whitespace, lowercases", () => {
    expect(normalizeForMatch("## Parking\n\n- The building has **8 parking spots**\n  in the garage.")).toBe(
      "parking the building has 8 parking spots in the garage.",
    );
  });

  it("normalizes curly quotes and dashes", () => {
    expect(normalizeForMatch("at the owner’s expense — “always”")).toBe(`at the owner's expense - "always"`);
  });

  it("matches a quote across a Markdown line wrap and bold markers", () => {
    const r = one({
      ...base,
      stem: "When is early check-in possible?",
      options: [
        "Only if the front desk confirms it in writing the same day",
        "Any time after noon",
        "If you pay an early check-in fee",
        "Never",
      ],
      // In the file this sentence wraps onto a second line inside a bullet.
      sourceQuote: "Early check-in is possible only if the front desk confirms it in writing the same day",
    });
    expect(r.rejected).toEqual([]);
    expect(r.passed).toHaveLength(1);
  });

  it("accepts a quote with curly quotes and a trailing period", () => {
    const r = one({
      ...base,
      stem: "Who pays when a car is towed from the garage?",
      options: ["The owner of the car", "The building", "Pentice", "Nobody, it is a warning"],
      sourceQuote: "A car parked in the garage without a booking is towed at the owner’s expense.",
    });
    expect(r.passed).toHaveLength(1);
  });

  it("normalizeQuote drops leading/trailing punctuation", () => {
    expect(normalizeQuote(`"Quiet hours are 10:00 PM to 8:00 AM."`)).toBe("quiet hours are 10:00 pm to 8:00 am");
  });
});

describe("sections", () => {
  it("splits Harbor Lofts by ## headings", () => {
    const titles = splitSections(harbor).map((s) => s.title);
    expect(titles).toContain("Parking");
    expect(titles).toContain("Deposits and damages");
  });

  it("treats a document without ## headings as one section", () => {
    const flat = "# Title\n\nQuiet hours are 9 PM to 7 AM. Parking costs $12 per night for a second car.";
    expect(splitSections(flat)).toHaveLength(1);
  });

  it("derives the section from where the quote sits, not from the model's label", () => {
    const r = one({ ...base, section: "Made up section" });
    expect(r.passed[0].section).toBe("Check-in and check-out");
  });
});

describe("numeric facts", () => {
  it("canonicalizes times, money, measures and number words", () => {
    expect([...extractNumericFacts("Check-in opens at **4:00 PM**")]).toEqual(["time:16:00"]);
    expect(extractNumericFacts("4 pm").has("time:16:00")).toBe(true);
    expect(extractNumericFacts("$40.00").has("money:40")).toBe(true);
    expect(extractNumericFacts("taller than 2.0 m").has("measure:2:m")).toBe(true);
    expect(extractNumericFacts("two hours before").has("measure:2:hour")).toBe(true);
  });

  it("catches a changed price, time or measure", () => {
    expect(unsupportedFacts("$45 per hour", "costs $40 per hour")).toEqual(["money:45"]);
    expect(unsupportedFacts("4:00 AM", "opens at 4:00 PM")).toEqual(["time:04:00"]);
    expect(unsupportedFacts("2.5 m", "taller than 2.0 m")).toEqual(["measure:2.5:m"]);
    expect(unsupportedFacts("$40 per hour", "costs $40 per hour")).toEqual([]);
  });

  it("lets a bare number match the same number in any form", () => {
    expect(unsupportedFacts("within 7", "released within 7 days")).toEqual([]);
  });
});

describe("validateCandidates — one rule at a time", () => {
  it("accepts the valid base candidate", () => {
    const r = one(base);
    expect(r.passed).toHaveLength(1);
    expect(r.rejected).toHaveLength(0);
  });

  it("rejects a malformed shape without throwing", () => {
    for (const bad of [null, "text", 42, {}, { ...base, options: ["a", "b", "c"] }, { ...base, riskScore: 9 }]) {
      const r = one(bad);
      expect(r.passed).toHaveLength(0);
      expect(r.rejected[0].rejectionReason).toBe("schema");
    }
  });

  it("rejects options that are equal after normalization", () => {
    const r = one({ ...base, options: ["$40 per hour", "**$40 per hour**", "Free", "$60 flat fee"] });
    expect(r.rejected[0].rejectionReason).toBe("options_not_distinct");
  });

  it("rejects 'all of the above' / 'none of the above'", () => {
    expect(one({ ...base, options: ["$40 per hour", "$25", "All of the above", "$60"] }).rejected[0].rejectionReason).toBe(
      "banned_option",
    );
    expect(one({ ...base, options: ["$40 per hour", "$25", "None of the above", "$60"] }).rejected[0].rejectionReason).toBe(
      "banned_option",
    );
  });

  it("single-answer must have exactly 1 correct index", () => {
    expect(one({ ...base, correctIndices: [0, 1] }).rejected[0].rejectionReason).toBe("correct_count");
  });

  it("multi-answer must have 2 or 3 correct indices", () => {
    const multi = {
      ...base,
      stem: "Which of these are true about late check-out?",
      options: ["It costs $40 per hour", "It must be requested before 8:00 PM the night before", "It is free", "It needs no request"],
      multi: true,
    };
    expect(one({ ...multi, correctIndices: [0] }).rejected[0].rejectionReason).toBe("correct_count");
    expect(one({ ...multi, correctIndices: [0, 1, 2, 3] }).rejected[0].rejectionReason).toBe("schema"); // max 3 in schema
    expect(one({ ...multi, correctIndices: [0, 1] }).passed).toHaveLength(1);
  });

  it("rejects a quote that is not in the document", () => {
    const r = one({ ...base, sourceQuote: "Late check-out is free for returning guests until 1:00 PM." });
    expect(r.rejected[0].rejectionReason).toBe("quote_not_in_document");
  });

  it("rejects a quote too short to ground anything", () => {
    expect(one({ ...base, sourceQuote: "$40 per hour" }).rejected[0].rejectionReason).toBe("quote_too_short");
  });

  it("rejects a correct option whose price differs from the quote", () => {
    const r = one({ ...base, options: ["$45 per hour", "$25 per hour", "Free until 1:00 PM", "$60 flat fee"] });
    expect(r.rejected[0].rejectionReason).toBe("unsupported_number");
    expect(r.rejected[0].rejectionDetail).toContain("money:45");
  });

  it("does not check numbers in distractors (they are supposed to be wrong)", () => {
    expect(one(base).passed).toHaveLength(1); // distractors contain $25, $60, 1:00 PM
  });

  it("drops near-duplicate stems, keeping the first", () => {
    const r = validateCandidates([base, { ...base, stem: "How much does a late check-out cost?" }], harbor);
    expect(r.passed).toHaveLength(1);
    expect(r.rejected[0].rejectionReason).toBe("duplicate");
  });

  it("drops duplicates of stems accepted in an earlier attempt", () => {
    const r = validateCandidates([base], harbor, ["How much does late check-out cost?"]);
    expect(r.rejected[0].rejectionReason).toBe("duplicate");
  });

  it("keeps a reason on every rejected candidate", () => {
    const r = validateCandidates([null, { ...base, sourceQuote: "nope nope nope nope nope" }, base], harbor);
    expect(r.rejected.every((q) => q.rejectionReason && q.rejectionDetail)).toBe(true);
    expect(r.passed).toHaveLength(1);
  });

  it("works on prose (Pine Court) the same way", () => {
    const r = validateCandidates(
      [
        {
          section: "x",
          stem: "What is the fee for bringing a dog?",
          options: ["$30 per stay", "$30 per night", "$50 per stay", "Dogs are free"],
          correctIndices: [0],
          multi: false,
          sourceQuote: "Dogs up to 15 kg are welcome for a $30 per stay fee",
          riskScore: 3,
          explanation: "Dogs up to 15 kg pay $30 per stay.",
        },
      ],
      pine,
    );
    expect(r.passed).toHaveLength(1);
    expect(r.passed[0].section).toBe("Pets");
  });
});
