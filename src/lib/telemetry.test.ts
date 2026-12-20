import { describe, expect, it } from "vitest";
import { parseEnv } from "./env";
import { initTelemetry } from "./telemetry";

describe("telemetry", () => {
  it("is off (null, nothing registered) when the Langfuse keys are missing", () => {
    const state = globalThis as unknown as { __briefedTracing?: unknown };
    delete state.__briefedTracing;
    expect(initTelemetry(parseEnv({ LANGFUSE_PUBLIC_KEY: "pk-only" }))).toBeNull();
    expect(state.__briefedTracing).toBeNull();
    delete state.__briefedTracing;
  });
});
