import { FETCH_TIMEOUT_MS, RulesFetchError, fetchRules, type FetchedRules } from "./fetch-rules";
import { splitSections } from "./normalize";
import { GENERATE_TIMEOUT_MS, classifyError, type CandidateGenerator, type ProviderFailureKind } from "./providers";
import { BANK_SIZE, MIN_BANK_FOR_QUIZ, selectBank } from "./select";
import { ZERO_TOKENS, addTokens, type Candidate, type EvaluatedQuestion, type RejectionReason, type TokenCounts } from "./types";
import { countByReason, validateCandidates } from "./validate";
import { statusFromVerdict, type Verifier, type VerifyOutput } from "./verifier";

/**
 * Generation pipeline as a small, explicit state machine:
 *
 *   FETCH → PARSE → GENERATE → VALIDATE → VERIFY → DONE
 *                      ↑                     │
 *                      └──── retry once ─────┘  (fewer than 8 approved)
 *   any provider chain failure / second shortfall → FALLBACK → (bank) | FAILED (no bank)
 *
 * The pipeline does no persistence: it reads through the injected lookups and
 * returns everything the caller needs to store the run.
 */

export const MAX_GENERATE_ATTEMPTS = 2;
export const VERIFY_TIMEOUT_MS = 30_000;

export type BankRef = { ruleVersionId: string; contentHash: string; approvedCount: number };

export type PipelineDeps = {
  generators: readonly CandidateGenerator[];
  verifier: Verifier;
  fetchImpl?: typeof fetch;
  /** Approved bank for this exact content hash, if one exists (reuse instead of regenerating). */
  findBankByHash?: (contentHash: string) => Promise<BankRef | null>;
  /** Latest approved bank for the building, any hash (used by FALLBACK). */
  findLatestBank?: () => Promise<BankRef | null>;
  timeouts?: { fetchMs?: number; generateMs?: number; verifyMs?: number };
  log?: (message: string) => void;
  now?: () => number;
};

export type PipelineInput = { rulesUrl: string; force?: boolean };

export type PipelineOutcome = "done" | "done_with_warning" | "reused" | "fallback" | "failed";
export type PipelineErrorCode = "FETCH_FAILED" | "NO_BANK";

export type ProviderCall = {
  attempt: number;
  provider: string;
  model: string;
  ok: boolean;
  latencyMs: number;
  candidates?: number;
  salvaged?: boolean;
  tokens?: TokenCounts;
  finishReason?: string;
  failure?: ProviderFailureKind | "empty";
  message?: string;
};

export type RunStats = {
  provider: string | null;
  model: string | null;
  latencyMs: number;
  generateAttempts: number;
  providerCalls: ProviderCall[];
  candidates: number;
  approved: number;
  review: number;
  rejected: number;
  rejectedByReason: Partial<Record<RejectionReason, number>>;
  verifier: Verifier["name"];
  /** Tokens spent on generation calls (all attempts, all providers that answered). */
  generationTokens: TokenCounts;
  verifierTokens: TokenCounts;
  verifierLatencyMs: number;
  verifierModel: string | null;
  /** null with verifier "none"; false if any verdict came from the generator's own provider. */
  verifierIndependent: boolean | null;
  /** Why the configured verifier was replaced by its fallback, if it was. */
  verifierFallback: string | null;
  /** Exact verifier cost when the provider reports it (Jev), else null. */
  verifierCostUsd: number | null;
};

export type PipelineResult = {
  outcome: PipelineOutcome;
  warning?: string;
  error?: { code: PipelineErrorCode; message: string };
  rules?: FetchedRules;
  sections: string[];
  /** Every candidate of this run with its final status. Approved = the bank (≤ 16). */
  questions: EvaluatedQuestion[];
  reusedBank?: BankRef;
  fallbackBank?: BankRef;
  stats: RunStats;
  trace: { state: StateName; atMs: number; note?: string }[];
};

type StateName = "FETCH" | "PARSE" | "GENERATE" | "VALIDATE" | "VERIFY" | "DONE" | "FALLBACK" | "FAILED";

type State =
  | { name: "FETCH" }
  | { name: "PARSE"; rules: FetchedRules }
  | { name: "GENERATE"; feedback?: string }
  | { name: "VALIDATE"; raw: unknown[] }
  | { name: "VERIFY"; passed: Candidate[] }
  | { name: "DONE"; reused?: BankRef }
  | { name: "FALLBACK"; reason: string }
  | { name: "FAILED"; code: PipelineErrorCode; message: string };

