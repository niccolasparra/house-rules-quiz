import { describe, expect, it } from "vitest";
import { deterministicVerdict, loadEvalCases, loadRules } from "./verifier-eval";

const cases = loadEvalCases();

describe("verifier eval set", () => {
  it("has 12 corrupted questions and clean controls across both buildings", () => {
    const corrupted = cases.filter((c) => c.corruption !== "none_control" && c.author === "assistant");
    expect(corrupted).toHaveLength(12);
    expect(new Set(corrupted.map((c) => c.building))).toEqual(new Set(["harbor", "pine"]));
    expect(cases.filter((c) => c.corruption === "none_control").length).toBeGreaterThan(0);
  });

  const pinned = cases.filter((c) => c.expectDeterministic !== undefined);
  it.each(pinned.map((c) => [c.id, c] as const))("%s: deterministic validation behaves as recorded", (_id, c) => {
    const { caught } = deterministicVerdict(c.candidate, loadRules(c.building));
    expect(caught ? "rejected" : "passed").toBe(c.expectDeterministic);
  });
});
