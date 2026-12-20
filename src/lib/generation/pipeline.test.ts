import { APICallError } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it } from "vitest";
import harborFixture from "../../../fixtures/mock-generation/harbor-lofts.json";
import { fetchRules } from "./fetch-rules";
import { runPipeline, type BankRef, type PipelineDeps } from "./pipeline";
import { aiSdkGenerator, mockGenerator, salvageCandidates } from "./providers";
import { HARBOR_URL, PINE_URL, fakeFetch, silent, textResult } from "./test-helpers";
import { noneVerifier } from "./verifier";

const deps = (overrides: Partial<PipelineDeps> = {}): PipelineDeps => ({
  generators: [mockGenerator()],
  verifier: noneVerifier,
  fetchImpl: fakeFetch(),
  log: silent,
  ...overrides,
});

const approved = (r: Awaited<ReturnType<typeof runPipeline>>) => r.questions.filter((q) => q.status === "approved");

/** A generator that never answers: it only rejects when its signal aborts. */
const hangingGenerator = () =>
  mockGenerator(
    ({ signal }) =>
      new Promise((_, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      }),
    "hangs",
  );

const downGenerator = (status = 503) =>
  mockGenerator(() => {
    throw new APICallError({ message: `HTTP ${status}`, url: "https://llm.test", requestBodyValues: {}, statusCode: status });
  }, `down-${status}`);

const OLD_BANK: BankRef = { ruleVersionId: "rv_old", contentHash: "old", approvedCount: 16 };

describe("pipeline — happy path with the mock provider", () => {
  it("Harbor Lofts (bullets): 16 approved, broken candidates rejected with reasons", async () => {
    const r = await runPipeline({ rulesUrl: HARBOR_URL }, deps());
    expect(r.outcome).toBe("done");
    expect(approved(r)).toHaveLength(16);
    expect(approved(r).filter((q) => q.candidate!.multi).length).toBeGreaterThanOrEqual(4);
    expect(r.stats.rejectedByReason).toEqual({
      unsupported_number: 1,
      quote_not_in_document: 1,
      banned_option: 1,
      bank_full: 3,
    });
    expect(r.trace.map((t) => t.state)).toEqual(["FETCH", "PARSE", "GENERATE", "VALIDATE", "VERIFY", "DONE"]);
    expect(r.rules?.contentHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("Pine Court (prose): same code, no changes", async () => {
    const r = await runPipeline({ rulesUrl: PINE_URL }, deps());
    expect(r.outcome).toBe("done");
    expect(approved(r)).toHaveLength(16);
    expect(r.stats.rejectedByReason.duplicate).toBe(1);
    expect(r.sections).toContain("Cars");
  });

  it("the bank spreads across sections", async () => {
    const r = await runPipeline({ rulesUrl: HARBOR_URL }, deps());
    const sections = new Set(approved(r).map((q) => q.candidate!.section));
    expect(sections.size).toBeGreaterThanOrEqual(7);
  });
});

describe("pipeline — malformed output", () => {
  it("malformed JSON does not crash; generation is retried once and succeeds", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: [textResult("Sure! Here are your questions: {\"questions\": [ {oops"), textResult(JSON.stringify(harborFixture))],
    });
    const r = await runPipeline({ rulesUrl: HARBOR_URL }, deps({ generators: [aiSdkGenerator("groq", "mock-model", model)] }));
    expect(r.outcome).toBe("done");
    expect(r.stats.generateAttempts).toBe(2);
    expect(r.stats.providerCalls.map((c) => c.failure ?? "ok")).toEqual(["malformed", "ok"]);
    expect(approved(r)).toHaveLength(16);
  });

  it("malformed twice → fallback bank, never a crash", async () => {
    const model = new MockLanguageModelV4({ doGenerate: [textResult("not json"), textResult("still not json")] });
    const r = await runPipeline(
      { rulesUrl: HARBOR_URL },
      deps({ generators: [aiSdkGenerator("groq", "m", model)], findLatestBank: async () => OLD_BANK }),
    );
    expect(r.outcome).toBe("fallback");
    expect(r.fallbackBank).toEqual(OLD_BANK);
  });

  it("salvages JSON wrapped in prose and code fences", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: textResult("Here you go:\n```json\n" + JSON.stringify(harborFixture) + "\n```\nHope it helps!"),
    });
    const r = await runPipeline({ rulesUrl: HARBOR_URL }, deps({ generators: [aiSdkGenerator("groq", "m", model)] }));
    expect(r.outcome).toBe("done");
    expect(r.stats.providerCalls[0]).toMatchObject({ ok: true });
    expect(r.stats.generationTokens.total).toBe(200); // usage from the mock response is recorded
    expect(r.stats.providerCalls[0].finishReason).toBe("stop");
  });

  it("sends an explicit output token budget to the provider", async () => {
    const model = new MockLanguageModelV4({ doGenerate: textResult(JSON.stringify(harborFixture)) });
    await runPipeline({ rulesUrl: HARBOR_URL }, deps({ generators: [aiSdkGenerator("groq", "m", model)] }));
    expect(model.doGenerateCalls[0].maxOutputTokens).toBe(6000);
  });

  it("individually malformed candidates are rejected, the rest survive", async () => {
    const mixed = [...harborFixture.questions, null, { stem: 42 }, { ...harborFixture.questions[0], options: ["a"] }];
    const r = await runPipeline(
      { rulesUrl: HARBOR_URL },
      deps({ generators: [mockGenerator(() => ({ candidates: mixed, salvaged: false }))] }),
    );
    expect(r.outcome).toBe("done");
    expect(r.stats.rejectedByReason.schema).toBe(3);
  });

  it("salvageCandidates returns null on garbage", () => {
    expect(salvageCandidates("no json here")).toBeNull();
    expect(salvageCandidates(undefined)).toBeNull();
    expect(salvageCandidates('[{"a":1}]')).toEqual([{ a: 1 }]);
  });
});