type Context = {
  input: PipelineInput;
  deps: Required<Pick<PipelineDeps, "log" | "now">> & PipelineDeps;
  startedAt: number;
  rules?: FetchedRules;
  sections: string[];
  attempt: number;
  calls: ProviderCall[];
  evaluated: EvaluatedQuestion[];
  candidateCount: number;
  lastSuccess?: { provider: string; model: string };
  generationTokens: TokenCounts;
  verifierTokens: TokenCounts;
  verifierLatencyMs: number;
  verifierModel: string | null;
  verifierIndependent: boolean | null;
  verifierFallback: string | null;
  verifierCostUsd: number | null;
  trace: PipelineResult["trace"];
};

function approvedOf(ctx: Context): EvaluatedQuestion[] {
  return ctx.evaluated.filter((q) => q.status === "approved");
}

function feedbackFrom(ctx: Context): string {
  const counts = countByReason(ctx.evaluated);
  const lines = Object.entries(counts).map(([reason, n]) => `- ${n} rejected for ${reason}`);
  const examples = ctx.evaluated
    .filter((q) => q.rejectionDetail)
    .slice(0, 5)
    .map((q) => `  e.g. ${q.rejectionDetail}`);
  return [...lines, ...examples].join("\n");
}

// ---------- states ----------

async function fetchState(ctx: Context): Promise<State> {
  try {
    const rules = await fetchRules(ctx.input.rulesUrl, {
      fetchImpl: ctx.deps.fetchImpl,
      timeoutMs: ctx.deps.timeouts?.fetchMs ?? FETCH_TIMEOUT_MS,
    });
    ctx.rules = rules;
    if (!ctx.input.force && ctx.deps.findBankByHash) {
      const existing = await ctx.deps.findBankByHash(rules.contentHash);
      if (existing) return { name: "DONE", reused: existing };
    }
    return { name: "PARSE", rules };
  } catch (err) {
    if (err instanceof RulesFetchError) {
      return { name: "FAILED", code: "FETCH_FAILED", message: `${err.code}: ${err.message}` };
    }
    throw err;
  }
}

function parseState(ctx: Context, rules: FetchedRules): State {
  ctx.sections = splitSections(rules.markdown).map((s) => s.title);
  return { name: "GENERATE" };
}

async function generateState(ctx: Context, feedback?: string): Promise<State> {
  ctx.attempt += 1;
  const markdown = ctx.rules!.markdown;
  const failures: string[] = [];

  for (const gen of ctx.deps.generators) {
    const started = ctx.deps.now();
    const signal = AbortSignal.timeout(ctx.deps.timeouts?.generateMs ?? GENERATE_TIMEOUT_MS);
    const base = { attempt: ctx.attempt, provider: gen.provider, model: gen.model };
    try {
      const { candidates, salvaged, usage, finishReason } = await gen.generate({ markdown, feedback, signal });
      ctx.generationTokens = addTokens(ctx.generationTokens, usage);
      const latencyMs = Math.round(ctx.deps.now() - started);
      if (candidates.length === 0) {
        ctx.calls.push({ ...base, ok: false, latencyMs, tokens: usage, failure: "empty", message: "No candidates returned" });
        failures.push(`${gen.provider}/${gen.model}: empty`);
        ctx.deps.log(`[pipeline] ${gen.provider}/${gen.model} returned no candidates; trying next provider`);
        continue;
      }
      ctx.calls.push({ ...base, ok: true, latencyMs, candidates: candidates.length, salvaged, tokens: usage, finishReason });
      if (finishReason === "length") {
        ctx.deps.log(`[pipeline] ${gen.provider}/${gen.model} hit the output token limit; candidates may be cut short`);
      }
      ctx.lastSuccess = { provider: gen.provider, model: gen.model };
      ctx.candidateCount += candidates.length;
      return { name: "VALIDATE", raw: candidates };
    } catch (err) {
      const e = classifyError(err, signal);
      ctx.calls.push({ ...base, ok: false, latencyMs: Math.round(ctx.deps.now() - started), failure: e.kind, message: e.message });
      failures.push(`${gen.provider}/${gen.model}: ${e.kind}`);
      ctx.deps.log(`[pipeline] ${gen.provider}/${gen.model} failed (${e.kind}: ${e.message}); trying next provider`);
    }
  }
  const reason = `All providers failed (${failures.join("; ") || "none configured"})`;
  // A provider that answered with junk is reachable: ask again once. One that is down is not.
  const answeredBadly = ctx.calls.some(
    (c) => c.attempt === ctx.attempt && (c.failure === "malformed" || c.failure === "empty"),
  );
  if (answeredBadly && ctx.attempt < MAX_GENERATE_ATTEMPTS) {
    ctx.deps.log(`[pipeline] ${reason}; output was malformed, retrying generation once`);
    return {
      name: "GENERATE",
      feedback: "- The previous output was not valid JSON matching the schema. Return only the JSON object.",
    };
  }
  return { name: "FALLBACK", reason };
}

