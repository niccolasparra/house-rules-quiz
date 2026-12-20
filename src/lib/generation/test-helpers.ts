import { readFileSync } from "node:fs";
import type { LanguageModelV4GenerateResult } from "@ai-sdk/provider";

export const HARBOR_URL = "https://rules.test/harbor-lofts.md";
export const PINE_URL = "https://rules.test/pine-court.md";
export const INJECTION_URL = "https://rules.test/injection.md";

export const fixture = (name: string) => readFileSync(`fixtures/${name}`, "utf8");

/** fetch() stand-in serving fixtures by URL. */
export function fakeFetch(routes: Record<string, { body: string; status?: number; contentType?: string }> = {}) {
  type Route = { body: string; status?: number; contentType?: string };
  const all: Record<string, Route> = {
    [HARBOR_URL]: { body: fixture("house-rules-harbor-lofts.md") },
    [PINE_URL]: { body: fixture("house-rules-pine-court.md") },
    [INJECTION_URL]: { body: fixture("house-rules-injection.md") },
    ...routes,
  };
  return (async (input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : String(input);
    const route = all[url];
    if (!route) return new Response("not found", { status: 404 });
    return new Response(route.body, {
      status: route.status ?? 200,
      headers: { "content-type": route.contentType ?? "text/plain; charset=utf-8" },
    });
  }) as typeof fetch;
}

/** A raw model response carrying `text`, for MockLanguageModelV4. */
export function textResult(text: string): LanguageModelV4GenerateResult {
  return {
    content: [{ type: "text", text }],
    finishReason: { unified: "stop", raw: "stop" },
    usage: {
      inputTokens: { total: 100, noCache: 100, cacheRead: 0, cacheWrite: 0 },
      outputTokens: { total: 100, text: 100, reasoning: 0 },
    },
    warnings: [],
  };
}

export const silent = () => {};
