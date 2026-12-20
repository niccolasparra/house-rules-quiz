import { createHash } from "node:crypto";

export const FETCH_TIMEOUT_MS = 10_000;
export const MIN_BODY_CHARS = 200;
export const MAX_BODY_BYTES = 200 * 1024;

export type RulesFetchErrorCode =
  | "INVALID_URL"
  | "TIMEOUT"
  | "NETWORK"
  | "HTTP_STATUS"
  | "TOO_SMALL"
  | "TOO_LARGE"
  | "NOT_MARKDOWN";

export class RulesFetchError extends Error {
  constructor(
    readonly code: RulesFetchErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "RulesFetchError";
  }
}

export type FetchedRules = { url: string; markdown: string; contentHash: string; bytes: number };

export function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function looksLikeHtml(body: string, contentType: string | null): boolean {
  if (contentType?.toLowerCase().includes("text/html")) return true;
  return /^\s*(<!doctype html|<html[\s>]|<head[\s>]|<body[\s>])/i.test(body);
}

/** GET the rules document. Every rejection is a RulesFetchError with a clear code. */
export async function fetchRules(
  url: string,
  { fetchImpl = fetch, timeoutMs = FETCH_TIMEOUT_MS }: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<FetchedRules> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new RulesFetchError("INVALID_URL", `Not a valid URL: ${url}`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new RulesFetchError("INVALID_URL", `Only http(s) URLs are allowed, got ${parsed.protocol}`);
  }

  let res: Response;
  try {
    res = await fetchImpl(parsed, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { accept: "text/markdown, text/plain;q=0.9, */*;q=0.1" },
      redirect: "follow",
    });
  } catch (err) {
    if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) {
      throw new RulesFetchError("TIMEOUT", `Rules fetch timed out after ${timeoutMs} ms`);
    }
    throw new RulesFetchError("NETWORK", `Rules fetch failed: ${err instanceof Error ? err.message : String(err)}`);
  }

  if (res.status !== 200) {
    throw new RulesFetchError("HTTP_STATUS", `Rules URL returned HTTP ${res.status}`);
  }
  const declared = Number(res.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    throw new RulesFetchError("TOO_LARGE", `Rules document is ${declared} bytes (max ${MAX_BODY_BYTES})`);
  }

  const buffer = await res.arrayBuffer();
  if (buffer.byteLength > MAX_BODY_BYTES) {
    throw new RulesFetchError("TOO_LARGE", `Rules document is ${buffer.byteLength} bytes (max ${MAX_BODY_BYTES})`);
  }
  const markdown = new TextDecoder("utf-8").decode(buffer).replace(/^﻿/, "");

  if (markdown.trim().length < MIN_BODY_CHARS) {
    throw new RulesFetchError("TOO_SMALL", `Rules document has ${markdown.trim().length} chars (min ${MIN_BODY_CHARS})`);
  }
  if (looksLikeHtml(markdown, res.headers.get("content-type"))) {
    throw new RulesFetchError("NOT_MARKDOWN", "Rules URL returned HTML, not Markdown (use the raw file URL)");
  }

  return { url, markdown, contentHash: sha256(markdown), bytes: buffer.byteLength };
}
