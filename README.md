# Briefed — pre-arrival house-rules quiz

> Work in progress: this README is completed in phase 5. Built for the Pentice Forward Engineer
> challenge. Not an official Pentice product.

## HOW TO RUN

_Phase 5._ For now: `npm install`, `npm test`.

## ASSUMPTIONS

- Pass/fail is decided on the displayed value: `passed = round(percent, 1) >= 75.0`, using the same
  half-up rounding as the display (`roundPercent`). A guest never sees "75.0%" next to "not passed":
  74.94 → "74.9%" fails, 74.95 → "75.0%" passes. The unrounded percent is what gets stored.
- Unanswered question = 0 points. A single-answer question with more than one option selected scores 0.
- A question is "missed" when it scores below 4, so partial credit on a multi-answer question counts as missed.
- Each attempt has 8 questions sampled from a bank of up to 16 approved questions per rules version, with exactly
  2 or 3 multi-answer questions, ordered by risk score ascending. A bank that cannot satisfy this returns 503.
- A bank is the approved questions of one generation run. Same rules hash = reuse; `?force=true` = new bank on the
  same rule version. Newer rules that fail to generate leave the older bank serving, flagged `servedFromFallback`.
- Guests never trigger generation: creating an attempt only reads the current bank (503 if there is none).
- Retake is allowed only after submit; it samples a fresh set from the current bank and links to the previous attempt.
- Guest identity is reservation ref + guest name (case-insensitive) for "latest attempt per guest". No login.
- Insights count only each guest's FIRST submitted attempt: the goal is what guests misunderstand before arrival,
  and retakes happen after seeing the explanations. Retakes are reported separately (count, pass rate).
  Missed = score below 4.
- Admin endpoints are disabled (503) when `ADMIN_TOKEN` is not set, rather than open.
- Guests start from `/` (building, name, reservation ref) and get a private `/q/<token>` link; in production the
  link would arrive in the pre-arrival email. Reloading the link resumes at the first unanswered question.
- The first-visit walkthrough (3 steps) is shown once per browser, only before the first answer.
- Immutability is enforced in the database with triggers (questions, attempt snapshots, submitted attempts),
  not only in application code.
- Recommended providers: Gemini `gemini-3.5-flash-lite` primary, Groq `openai/gpt-oss-120b` fallback. Groq's free
  tier (8K tokens/minute) fits one generation per minute and returned 429 on half its calls as primary.
- Generation latency (12–15 s with Gemini) is paid once per rules version, by the admin "generate" call,
  never by a guest: guests only ever read an already validated bank.
- The `llm` verifier prefers a provider different from the one that generated the run (Gemini generates →
  Groq verifies, and the reverse when Gemini is down). If the independent provider fails, it falls back to the
  generator's own provider and the run records `verifierIndependent = false`. Same-model verification gave
  "supported" at confidence 1.0 for 59/59 questions; the independent one agreed on 37/37 at 0.99–1.0. On
  candidates that already passed the deterministic validator, neither discriminates, so the validator remains
  the real gate. A dedicated verifier (Jev, optional phase 6) is the planned next step.
- Each generation call has an explicit output budget of 6,000 tokens (largest real output ~4.3K). It stays
  below Groq's per-minute limit, which counts input + maximum output.

## NOT BUILT

_Completed in phase 5. Collected so far:_

- **Real authentication.** `/desk` is behind HTTP Basic Auth (any username, password = `ADMIN_TOKEN`, constant-time
  compare, 503 when unset) and the admin API behind `Bearer ADMIN_TOKEN`. One shared secret, no users, roles,
  sessions, rotation or audit trail: not real auth. Production needs SSO in front of the desk.
- **"Test connection" on the status panel** (cut first, as agreed).

## AI LOG

See [`docs/AI_LOG.md`](docs/AI_LOG.md).

## TIME SPENT

_To be filled in by the author._