function validateState(ctx: Context, raw: unknown[]): State {
  const existingStems = ctx.evaluated.filter((q) => q.status !== "rejected").map((q) => q.candidate!.stem);
  const { passed, rejected } = validateCandidates(raw, ctx.rules!.markdown, existingStems);
  ctx.evaluated.push(...rejected);
  return { name: "VERIFY", passed };
}

async function verifyState(ctx: Context, passed: Candidate[]): Promise<State> {
  const signal = AbortSignal.timeout(ctx.deps.timeouts?.verifyMs ?? VERIFY_TIMEOUT_MS);
  const started = ctx.deps.now();
  const out: VerifyOutput =
        passed.length > 0
      ? await ctx.deps.verifier.verify(passed, ctx.rules!.markdown, signal, {
          generatorProvider: ctx.lastSuccess?.provider,
        })
      : { results: [] };
  const { results, usage } = out;
  if (out.model) ctx.verifierModel = out.model;
  if (out.fallbackFrom) ctx.verifierFallback = out.fallbackFrom;
  if (out.costUsd !== undefined) ctx.verifierCostUsd = (ctx.verifierCostUsd ?? 0) + out.costUsd;
  if (out.independent !== undefined) {
    ctx.verifierIndependent = (ctx.verifierIndependent ?? true) && out.independent;
  }
  ctx.verifierLatencyMs += Math.round(ctx.deps.now() - started);
  ctx.verifierTokens = addTokens(ctx.verifierTokens, usage);
  passed.forEach((candidate, i) => {
    const r = results[i] ?? { verdict: "ambiguous" as const, confidence: 0 };
    const status = statusFromVerdict(r);
    ctx.evaluated.push({
      candidate,
      raw: candidate,
      status,
      rejectionReason: status === "rejected" ? "verifier_rejected" : null,
      rejectionDetail:
        status === "approved"
          ? null
          : out.unavailable
            ? "Verifier unavailable: kept for review, never served"
            : `Verifier: ${r.verdict}${r.detail ? `: ${r.detail}` : ` (confidence ${r.confidence.toFixed(2)})`}`,
      verifierVerdict: ctx.deps.verifier.name === "none" ? null : r.verdict,
      verifierConfidence: ctx.deps.verifier.name === "none" ? null : r.confidence,
    });
  });

  const approved = approvedOf(ctx).length;
  if (approved >= MIN_BANK_FOR_QUIZ) return { name: "DONE" };
  if (out.unavailable) {
    // The candidates are not the problem: regenerating would only spend more tokens.
    return { name: "FALLBACK", reason: `Verifier unavailable; ${approved} approved questions` };
  }
  if (ctx.attempt < MAX_GENERATE_ATTEMPTS) {
    ctx.deps.log(`[pipeline] only ${approved} approved after attempt ${ctx.attempt}; retrying with feedback`);
    return { name: "GENERATE", feedback: feedbackFrom(ctx) };
  }
  return { name: "FALLBACK", reason: `Only ${approved} approved questions after ${ctx.attempt} attempts` };
}

/** Trim the approved set to the bank (≤ 16, coverage + multi), mark the rest bank_full. */
function finalizeBank(ctx: Context): string | undefined {
  const approved = approvedOf(ctx);
  const { surplus } = selectBank(approved.map((q) => q.candidate!));
  const surplusSet = new Set(surplus);
  for (const q of approved) {
    if (surplusSet.has(q.candidate!)) {
      q.status = "rejected";
      q.rejectionReason = "bank_full";
      q.rejectionDetail = `Valid, but the bank keeps ${BANK_SIZE} questions`;
    }
  }
  const kept = approvedOf(ctx);
  const warnings: string[] = [];
  if (kept.length < BANK_SIZE) warnings.push(`Bank has ${kept.length} approved questions (target ${BANK_SIZE})`);
  const multi = kept.filter((q) => q.candidate!.multi).length;
  if (multi < 4) warnings.push(`Bank has ${multi} multi-answer questions (target 4, quiz needs 2)`);
  return warnings.length ? warnings.join("; ") : undefined;
}

