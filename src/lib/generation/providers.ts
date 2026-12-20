import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createGroq } from "@ai-sdk/groq";
import { APICallError, NoObjectGeneratedError, Output, RetryError, generateText, type LanguageModel } from "ai";
import { z } from "zod";
import harborFixture from "../../../fixtures/mock-generation/harbor-lofts.json";
import pineFixture from "../../../fixtures/mock-generation/pine-court.json";
import type { Env, ProviderName } from "../env";
import { GENERATION_SYSTEM, generationPrompt } from "./prompt";
import { tokensFrom, type TokenCounts } from "./types";

export const GENERATE_TIMEOUT_MS = 30_000;
/**
 * Explicit output budget for 20 candidates. Largest output seen live: ~4.3K tokens (Gemini).
 * Groq's free tier counts input (~1.5K) + max tokens against 8K tokens/minute, so the budget
 * must stay below ~6.5K or every Groq call is refused up front.
 */
export const GENERATE_MAX_OUTPUT_TOKENS = 6_000;

export type GenerateRequest = { markdown: string; feedback?: string; signal: AbortSignal };
/** Raw, unvalidated candidates. `salvaged` = recovered from text the SDK could not parse. */
export type GenerateResponse = {
  candidates: unknown[];
  salvaged: boolean;
  usage?: TokenCounts;
  /** "length" means the output hit maxOutputTokens and was cut off. */
  finishReason?: string;
};

/** One provider + model. The pipeline tries a list of these in order. */
export interface CandidateGenerator {
  readonly provider: ProviderName;
  readonly model: string;
  generate(req: GenerateRequest): Promise<GenerateResponse>;
  /** The AI SDK model, when there is one (used by the llm verifier). */
  readonly languageModel?: LanguageModel;
  readonly providerOptions?: Record<string, Record<string, string | number | boolean>>;
}

export type ProviderFailureKind = "timeout" | "rate_limit" | "http_error" | "malformed" | "network" | "unknown";

export class ProviderCallError extends Error {
  constructor(
    readonly kind: ProviderFailureKind,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "ProviderCallError";
  }
}

/**
 * Schema sent to the provider: shape only, no numeric bounds, so strict
 * structured-output modes accept it. The real rules live in validate.ts.
 */
const providerSchema = z.object({
  questions: z.array(
    z.object({
      section: z.string(),
      stem: z.string(),
      options: z.array(z.string()),
      correctIndices: z.array(z.number().int()),
      multi: z.boolean(),
      sourceQuote: z.string(),
      riskScore: z.number().int(),
      explanation: z.string(),
    }),
  ),
});

