import { APICallError } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it } from "vitest";
import harborFixture from "../../../fixtures/mock-generation/harbor-lofts.json";
import { runPipeline } from "./pipeline";
import { mockGenerator } from "./providers";
import { HARBOR_URL, fakeFetch, fixture, silent, textResult } from "./test-helpers";
import type { Candidate } from "./types";
import { validateCandidates } from "./validate";
import { llmVerifier, statusFromVerdict, verdictFromJudgment, type QuestionJudgment } from "./verifier";

const harbor = fixture("house-rules-harbor-lofts.md");
const qs = harborFixture.questions.slice(0, 3) as Candidate[];
/** What the pipeline sends the verifier for the Harbor mock fixture, in order. */
const passed = validateCandidates(harborFixture.questions, harbor).passed;

/** A judgment that agrees with the answer key. */
const agreeing = (q: Candidate): QuestionJudgment => ({
  options: q.options.map((_, i) => (q.correctIndices.includes(i) ? "true" : "false")),
  quoteEstablishes: q.correctIndices,
});
const response = (questions: readonly Candidate[], tweak: (j: QuestionJudgment, i: number) => QuestionJudgment = (j) => j) =>
  textResult(JSON.stringify({ results: questions.map((q, index) => ({ index, ...tweak(agreeing(q), index) })) }));