// ---------- runner ----------

export async function runPipeline(input: PipelineInput, deps: PipelineDeps): Promise<PipelineResult> {
  const now = deps.now ?? (() => performance.now());
  const ctx: Context = {
    input,
    deps: { ...deps, log: deps.log ?? ((m) => console.warn(m)), now },
    startedAt: now(),
    sections: [],
    attempt: 0,
    calls: [],
    evaluated: [],
    candidateCount: 0,
    trace: [],
    generationTokens: ZERO_TOKENS,
    verifierTokens: ZERO_TOKENS,
    verifierLatencyMs: 0,
    verifierModel: null,
    verifierIndependent: null,
    verifierFallback: null,
    verifierCostUsd: null,
  };

  let state: State = { name: "FETCH" };
  const finish = (partial: Omit<PipelineResult, "stats" | "trace" | "questions" | "sections" | "rules">) => {
    ctx.trace.push({ state: state.name, atMs: Math.round(now() - ctx.startedAt) });
    const counts = { approved: 0, review: 0, rejected: 0 };
    for (const q of ctx.evaluated) counts[q.status] += 1;
    return {
      ...partial,
      rules: ctx.rules,
      sections: ctx.sections,
      questions: ctx.evaluated,
      stats: {
        provider: ctx.lastSuccess?.provider ?? null,
        model: ctx.lastSuccess?.model ?? null,
        latencyMs: Math.round(now() - ctx.startedAt),
        generateAttempts: ctx.attempt,
        providerCalls: ctx.calls,
        candidates: ctx.candidateCount,
        ...counts,
        rejectedByReason: countByReason(ctx.evaluated),
        verifier: deps.verifier.name,
        generationTokens: ctx.generationTokens,
        verifierTokens: ctx.verifierTokens,
        verifierLatencyMs: ctx.verifierLatencyMs,
        verifierModel: ctx.verifierModel,
        verifierIndependent: ctx.verifierIndependent,
        verifierFallback: ctx.verifierFallback,
        verifierCostUsd: ctx.verifierCostUsd,
      },
      trace: ctx.trace,
    } satisfies PipelineResult;
  };

  for (;;) {
    switch (state.name) {
      case "FETCH":
        ctx.trace.push({ state: "FETCH", atMs: Math.round(now() - ctx.startedAt) });
        state = await fetchState(ctx);
        break;
      case "PARSE":
        ctx.trace.push({ state: "PARSE", atMs: Math.round(now() - ctx.startedAt) });
        state = parseState(ctx, state.rules);
        break;
      case "GENERATE":
        ctx.trace.push({ state: "GENERATE", atMs: Math.round(now() - ctx.startedAt), note: `attempt ${ctx.attempt + 1}` });
        state = await generateState(ctx, state.feedback);
        break;
      case "VALIDATE":
        ctx.trace.push({ state: "VALIDATE", atMs: Math.round(now() - ctx.startedAt) });
        state = validateState(ctx, state.raw);
        break;
      case "VERIFY":
        ctx.trace.push({ state: "VERIFY", atMs: Math.round(now() - ctx.startedAt) });
        state = await verifyState(ctx, state.passed);
        break;
      case "DONE": {
        if (state.reused) {
          return finish({ outcome: "reused", reusedBank: state.reused });
        }
        const warning = finalizeBank(ctx);
        return finish({ outcome: warning ? "done_with_warning" : "done", warning });
      }
      case "FALLBACK": {
        ctx.deps.log(`[pipeline] FALLBACK: ${state.reason}`);
        const bank = (await deps.findLatestBank?.()) ?? null;
        if (bank) {
          return finish({ outcome: "fallback", warning: state.reason, fallbackBank: bank });
        }
        state = { name: "FAILED", code: "NO_BANK", message: `${state.reason}, and no earlier approved bank exists` };
        break;
      }
      case "FAILED":
        ctx.deps.log(`[pipeline] FAILED ${state.code}: ${state.message}`);
        return finish({ outcome: "failed", error: { code: state.code, message: state.message } });
    }
  }
}
