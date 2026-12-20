import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it } from "vitest";
import harborFixture from "../../../fixtures/mock-generation/harbor-lofts.json";
import { runPipeline } from "./pipeline";
import { mockGenerator } from "./providers";
import { HARBOR_URL, fakeFetch, fixture, silent, textResult } from "./test-helpers";
import type { Candidate } from "./types";
import { llmVerifier, statusFromVerdict } from "./verifier";

const harbor = fixture("house-rules-harbor-lofts.md");
const qs = harborFixture.questions.slice(0, 3) as Candidate[];

describe("statusFromVerdict thresholds", () => {
  it.each([
    [{ verdict: "supported", confidence: 0.95 }, "approved"],
    [{ verdict: "supported", confidence: 0.9 }, "approved"],
    [{ verdict: "supported", confidence: 0.89 }, "review"],
    [{ verdict: "supported", confidence: 0.6 }, "review"],
    [{ verdict: "supported", confidence: 0.59 }, "rejected"],
    [{ verdict: "ambiguous", confidence: 0.99 }, "review"],
    [{ verdict: "ambiguous", confidence: 0.1 }, "review"],
    [{ verdict: "not_supported", confidence: 0.99 }, "rejected"],
  ] as const)("%o → %s", (result, status) => {
    expect(statusFromVerdict(result)).toBe(status);
  });
});

describe("llm verifier", () => {
  it("maps results by index and treats missing ones as ambiguous", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: textResult(
        JSON.stringify({
          results: [
            { index: 0, verdict: "supported", confidence: 0.97 },
            { index: 1, verdict: "not_supported", confidence: 0.8 },
          ],
        }),
      ),
    });
    const out = await llmVerifier(model, silent).verify(qs, harbor, AbortSignal.timeout(1000));
    expect(out).toEqual([
      { verdict: "supported", confidence: 0.97 },
      { verdict: "not_supported", confidence: 0.8 },
      { verdict: "ambiguous", confidence: 0 },
    ]);
  });

  it("a failing verifier sends everything to review, never to approved", async () => {
    const model = new MockLanguageModelV4({ doGenerate: textResult("garbage") });
    const out = await llmVerifier(model, silent).verify(qs, harbor, AbortSignal.timeout(1000));
    expect(out.every((r) => statusFromVerdict(r) === "review")).toBe(true);
  });

  it("in the pipeline: review questions are kept out of the approved bank", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: textResult(
        JSON.stringify({
          results: Array.from({ length: 19 }, (_, index) => ({
            index,
            verdict: index < 2 ? "ambiguous" : "supported",
            confidence: 0.95,
          })),
        }),
      ),
    });
    const r = await runPipeline(
      { rulesUrl: HARBOR_URL },
      { generators: [mockGenerator()], verifier: llmVerifier(model, silent), fetchImpl: fakeFetch(), log: silent },
    );
    expect(r.questions.filter((q) => q.status === "review")).toHaveLength(2);
    expect(r.questions.filter((q) => q.status === "approved")).toHaveLength(16);
    expect(r.stats.verifier).toBe("llm");
  });
});