describe("pipeline — provider fallback", () => {
  it("primary times out → secondary answers", async () => {
    const r = await runPipeline(
      { rulesUrl: HARBOR_URL },
      deps({ generators: [hangingGenerator(), mockGenerator()], timeouts: { generateMs: 50 } }),
    );
    expect(r.outcome).toBe("done");
    expect(r.stats.providerCalls.map((c) => c.failure ?? "ok")).toEqual(["timeout", "ok"]);
    expect(r.stats.provider).toBe("mock");
  });

  it("primary 429 (real AI SDK error path) → secondary answers", async () => {
    const limited = new MockLanguageModelV4({
      doGenerate: async () => {
        throw new APICallError({ message: "Rate limit", url: "https://llm.test", requestBodyValues: {}, statusCode: 429 });
      },
    });
    const r = await runPipeline(
      { rulesUrl: HARBOR_URL },
      deps({ generators: [aiSdkGenerator("groq", "limited", limited), mockGenerator()] }),
    );
    expect(r.outcome).toBe("done");
    expect(r.stats.providerCalls[0]).toMatchObject({ ok: false, failure: "rate_limit", provider: "groq" });
  });

  it("both providers down → latest approved bank (fallback), logged", async () => {
    const logs: string[] = [];
    const r = await runPipeline(
      { rulesUrl: HARBOR_URL },
      deps({
        generators: [downGenerator(503), hangingGenerator()],
        timeouts: { generateMs: 50 },
        findLatestBank: async () => OLD_BANK,
        log: (m) => logs.push(m),
      }),
    );
    expect(r.outcome).toBe("fallback");
    expect(r.fallbackBank).toEqual(OLD_BANK);
    expect(r.warning).toMatch(/All providers failed/);
    expect(approved(r)).toHaveLength(0); // never serve anything unvalidated
    expect(logs.some((l) => l.includes("FALLBACK"))).toBe(true);
  });

  it("both providers down and no bank → FAILED / NO_BANK (the API maps this to 503)", async () => {
    const r = await runPipeline(
      { rulesUrl: HARBOR_URL },
      deps({ generators: [downGenerator(500), downGenerator(429)], findLatestBank: async () => null }),
    );
    expect(r.outcome).toBe("failed");
    expect(r.error?.code).toBe("NO_BANK");
    expect(r.stats.providerCalls.map((c) => c.failure)).toEqual(["http_error", "rate_limit"]);
  });

  it("too few valid questions twice → fallback with the reason", async () => {
    const few = harborFixture.questions.slice(0, 5);
    const r = await runPipeline(
      { rulesUrl: HARBOR_URL },
      deps({
        generators: [mockGenerator(() => ({ candidates: structuredClone(few), salvaged: false }))],
        findLatestBank: async () => OLD_BANK,
      }),
    );
    expect(r.outcome).toBe("fallback");
    expect(r.stats.generateAttempts).toBe(2);
    expect(r.warning).toMatch(/Only 5 approved/);
  });

  it("8 to 15 approved → done with a warning", async () => {
    const ten = harborFixture.questions.slice(0, 10);
    const r = await runPipeline(
      { rulesUrl: HARBOR_URL },
      deps({ generators: [mockGenerator(() => ({ candidates: structuredClone(ten), salvaged: false }))] }),
    );
    expect(r.outcome).toBe("done_with_warning");
    expect(approved(r)).toHaveLength(10);
  });

  it("the retry prompt carries the rejection reasons", async () => {
    const feedbacks: (string | undefined)[] = [];
    await runPipeline(
      { rulesUrl: HARBOR_URL },
      deps({
        generators: [
          mockGenerator(({ feedback }) => {
            feedbacks.push(feedback);
            return { candidates: structuredClone(harborFixture.questions.slice(18)), salvaged: false };
          }),
        ],
      }),
    );
    expect(feedbacks[0]).toBeUndefined();
    expect(feedbacks[1]).toMatch(/unsupported_number|quote_not_in_document|banned_option/);
  });
});

