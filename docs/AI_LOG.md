# AI log

Built with Claude Code, phase by phase, with a review stop after each phase.
Each entry: what was asked, what the assistant produced, and what I changed or rejected (and why).

## Phase 1 — Scaffold + scoring

**Asked:** Next.js App Router + strict TypeScript, lint, Vitest, `scoring.ts` with tests,
`.env.example`, `.gitignore`.

**Produced:**
- Next.js 16.5 scaffold (`create-next-app`, `src/` layout, Tailwind 4, ESLint 10).
- `src/lib/scoring.ts`: pure functions `scoreQuestion`, `weightsFor`, `finalScore`,
  `toPercent`, `isPassed`, `formatPercent`, `gradeAttempt`. 26 tests in `scoring.test.ts`.
- `src/lib/env.ts`: the only reader of `process.env`, a Zod schema parsed lazily. Defaults to
  the `mock` provider so the app runs with no keys. A real provider requires its model ID and key.
  `maskSecret()` for `/api/status`. 6 tests.
- `.env.example` (names only), `.gitignore` (adds `/data/`, keeps `.env.example`),
  `vitest.config.mts`, `npm test` / `typecheck` / `lint` scripts.
- Fixtures copied to `fixtures/`.

**Decisions taken by the assistant (for review):**
- Single-answer question with more than one selected option scores 0 instead of throwing.
  The API will reject such input with 400 anyway; scoring stays total.
- Out-of-range option indices and malformed answer keys throw: a bad key is a bug, not a guest error.
- "Missed" = score < 4, so partial credit on a multi-answer question counts as missed (matches the brief).
- Project lives in `Pentice/house-rules-quiz/` because npm rejects capitals in the folder name.

**Changed in review:**
- **Pass rule (rejected the epsilon).** The assistant first proposed `percent >= 75 - 1e-9` to absorb
  float noise. Rejected: with that rule 74.96 shows "75.0%" but fails, so a guest could see
  "75.0%" next to "not passed". Now `passed = roundPercent(percent) >= 75.0`, where `roundPercent`
  is the same half-up rounding the display uses. Tests: 74.94 → "74.9%" fails, 74.95 → "75.0%" passes,
  75.00000000000001 passes, plus a sweep over 74.5..75.5 asserting display and verdict always agree.
- Gist raw URLs added to `.env.example` as values (public, not secrets) and to `env.ts`.
  Verified: both return 200 `text/plain` and are byte-identical to `fixtures/`.

**My notes:**
<!-- Niccolás: add your review notes here -->

## Phase 2 — Ingest + generation pipeline

**Asked:** fetch, parse, providers with timeout and fallback, mock provider, deterministic validation,
verifier `none`/`llm`, tests; run against both Gists and report approved/rejected counts.

**Produced (`src/lib/generation/`):**
- `fetch-rules.ts`: 10 s timeout, rejects non-200, < 200 chars, > 200 KB, HTML, non-http(s); SHA-256.
- `normalize.ts`: match normalization (bold, bullets, headings, curly quotes, dashes, line wraps;
  HTML comments dropped), `##` sections (whole doc = one section if none), numeric facts
  (`time:16:00`, `money:40`, `measure:2:m`, `num:7`, number words), Jaccard on stem tokens.
- `validate.ts`: pure per-candidate rules, each rejection with `rejectionReason` + detail.
- `providers.ts`: `CandidateGenerator` interface; AI SDK adapter (Groq / Google / Anthropic);
  `mock` provider serving hand-written fixtures (`fixtures/mock-generation/*.json`, 21–22 candidates
  each, including deliberately broken ones); error classification (timeout / 429 / http / malformed).
- `verifier.ts`: `none` and `llm` (one batched call), thresholds 0.9 / 0.6.
- `select.ts`: bank of 16, ≥ 4 multi first, round-robin across sections.
- `pipeline.ts`: explicit state machine FETCH → PARSE → GENERATE → VALIDATE → VERIFY →
  DONE | FALLBACK | FAILED, returning a run record (provider calls, latency, counts by reason, trace).
  No persistence: lookups for "bank with this hash" and "latest bank" are injected (phase 3 wires the DB).
- `scripts/pipeline.live.ts` + `npm run pipeline:live`: runs against the real Gist URLs from `.env`.
- Tests: `validation.test.ts` (25), `pipeline.test.ts` (19), `injection.test.ts` (3), `verifier.test.ts` (11).

**Decisions taken by the assistant (for review):**
- `ai@7` deprecates `generateObject`; used its replacement `generateText` + `Output.object()` (same
  Zod-schema contract). `maxRetries: 0` so a 429 moves to the next provider instead of waiting.
- The schema sent to the provider has no numeric bounds (strict structured-output modes reject some
  keywords). The full rules run in our validator per candidate, so one bad candidate never sinks the batch.
  Unparseable output is salvaged from the raw text (code fences, prose around JSON) before giving up.
- Malformed/empty output → one GENERATE retry (the provider is reachable). Provider down
  (timeout/429/5xx/network) → next provider; all down → FALLBACK. This is how "malformed → retry"
  and "both down → bank fallback" coexist.
- Extra validation rules beyond the brief: quote ≥ 20 normalized chars (a 3-word quote grounds anything);
  options banned list also covers "both A and B"/"neither of these"; correct indices are sorted.
- Section of a question = the `##` section whose text contains the quote (model's label only as fallback).
- Approved candidates beyond 16 are stored as `rejected / bank_full` so the bank view shows them.
- Groq gpt-oss models get `reasoningEffort: "low"` to fit the free tier (8K TPM).
- Model IDs (checked 2026-12-20 in provider docs): Groq `openai/gpt-oss-120b` (production, strict
  json_schema), Gemini `gemini-3.5-flash-lite` (stable, free). Not verified: Gemini free-tier RPM/RPD
  (only visible in the AI Studio dashboard) and whether Groq counts reasoning tokens against TPM.
- **Injection defenses** (deterministic, tested with a model that fully obeys the injection):
  HTML comments never ground a question; a paragraph/bullet containing an instruction to a model is
  tainted, so nothing quoted from it is approved; "mark every option correct" fails the correct-count rules.
  Known limit, asserted in a test: a clean-looking fake rule with no instruction nearby passes.

**Counts against the real Gists (mock provider, verifier none):**

| Building | Candidates | Approved | Rejected (reason) |
| --- | --- | --- | --- |
| Harbor Lofts | 22 | 16 (5 multi) | unsupported_number 1, quote_not_in_document 1, banned_option 1, bank_full 3 |
| Pine Court | 21 | 16 (5 multi) | unsupported_number 1, quote_not_in_document 1, duplicate 1, bank_full 2 |

Live LLM counts: pending provider keys in `.env`.

**My notes:**
<!-- Niccolás: add your review notes here -->
