import { describe, expect, it } from "vitest";
import harborFixture from "../../../fixtures/mock-generation/harbor-lofts.json";
import { JEV_ENDPOINT, JEV_MODEL, judgmentFromProbabilities, jevVerifier } from "./jev";
import { fixture, silent } from "./test-helpers";
import type { Candidate } from "./types";
import type { Verifier } from "./verifier";

const harbor = fixture("house-rules-harbor-lofts.md");
const qs = harborFixture.questions.slice(0, 3) as Candidate[];

/** Fake OpenRouter Decisions API that answers from the answer key, optionally flipping one option. */
function fakeOpenRouter(opts: { flip?: { question: number; option: number }; fail?: number } = {}) {
  const calls: { url: string; body: { model: string; state: string; questions: Record<string, { instructions: string }> } }[] = [];
  const impl: typeof fetch = async (url, init) => {
    const body = JSON.parse(String(init?.body));
    calls.push({ url: String(url), body });
    if (opts.fail) return new Response(JSON.stringify({ error: { code: opts.fail, message: "upstream" } }), { status: opts.fail });
    const ids = Object.keys(body.questions);
    const isQuote = ids[0].startsWith("quote");
    const qi = qs.findIndex((q) => body.questions[ids[0]].instructions.includes(q.stem));
    const q = qs[qi];
    const answers: Record<string, { type: "noul"; noul: number }> = {};
    q.options.forEach((_, i) => {
      let correct = q.correctIndices.includes(i);
      if (!isQuote && opts.flip?.question === qi && opts.flip.option === i) correct = !correct;
      answers[`${isQuote ? "quote" : "opt"}${i}`] = { type: "noul", noul: correct ? 0.97 : 0.02 };
    });
    return Response.json({ model: "typesafe/jev-1.13-20260917", answers, usage: { input_tokens: 900, output_tokens: 40, cost: 0.00002 } });
  };
  return { impl, calls };
}

const fallback: Verifier = {
  name: "llm",
  async verify(questions) {
    return { results: questions.map(() => ({ verdict: "supported" as const, confidence: 1 })), model: "groq/fallback" };
  },
};

describe("Jev verifier", () => {
  it("thresholds probabilities into judgments", () => {
    expect(judgmentFromProbabilities([0.97, 0.5, 0.2, 0.7], [0.9, 0.1, 0.4, 0.6])).toEqual({
      options: ["true", "unclear", "false", "true"],
      quoteEstablishes: [0, 3],
    });
  });

  it("two requests per question (rules / quote alone), pinned model, 4 noul each, no answer key sent", async () => {
    const api = fakeOpenRouter();
    const out = await jevVerifier({ apiKey: "k", fallback, fetchImpl: api.impl, log: silent }).verify(qs, harbor, AbortSignal.timeout(1000));
    expect(api.calls).toHaveLength(6);
    expect(api.calls.every((c) => c.url === JEV_ENDPOINT && c.body.model === JEV_MODEL)).toBe(true);
    const rulesCall = api.calls.find((c) => c.body.state === harbor)!;
    const quoteCall = api.calls.find((c) => c.body.state === qs[0].sourceQuote)!;
    expect(Object.keys(rulesCall.body.questions)).toEqual(["opt0", "opt1", "opt2", "opt3"]);
    expect(Object.keys(quoteCall.body.questions)).toEqual(["quote0", "quote1", "quote2", "quote3"]);
    expect(JSON.stringify(api.calls)).not.toMatch(/correctIndices|markedCorrect/);
    expect(out.results.map((r) => r.verdict)).toEqual(["supported", "supported", "supported"]);
    expect(out.model).toBe("openrouter/typesafe/jev-1.13-20260917");
    expect(out.costUsd).toBeCloseTo(0.00012);
    expect(out.jev?.perQuestion[0].optionTrue).toHaveLength(4);
  });

  it("a flipped option becomes not_supported with the reason", async () => {
    const api = fakeOpenRouter({ flip: { question: 1, option: qs[1].correctIndices[0] } });
    const out = await jevVerifier({ apiKey: "k", fallback, fetchImpl: api.impl, log: silent }).verify(qs, harbor, AbortSignal.timeout(1000));
    expect(out.results[1].verdict).toBe("not_supported");
    expect(out.results[1].detail).toMatch(/marked correct but the rules say it is false/);
  });

  it("on an HTTP error the whole batch goes to the fallback verifier, and that is recorded", async () => {
    const api = fakeOpenRouter({ fail: 502 });
    const out = await jevVerifier({ apiKey: "k", fallback, fetchImpl: api.impl, log: silent }).verify(qs, harbor, AbortSignal.timeout(1000));
    expect(out.model).toBe("groq/fallback");
    expect(out.fallbackFrom).toMatch(/^jev: HTTP 502/);
  });

  it("on a timeout too", async () => {
    const hang: typeof fetch = (_url, init) =>
      new Promise((_, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted"))));
    const out = await jevVerifier({ apiKey: "k", fallback, fetchImpl: hang, log: silent }).verify(qs, harbor, AbortSignal.timeout(50));
    expect(out.fallbackFrom).toMatch(/^jev:/);
  });
});