describe("per-option verdicts", () => {
  const single = { options: ["a", "b", "c", "d"], correctIndices: [1] };
  const multi = { options: ["a", "b", "c", "d"], correctIndices: [0, 2] };
  const j = (options: string, quoteEstablishes: number[]): QuestionJudgment => ({
    options: options.split("").map((x) => (x === "T" ? "true" : x === "F" ? "false" : "unclear")),
    quoteEstablishes,
  });

  it("supported only when every option matches the key and the quote establishes the marked ones", () => {
    expect(verdictFromJudgment(single, j("FTFF", [1]))).toEqual({ verdict: "supported", confidence: 1 });
    expect(verdictFromJudgment(multi, j("TFTF", [0, 2])).verdict).toBe("supported");
  });

  it("wrong key: marked option judged false", () => {
    const r = verdictFromJudgment(single, j("TFFF", [0]));
    expect(r.verdict).toBe("not_supported");
    expect(r.detail).toMatch(/B is marked correct but the rules say it is false/);
  });

  it("true distractor: unmarked option judged true", () => {
    const r = verdictFromJudgment(multi, j("TFTT", [0, 2]));
    expect(r.verdict).toBe("not_supported");
    expect(r.detail).toMatch(/D is marked wrong but the rules say it is true/);
  });

  it("quote from elsewhere: right answer, but the quote does not establish it", () => {
    const r = verdictFromJudgment(single, j("FTFF", []));
    expect(r.verdict).toBe("not_supported");
    expect(r.detail).toMatch(/quote does not establish B/);
  });

  it("only 'unclear' judgments → ambiguous (review); missing judgments count as unclear", () => {
    expect(verdictFromJudgment(single, j("FT?F", [1])).verdict).toBe("ambiguous");
    expect(verdictFromJudgment(single, { options: ["false", "true"], quoteEstablishes: [1] }).verdict).toBe("ambiguous");
  });
});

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
  it("never shows the answer key, compares judgments with it, and treats missing results as ambiguous", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: textResult(
        JSON.stringify({
          results: [
            { index: 0, ...agreeing(qs[0]) },
            { index: 1, ...agreeing(qs[1]), options: agreeing(qs[1]).options.map((o) => (o === "true" ? "false" : "true")) },
          ],
        }),
      ),
    });
    const { results: out, usage } = await llmVerifier([{ label: "m", provider: "google", model }], silent).verify(qs, harbor, AbortSignal.timeout(1000));
    expect(usage?.total).toBe(200);
    expect(out.map((r) => r.verdict)).toEqual(["supported", "not_supported", "ambiguous"]);
    const prompt = JSON.stringify(model.doGenerateCalls[0].prompt);
    expect(prompt).not.toMatch(/correctIndices|markedCorrect/);
  });

  it("a failing verifier sends everything to review, never to approved", async () => {
    const model = new MockLanguageModelV4({ doGenerate: textResult("garbage") });
    const out = await llmVerifier([{ label: "m", provider: "google", model }], silent).verify(qs, harbor, AbortSignal.timeout(1000));
    expect(out.unavailable).toBe(true);
    expect(out.results.every((r) => statusFromVerdict(r) === "review")).toBe(true);
  });

  it("falls back to the next model when the first one is rate limited", async () => {
    const limited = new MockLanguageModelV4({
      doGenerate: async () => {
        throw new APICallError({ message: "429", url: "https://llm.test", requestBodyValues: {}, statusCode: 429 });
      },
    });
    const ok = new MockLanguageModelV4({
      doGenerate: response(qs),
    });
    const out = await llmVerifier(
      [
        { label: "groq/x", provider: "groq", model: limited },
        { label: "google/y", provider: "google", model: ok },
      ],
      silent,
    ).verify(qs, harbor, AbortSignal.timeout(1000));
    expect(out.model).toBe("google/y");
    expect(out.results.every((r) => statusFromVerdict(r) === "approved")).toBe(true);
  });

  it("prefers a provider other than the generator's, and records independence", async () => {
    const answer = () =>
      new MockLanguageModelV4({
        doGenerate: response(qs),
      });
    const google = answer();
    const groq = answer();
    const verifier = llmVerifier(
      [
        { label: "google/g", provider: "google", model: google },
        { label: "groq/q", provider: "groq", model: groq },
      ],
      silent,
    );
    const out = await verifier.verify(qs, harbor, AbortSignal.timeout(1000), { generatorProvider: "google" });
    expect(out).toMatchObject({ model: "groq/q", independent: true });
    expect(google.doGenerateCalls).toHaveLength(0);
  });

  it("falls back to the generator's own provider when the independent one is down, and says so", async () => {
    const down = new MockLanguageModelV4({
      doGenerate: async () => {
        throw new APICallError({ message: "429", url: "https://llm.test", requestBodyValues: {}, statusCode: 429 });
      },
    });
    const same = new MockLanguageModelV4({
      doGenerate: response(qs),
    });
    const out = await llmVerifier(
      [
        { label: "google/g", provider: "google", model: same },
        { label: "groq/q", provider: "groq", model: down },
      ],
      silent,
    ).verify(qs, harbor, AbortSignal.timeout(1000), { generatorProvider: "google" });
    expect(out).toMatchObject({ model: "google/g", independent: false });
  });

  it("in the pipeline: the run records verifierIndependent", async () => {
    const groqVerifier = new MockLanguageModelV4({
      doGenerate: response(passed),
    });
    const r = await runPipeline(
      { rulesUrl: HARBOR_URL },
      {
        generators: [mockGenerator()],
        verifier: llmVerifier([{ label: "groq/q", provider: "groq", model: groqVerifier }], silent),
        fetchImpl: fakeFetch(),
        log: silent,
      },
    );
    expect(r.stats.verifierIndependent).toBe(true); // mock generated, groq verified
  });

  it("in the pipeline: an unavailable verifier does not trigger a second generation", async () => {
    let generations = 0;
    const gen = mockGenerator();
    const counting = { ...gen, generate: (req: Parameters<typeof gen.generate>[0]) => (generations++, gen.generate(req)) };
    const down = new MockLanguageModelV4({ doGenerate: textResult("garbage") });
    const r = await runPipeline(
      { rulesUrl: HARBOR_URL },
      {
        generators: [counting],
        verifier: llmVerifier([{ label: "m", provider: "google", model: down }], silent),
        fetchImpl: fakeFetch(),
        log: silent,
        findLatestBank: async () => null,
      },
    );
    expect(generations).toBe(1);
    expect(r.outcome).toBe("failed");
    expect(r.error?.message).toMatch(/Verifier unavailable/);
    expect(r.questions.filter((q) => q.status === "approved")).toHaveLength(0);
  });

  it("in the pipeline: review questions are kept out of the approved bank", async () => {
    const model = new MockLanguageModelV4({
      // The first two questions get one "unclear" option → ambiguous → review.
      doGenerate: response(passed, (j, i) => (i < 2 ? { ...j, options: ["unclear", ...j.options.slice(1)] } : j)),
    });
    const r = await runPipeline(
      { rulesUrl: HARBOR_URL },
      { generators: [mockGenerator()], verifier: llmVerifier([{ label: "m", provider: "google", model }], silent), fetchImpl: fakeFetch(), log: silent },
    );
    expect(r.questions.filter((q) => q.status === "review")).toHaveLength(2);
    expect(r.questions.filter((q) => q.status === "approved")).toHaveLength(16);
    expect(r.stats.verifier).toBe("llm");
  });
});