/** Pull a `questions` array out of loose model text: code fences, prose around the JSON, a bare array. */
export function salvageCandidates(text: string | undefined): unknown[] | null {
  if (!text) return null;
  const unfenced = text.replace(/```(?:json)?/gi, "");
  const attempts = [unfenced.trim()];
  const firstBrace = unfenced.indexOf("{");
  const lastBrace = unfenced.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) attempts.push(unfenced.slice(firstBrace, lastBrace + 1));
  const firstBracket = unfenced.indexOf("[");
  const lastBracket = unfenced.lastIndexOf("]");
  if (firstBracket >= 0 && lastBracket > firstBracket) attempts.push(unfenced.slice(firstBracket, lastBracket + 1));

  for (const candidate of attempts) {
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (Array.isArray(parsed)) return parsed;
      if (parsed && typeof parsed === "object" && Array.isArray((parsed as { questions?: unknown }).questions)) {
        return (parsed as { questions: unknown[] }).questions;
      }
    } catch {
      // try the next slice
    }
  }
  return null;
}

/** Map any thrown value to a ProviderCallError with a kind the pipeline can act on. */
export function classifyError(err: unknown, signal?: AbortSignal): ProviderCallError {
  if (err instanceof ProviderCallError) return err;
  const inner = RetryError.isInstance(err) ? err.lastError : err;
  if (signal?.aborted || (inner instanceof Error && (inner.name === "TimeoutError" || inner.name === "AbortError"))) {
    return new ProviderCallError("timeout", "Provider call timed out");
  }
  if (APICallError.isInstance(inner)) {
    const status = inner.statusCode;
    if (status === 429) return new ProviderCallError("rate_limit", "Provider rate limit (HTTP 429)", 429);
    return new ProviderCallError("http_error", `Provider returned HTTP ${status ?? "?"}: ${inner.message}`, status);
  }
  if (NoObjectGeneratedError.isInstance(inner)) {
    return new ProviderCallError("malformed", `Model output could not be parsed: ${inner.message}`);
  }
  if (inner instanceof TypeError) return new ProviderCallError("network", `Network error: ${inner.message}`);
  return new ProviderCallError("unknown", inner instanceof Error ? inner.message : String(inner));
}

/** Any AI SDK language model as a CandidateGenerator. */
export function aiSdkGenerator(
  provider: ProviderName,
  model: string,
  languageModel: LanguageModel,
  providerOptions?: Record<string, Record<string, string | number | boolean>>,
): CandidateGenerator {
  return {
    provider,
    model,
    languageModel,
    providerOptions,
    async generate({ markdown, feedback, signal }) {
      try {
        const result = await generateText({
          model: languageModel,
          system: GENERATION_SYSTEM,
          prompt: generationPrompt(markdown, feedback),
          output: Output.object({ schema: providerSchema }),
          abortSignal: signal,
          maxRetries: 0, // fallback is ours: a 429 should move on, not wait
          telemetry: { functionId: `briefed.generate.${provider}` },
          maxOutputTokens: GENERATE_MAX_OUTPUT_TOKENS,
          temperature: 0.4,
          providerOptions,
        });
        return {
          candidates: result.output.questions,
          salvaged: false,
          usage: tokensFrom(result.usage),
          finishReason: result.finishReason,
        };
      } catch (err) {
        if (NoObjectGeneratedError.isInstance(err)) {
          const salvaged = salvageCandidates(err.text);
          if (salvaged) {
            return { candidates: salvaged, salvaged: true, usage: tokensFrom(err.usage), finishReason: err.finishReason };
          }
        }
        throw classifyError(err, signal);
      }
    },
  };
}

// ---------- mock ----------

const MOCK_FIXTURES: { match: RegExp; questions: unknown[] }[] = [
  { match: /harbor lofts/i, questions: harborFixture.questions },
  { match: /pine court/i, questions: pineFixture.questions },
];

/**
 * Offline provider. Returns a hand-written fixture for the building named in the
 * document (17-19 valid candidates plus deliberately broken ones), or an empty
 * list for an unknown document. `behavior` overrides it in tests.
 */
export function mockGenerator(
  behavior?: (req: GenerateRequest) => Promise<GenerateResponse> | GenerateResponse,
  name = "mock-fixture",
): CandidateGenerator {
  return {
    provider: "mock",
    model: name,
    async generate(req) {
      if (behavior) return behavior(req);
      const fixture = MOCK_FIXTURES.find((f) => f.match.test(req.markdown.slice(0, 300)));
      return { candidates: structuredClone(fixture?.questions ?? []), salvaged: false };
    },
  };
}

// ---------- from env ----------

function generatorFor(provider: ProviderName, model: string | undefined, env: Env): CandidateGenerator {
  switch (provider) {
    case "mock":
      return mockGenerator();
    case "groq": {
      const m = model as string;
      // gpt-oss models reason; low effort keeps the call inside free-tier token limits.
      const opts = /gpt-oss/.test(m) ? { groq: { reasoningEffort: "low" } } : undefined;
      return aiSdkGenerator("groq", m, createGroq({ apiKey: env.GROQ_API_KEY })(m), opts);
    }
    case "google": {
      const m = model as string;
      return aiSdkGenerator("google", m, createGoogleGenerativeAI({ apiKey: env.GOOGLE_GENERATIVE_AI_API_KEY })(m));
    }
    case "anthropic": {
      const m = model as string;
      return aiSdkGenerator("anthropic", m, createAnthropic({ apiKey: env.ANTHROPIC_API_KEY })(m));
    }
  }
}

/** Primary, then fallback (if configured). env.ts already guarantees model + key exist. */
export function generatorsFromEnv(env: Env): CandidateGenerator[] {
  const chain = [generatorFor(env.LLM_PROVIDER, env.LLM_MODEL, env)];
  if (env.LLM_FALLBACK_PROVIDER) {
    chain.push(generatorFor(env.LLM_FALLBACK_PROVIDER, env.LLM_FALLBACK_MODEL, env));
  }
  return chain;
}
