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
