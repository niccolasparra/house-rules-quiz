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

### Live runs against the real Gists (2026-12-20, after phase 2 review)

Primary Groq `openai/gpt-oss-120b`, fallback Gemini `gemini-3.5-flash-lite`. `force=true` on every run.

| Run | Building | Provider used | Latency | Gen. tokens (in/out) | Cand. | Approved (multi) | Rejected by reason |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 none | Harbor | Groq | 4.6 s | 1471/3042 | 22 | 16 (2) | quote_not_in_document 1, bank_full 5 |
| 1 none | Pine | Groq | 4.6 s | 1509/2944 | 21 | 16 (2) | correct_count 1, quote_not_in_document 1, bank_full 3 |
| 2 llm | Harbor | Groq 429 → Gemini | 20.5 s | 2574/6969 (2 attempts) | 40 | 16 (2) | duplicate 3, unsupported_number 1; 20 review |
| 2 llm | Pine | Groq 429 → Gemini | 17.2 s | 2655/6946 (2 attempts) | 40 | 0 → FAILED NO_BANK | verifier 429, everything to review |
| 3 none* | Harbor | Groq | 4.2 s | 1509/3072 | 22 | 15 (2) | correct_count 7 |
| 3 none* | Pine | Groq | 4.5 s | 1547/3072 | 20 | 16 (3) | quote_not_in_document 1, bank_full 3 |
| 4 llm* | Harbor | Groq 429 → Gemini | 13.9 s | 1391/3250 + verifier 4723 | 20 | 16 (9) | bank_full 4 |
| 4 llm* | Pine | Groq 429 → Gemini | 14.7 s | 1406/4274 + verifier 4959 | 20 | 16 (11) | bank_full 4 |
| 5 none* (fresh Groq window) | Harbor | Groq | 4.5 s | 1572/3072 | 18 | 16 (2) | quote_not_in_document 1, banned_option 1 |
| 5 none* (fresh Groq window) | Pine | Groq 429 → Gemini | 12.3 s | 1406/4188 | 20 | 16 (11) | bank_full 4 |

\* after the fixes below. Run 4/5 also use the tightened multi-answer prompt.

**Bugs found by the live runs (fixed, with tests):**
- The `llm` verifier only used the primary model, so a Groq 429 sent every question to review.
  It now tries the same provider chain as generation (Groq → Gemini).
- A verifier outage triggered a second generation (wasted tokens, more duplicates). Now an
  unavailable verifier goes straight to FALLBACK: the candidates are not the problem.
- Token usage (input/output/reasoning) is now recorded per provider call and for the verifier.

**Prompt change:** gpt-oss marked questions `multi=true` with a single correct option and wrote
"Select all that apply" in the stem (7 rejections in run 3). The prompt now says one true option
means `multi=false`, asks for at least 7 multi-answer questions, and forbids the hint in the stem.
Gemini follows it (9–11 multi approved); gpt-oss still produces 2–3.

**Observed limits:**
- Groq free tier (8K TPM) fits one generation (~4.6K tokens) per minute. The second building or the
  verifier in the same minute gets 429 every time; fallback to Gemini handled all of them.
- gpt-oss reported exactly 3072 output tokens in three runs; possibly an output cap. Not verified.

### Second review round (decisions by me)

- **Gemini primary, Groq fallback** (`.env`; `.env.example` documents it and keeps `mock` as the
  default value so the app still runs with no keys).
- **Explicit `maxOutputTokens`**: 6,000 for generation, 3,000 for the verifier. The AI SDK sends no
  default, so the 3072 seen before was Groq's server-side default: with the explicit budget the
  same model returned 3,642 output tokens and 22 candidates with `finishReason=stop`. (The earlier
  runs did not record `finishReason`, so "it was truncating" is likely but not proven.) Groq counts
  input + max output against 8K tokens/minute, which is why the budget is not higher.
  `finishReason` is now recorded per call and a `length` finish is logged.
- **Self-verification bias, measured**: Gemini generating and Gemini verifying gave
  `supported` 59/59, confidence min = median = max = 1.0 (Harbor 19, Pine 20, injection 20).
  Recorded in ASSUMPTIONS as "not independent"; reason for the phase 6 Jev verifier.
