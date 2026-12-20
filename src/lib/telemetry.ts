/**
 * Langfuse tracing for every AI SDK call (generation and the llm verifier), via OpenTelemetry:
 * the AI SDK's OpenTelemetry integration emits GenAI spans and Langfuse's span processor exports them.
 * Off unless both LANGFUSE_PUBLIC_KEY and LANGFUSE_SECRET_KEY are set. Jev (plain HTTP) is not traced.
 */
import { OpenTelemetry } from "@ai-sdk/otel";
import { LangfuseSpanProcessor } from "@langfuse/otel";
import { NodeTracerProvider } from "@opentelemetry/sdk-trace-node";
import { registerTelemetry } from "ai";
import type { Env } from "@/lib/env";

export type Tracing = { flush(): Promise<void> } | null;

const state = globalThis as unknown as { __briefedTracing?: Tracing };

/** Idempotent: the Next dev server can call it more than once. */
export function initTelemetry(env: Env): Tracing {
  if (state.__briefedTracing !== undefined) return state.__briefedTracing;
  if (!env.LANGFUSE_PUBLIC_KEY || !env.LANGFUSE_SECRET_KEY) {
    state.__briefedTracing = null;
    return null;
  }
  const processor = new LangfuseSpanProcessor({
    publicKey: env.LANGFUSE_PUBLIC_KEY,
    secretKey: env.LANGFUSE_SECRET_KEY,
    baseUrl: env.LANGFUSE_BASE_URL,
    environment: process.env.NODE_ENV ?? "development",
  });
  new NodeTracerProvider({ spanProcessors: [processor] }).register();
  registerTelemetry(new OpenTelemetry());
  const tracing = { flush: () => processor.forceFlush() };
  state.__briefedTracing = tracing;
  return tracing;
}