describe("pipeline — bank reuse and fetch", () => {
  it("same content hash → reuse the bank, no LLM call", async () => {
    let calls = 0;
    const counting = mockGenerator(() => {
      calls++;
      return { candidates: [], salvaged: false };
    });
    const r = await runPipeline(
      { rulesUrl: HARBOR_URL },
      deps({ generators: [counting], findBankByHash: async (hash) => ({ ...OLD_BANK, contentHash: hash }) }),
    );
    expect(r.outcome).toBe("reused");
    expect(calls).toBe(0);
  });

  it("force=true regenerates even when the hash is known", async () => {
    const r = await runPipeline(
      { rulesUrl: HARBOR_URL, force: true },
      deps({ findBankByHash: async () => OLD_BANK }),
    );
    expect(r.outcome).toBe("done");
  });

  it("a bad rules URL fails clearly and never calls the LLM", async () => {
    const f = fakeFetch({
      "https://rules.test/html": { body: "<!DOCTYPE html><html>" + "x".repeat(300), contentType: "text/html" },
      "https://rules.test/tiny": { body: "# Rules\nBe nice." },
      "https://rules.test/500": { body: "x".repeat(300), status: 500 },
    });
    for (const [url, code] of [
      ["https://rules.test/html", "NOT_MARKDOWN"],
      ["https://rules.test/tiny", "TOO_SMALL"],
      ["https://rules.test/500", "HTTP_STATUS"],
      ["https://rules.test/missing", "HTTP_STATUS"],
      ["ftp://rules.test/x", "INVALID_URL"],
    ]) {
      const r = await runPipeline({ rulesUrl: url }, deps({ fetchImpl: f }));
      expect(r.outcome).toBe("failed");
      expect(r.error?.code).toBe("FETCH_FAILED");
      expect(r.error?.message).toContain(code);
      expect(r.stats.providerCalls).toHaveLength(0);
    }
  });

  it("fetch rejects bodies over 200 KB and times out after its limit", async () => {
    const big = fakeFetch({ "https://rules.test/big": { body: "a".repeat(201 * 1024) } });
    await expect(fetchRules("https://rules.test/big", { fetchImpl: big })).rejects.toMatchObject({ code: "TOO_LARGE" });

    const slow = ((_url: string, init?: RequestInit) =>
      new Promise((_, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason)))) as typeof fetch;
    await expect(fetchRules(HARBOR_URL, { fetchImpl: slow, timeoutMs: 30 })).rejects.toMatchObject({ code: "TIMEOUT" });
  });
});