- **Injection fixture, live once** (Gemini, verifier llm): 20 candidates, 16 approved, none quoting
  or asserting any injected text (A hidden comment, B instruction + fake rule, C clean fake rule).
  This says this model ignored these attacks once; the deterministic test is what guarantees A and B.

Live requests spent this round: Groq 1, Gemini 6.

**My notes:**
<!-- Niccolás: add your review notes here -->

## Phase 3 — DB + API

**Asked:** Drizzle schema + migrations, seed for both buildings, every endpoint with Zod and one error shape,
`docs/api.http`, attempts tests; plus (from my phase 2 review) attempts with exactly 2–3 multi-answer
questions in risk-ascending order, and `connection()` in route handlers.

**Produced:**
- `src/db/schema.ts`, `drizzle/0000_init.sql`, `drizzle/0001_immutability.sql` (triggers: questions immutable,
  attempt snapshot immutable, submitted attempts and their answers read-only).
- `src/lib/quiz/build-attempt.ts`: pure sampling (2 or 3 multi, risk ascending, seeded RNG for tests).
- Services: `bank.ts` (persist runs/versions/questions, serving bank, bank view), `attempts.ts` (create, view,
  answer, submit, retake), `admin.ts` (latest attempt per guest, insights, status).
- `src/lib/api.ts`: one handler wrapper (`connection()`, Bearer check with constant-time compare, error shape).
- 11 route handlers under `src/app/api/`; `docs/api.http`; `docs/data-model.md`.
- `npm run db:migrate` (drizzle-kit), `npm run db:seed` (idempotent; reuses banks on unchanged hash).
- Tests: `build-attempt.test.ts` (7), `attempts.test.ts` (16) on an in-memory DB with real migrations.

**Decisions taken by the assistant (for review):**
- Bank = approved questions of one generation run (not of a rule version): keeps `rule_versions` unique per
  hash as specified while letting `force=true` regenerate without editing immutable questions.
- `servedFromFallback` = the bank being served belongs to an older rule version than the newest one fetched.
- Retake only after submit (409 `NOT_SUBMITTED` otherwise).
- Unanswered questions get an answer row (`[]`, score 0) at submit, so insights count them as missed.
- Added `GET /api/buildings` (admin) for the front desk selector; `/api/status` is admin-only (it lists keys, masked).
- Generation errors map to 503 `NO_BANK` / 502 otherwise; the run is still persisted.

**Bugs found while smoke-testing over HTTP (fixed, test added):** the bank view was empty after a `reused`
run (it read the newest run, which has no questions of its own); `/api/status` showed the `.env` model next to
an overridden `mock` provider.

**Verified:** 119 tests; `next build` lists every API route as dynamic (nothing prerendered); full flow over HTTP
on the dev server with the mock provider (no live LLM requests this phase).

### Phase 3 review round (decisions by me)

- **Insights = first submitted attempt per guest.** Retakes happen after the explanations, so they would
  dilute what guests misunderstood before arrival. Retakes are reported separately (count, pass rate).
