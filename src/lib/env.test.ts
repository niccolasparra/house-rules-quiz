import { describe, expect, it } from "vitest";
import { maskSecret, parseEnv } from "./env";

describe("parseEnv", () => {
  it("runs with no keys at all: mock provider is the default", () => {
    const env = parseEnv({});
    expect(env.LLM_PROVIDER).toBe("mock");
    expect(env.VERIFIER).toBe("none");
    expect(env.DATABASE_PATH).toBe("./data/briefed.db");
  });

  it("treats empty strings from .env as unset", () => {
    const env = parseEnv({ LLM_PROVIDER: "mock", LLM_FALLBACK_PROVIDER: "", GROQ_API_KEY: "" });
    expect(env.LLM_FALLBACK_PROVIDER).toBeUndefined();
    expect(env.GROQ_API_KEY).toBeUndefined();
  });

  it("requires a model and a key for a real provider", () => {
    expect(() => parseEnv({ LLM_PROVIDER: "groq" })).toThrow(/LLM_MODEL[\s\S]*GROQ_API_KEY/);
    expect(() =>
      parseEnv({ LLM_PROVIDER: "groq", LLM_MODEL: "some-model", GROQ_API_KEY: "gsk_x" }),
    ).not.toThrow();
  });

  it("validates the fallback provider the same way", () => {
    expect(() => parseEnv({ LLM_FALLBACK_PROVIDER: "google" })).toThrow(
      /GOOGLE_GENERATIVE_AI_API_KEY/,
    );
  });

  it("rejects an unknown provider", () => {
    expect(() => parseEnv({ LLM_PROVIDER: "openai" })).toThrow(/LLM_PROVIDER/);
  });
});

describe("maskSecret", () => {
  it("shows at most the prefix and the last 4 characters", () => {
    expect(maskSecret("gsk_abcdefghijkl1234")).toBe("gsk_…1234");
    expect(maskSecret("AIzaSyabcdefgh5678")).toBe("…5678");
    expect(maskSecret("short")).toBe("••••");
    expect(maskSecret(undefined)).toBeNull();
  });
});