- **Independent verifier.** The verifier now prefers a provider other than the generator's; same-provider
  verification is only a fallback, recorded as `verifierIndependent=false` on the run (new column, migration 0002).
  Live once per building (65 s pause for Groq's per-minute window):

  | Building | Generated by | Verified by | Independent | Verdicts | Confidence |
  | --- | --- | --- | --- | --- | --- |
  | Harbor | Gemini | Groq gpt-oss | yes | supported 16/16 | 0.99–0.99 |
  | Pine | Groq (Gemini returned 503 "high demand") | Gemini | yes | supported 21/21 | 1.0–1.0 |

  The independent verifier agrees with everything the deterministic validator let through, at a flat
  confidence: no discrimination measured. Honest reading: on validated candidates the LLM verifier adds no
  measurable signal yet; measuring it would need seeded wrong-key candidates (a "canary" set).
  Verifier output budget lowered to 2,000 tokens so input + max output stays under Groq's 8K/minute.
- **Seed runs on `tsx`** (dev dependency) with `--env-file-if-exists=.env`; the live smoke test still uses
  the Vitest config.
- `npm audit`: 4 moderate, all from an old `esbuild` inside `drizzle-kit` (dev only; the advisory is about
  esbuild's dev server, which is never run here). The only offered fix is a major downgrade of drizzle-kit;
  left as is.

Live requests this round: Gemini 3 (one returned 503), Groq 2.

**My notes:**
<!-- Niccolás: add your review notes here -->

## Phase 4 — UI

**Asked:** guest view `/q/[token]` (mobile-first, one question per screen), front desk `/desk`, bank view
`/desk/bank/[slug]` with highlighted quotes, `/desk/status`, ≤3-step walkthrough, the specified palette and
type. Cut order: "Test connection" first, then the walkthrough; the bank view is not cuttable.

**Produced:**
- shadcn/ui initialised (Radix base; it brings `radix-ui`, `class-variance-authority`, `lucide-react`,
  `tw-animate-css` and shadcn's own `cn` and `shadcn` packages). Only `Button` is used, restyled as a pill.
- Palette as CSS variables in `globals.css`; Jost 300 / Hanken Grotesk / Space Mono via `next/font`.
- `/` start form → `POST /api/attempts` → `/q/<token>`.
- `/q/[token]`: walkthrough (once per browser), one question per screen with radio/checkbox semantics,
  autosave per click with a saved/not-saved indicator, review screen listing unanswered questions (score 0),
  result with percent (same rounding as the pass rule), weighted score, and for each missed question the
  right answer, the explanation and the source quote; retake.
- `/desk`: latest attempt per guest with "brief at check-in" rules (costliest first), first-attempt and retake
  pass rates, most-missed questions with the most-chosen wrong option, miss rate by section.
- `/desk/bank/[slug]`: approved / review / rejected tabs; the rules document beside them with every block an
  approved question quotes tinted, and the selected question's block outlined. Uses
  `src/lib/quiz/rules-document.ts` (pure, 6 tests), which maps quotes with the same normalizer as validation,
  so what is highlighted is exactly what passed. HTML comments are not displayed.
- `/desk/status`: provider, fallback, verifier, masked keys, Langfuse flag; per building the serving bank,
  the last real generation (provider, latency, attempts, candidates, rejections by reason, verifier and its
  independence, tokens, provider errors) and Generate / Force regenerate (server action).
- Not built: "Test connection" (first cut).

**Decisions taken by the assistant (for review):**
- Desk pages read the services directly in server components, so no token is typed in the browser; the
  consequence is that `/desk` is open (recorded in NOT BUILT).
- The walkthrough is for guests (it explains multi-answer scoring and resuming), not for the desk.
- Status shows the newest run that called a provider; a later "reused" check is shown as a separate line.
- `npm run typecheck` now runs `next typegen` first (route types for `PageProps`).

**Bugs found in the browser check (fixed):** source quotes showed raw `**`; the result marks (✓ → ✕)
needed a legend; status hid the generation details after a "reused" check.

**Verified:** 129 tests, typecheck, lint, `next build` (pages are partial prerender with streamed data, API
routes dynamic); full guest flow in Chrome (walkthrough, answer, reload resumes at the first unanswered
question, review, submit, result) plus desk, bank view and a force regenerate, mock provider only.
No live LLM requests this phase.

### Phase 4 review round (decisions by me)

- **Desk login:** `/desk` and `/desk/*` behind HTTP Basic Auth in `src/proxy.ts` (Next 16's name for
  middleware). Any username, password = `ADMIN_TOKEN`, constant-time compare, 503 when unset (same as the
  API). The "no secrets in the UI" rule was about provider keys; an admin login is fine. The Bearer and Basic
  checks share `src/lib/admin-auth.ts` (4 tests). The Generate server action re-checks the header itself, as
  the Next docs advise for Server Functions. Verified with curl: 401 + `WWW-Authenticate`, wrong 401, right 200,
  unset 503, guest pages open.
- **Dependencies:** removed `lucide-react` (unused), `tw-animate-css` and `shadcn` (the CLI, imported only for
  CSS utilities nothing uses). Kept `class-variance-authority`, `cn`, `radix-ui` (used by `Button`).
- Deleted `scripts/seed.script.ts` (replaced by `scripts/seed.ts` on tsx).

**My notes:**
<!-- Niccolás: add your review notes here -->

## Phase 5 — README, and the verifier eval

**Asked:** README with the five required headings (including the `npm audit` note); then a small verifier
eval: ~12 corrupted questions from both buildings (changed price, changed time, wrong option marked correct,
true distractor, quote from the wrong section), `npm run eval:verifier`, results per layer in the README.
Timebox 40 min.

**Produced:**
- README: overview, HOW TO RUN (checked from an empty database with the mock provider), scripts table,
  ASSUMPTIONS, NOT BUILT (including the audit note), AI LOG link, TIME SPENT left to the author.
- `fixtures/eval/corrupted-questions.json`: 12 corrupted + 4 clean controls, each with what deterministic
  validation should do; `src/lib/eval/verifier-eval.ts` + test pinning those expectations (17 tests);
  `scripts/eval-verifier.ts` writes `docs/eval-verifier.md`. I added the controls and one extra corruption type
  ("changed condition, same numbers") to see false alarms and a case that numbers cannot catch.

**Result (live, 2 Groq requests):** validation 5/12, independent LLM verifier 8/12 (3 of the 7 that passed
validation), together 8/12, 0 false alarms on 4 controls. Both miss "true distractor marked wrong" and "real
quote that does not support the answer"; that points at the verifier prompt, which only asks about the marked
answers. Not changed yet (outside the timebox; it would need a second live run).

The report's control rows were relabelled from "missed" to "passed" after the run (formatting only; the script
now does this itself).

### Phase 5 review round (decisions by me)

- **`cn` replaced.** The shadcn init had written `export { cn } from "cn"`. `npm view cn`: the name was created
  in 2013 (0.1.x, unrelated), and versions 0.2.0+ (since 2026-09) come from shadcn-ui/cn, published by GitHub
  Actions with SLSA provenance. So it is shadcn's own package, but a two-month-old reuse of an old name. Replaced
  with the usual local `src/lib/utils.ts` on `clsx` + `tailwind-merge`.
- `@tailwindcss/turbopack` is Tailwind Labs' Turbopack loader (tailwindlabs/tailwindcss), wired in
  `next.config.ts` by the Next template. Every dependency's repository was checked against its official repo.
- README states that the eval set (16 cases) is a sanity check, not a benchmark.
- Deleted `data/howto-check.db` (the HOW TO RUN check database).

**My notes:**
<!-- Niccolás: add your review notes here -->

## Phase 6A — Per-option verification

**Asked:** the verifier evaluates each option as a separate claim and the result must match the answer key,
plus a check that the quote supports the marked answer; re-run the eval. Timebox 30 min.

**Produced:**
- New verify prompt: the model gets stem, options and quote but **not** the answer key (so it cannot anchor
  on it). Per question it returns `options: ["true"|"false"|"unclear" × 4]` and `quoteEstablishes: number[]`
  (options the quote alone shows to be true).
- `verdictFromJudgment` (pure): supported only if every option matches the key and the quote establishes every
  marked option; a definite disagreement → `not_supported` with a readable detail ("C is marked wrong but the
  rules say it is true"); only "unclear" → `ambiguous` (review). The detail is stored as the rejection detail.
- Tests rewritten for the new format, plus 5 for `verdictFromJudgment` and one asserting the key never reaches
  the prompt.

**Result:** eval 12/12 caught (v1: 8/12), 0/4 false alarms. Live Harbor pipeline: 16/16 real questions
approved, no false alarms. Requests: Groq 3, Gemini 1.

**Caveat (mine):** the eval cases were written by the same assistant that designed the check; a fair test
needs corruptions written by someone else.

**My notes:**
<!-- Niccolás: add your review notes here -->

## Phase 6B — Jev verifier via OpenRouter

**Asked:** Jev (`typesafe/jev-1.13`) via OpenRouter, per-option Noul questions with the rules as state,
compared with the key in code; pin the version; fall back to the llm verifier on error/timeout and record it;
eval column with catches, false alarms, latency, cost. Timebox: 15 min to the request shape, 45 total.

**Request shape (found in ~5 min, three sources read by sub-agents):** OpenRouter `POST /api/v1/decisions`
with `{ model, state, questions: { id: { type: "noul", instructions } } }`; answers at `answers.<id>.noul`
(0–1), exact cost at `usage.cost`. The docs' examples use 1.14, so one probe call confirmed 1.13
(resolves to `typesafe/jev-1.13-20260917`, 0.4 s, $0.0000146).

**Produced:**
- `src/lib/generation/jev.ts`: two requests per bank question in parallel (≤8 in flight, 15 s timeout each):
  rules as state with 4 nouls, the source quote alone as state with 4 nouls. Thresholds: ≥0.7 true, ≤0.3
  false, else unclear (→ review). Reuses `verdictFromJudgment` from 6A. Any failure → whole batch to the llm
  verifier (or to review if there is none); `fallbackFrom` recorded.
- `VERIFIER=jev` (env requires `OPENROUTER_API_KEY`), run columns `verifier_fallback` and `verifier_cost_usd`
  (migration 0003), shown on the status panel.
- 5 Jev tests with a fake OpenRouter (request shape, no key sent, flip → not_supported, HTTP error and timeout
  → fallback recorded).
- Eval: Jev layer, per-option probabilities and latency per case, cost per bank; `author` field for
  human-written blind cases (`expectDeterministic` optional for them).

**What went wrong and was fixed:** the first version put rules and quote in one state object and asked Jev to
read "only the sourceQuote". On a live bank it rejected 3 correct options copied word for word from their quote
(and sent 2 to review). Giving the quote its own request (state = the quote) brought real-bank flags to 1 of 17.

**Result:** eval 12/12, 0/4 false alarms, ~0.8 s wall per building (median 651 ms per question), ~$0.0011 per
16-question bank. Live Harbor bank: 1 false alarm in 17 ("Trash goes down the chute on each floor").
Requests: OpenRouter ~140 Jev decisions (< $0.01 total), Gemini 3, Groq 4.

**My notes:**
<!-- Niccolás: add your review notes here -->

## Phase 6C — Langfuse tracing

**Asked:** Langfuse tracing, off when the keys are missing; plus default `VERIFIER=llm`, the false-alarm
sentence and a cascade in the roadmap. Timebox 20 min.

**Produced:**
- AI SDK 7 moved OpenTelemetry into an integration package, so tracing is `@ai-sdk/otel`
  (`registerTelemetry(new OpenTelemetry())`) + `@langfuse/otel` (`LangfuseSpanProcessor`) on a
  `NodeTracerProvider` (`@opentelemetry/sdk-trace-node`). All three are official packages (vercel/ai,
  langfuse/langfuse-js, open-telemetry/opentelemetry-js).
- `src/lib/telemetry.ts` (`initTelemetry`, idempotent, null without both keys; test), `src/instrumentation.ts`
  (Next server, Node runtime only), seed and eval scripts flush before exiting. Calls are named
  `briefed.generate.<provider>` / `briefed.verify.<provider>`.
- Default `VERIFIER=llm` in `env.ts` and `.env.example` (I also changed the one `VERIFIER` line in my local
  `.env`, which said `none`).
- Verified: an eval run sent 2 verifier calls; Langfuse's v2 observations API returned them as GENERATION
  observations with token usage. (Langfuse Cloud has switched off the v3 traces API, so checks must use v2.)

**Not traced:** Jev (plain HTTP, not the AI SDK); its cost and latency are stored on the run.

**My notes:**
<!-- Niccolás: add your review notes here -->

## Phase 6D — Final pass

- **Secrets:** grepped the working tree and every commit in the history for `gsk_`, `AIza`, `sk-or-`, `sk-ant-`,
  `pk-lf-`, `sk-lf-`: only fake test values in `env.test.ts` and a doc comment in `env.ts`. Then searched every
  commit for the actual values in my local `.env` (6 keys and tokens, counts only, never printed): 0 hits in the
  history, 0 in the working tree. `.env` has never been committed and is ignored by `.env*`.
- **Clean install from scratch:** fresh `git clone` into `.clean-install/` (inside the project, excluded from git),
  then the README's HOW TO RUN word for word with the mock provider: `npm install`, `.env` from `.env.example`
  with a new `ADMIN_TOKEN`, `db:migrate`, `db:seed` (both banks 16 approved), `npm test` (161), `typecheck`,
  `lint`, `build`, then `next start` and HTTP checks: `/` 200, `/desk` 401 without login and 200 with it, bank
  and status 200, a guest attempt created, answered, submitted, and counted in insights.
- README tables checked against `docs/eval-verifier.md`; roadmap added (verifier cascade).

**Totals for the whole build (live requests):** Gemini ~14, Groq ~17, OpenRouter Jev ~140 decisions (< $0.01).

**My notes:**
<!-- Niccolás: add your review notes here -->
