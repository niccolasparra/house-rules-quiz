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
- Recommended providers: Gemini `gemini-3.5-flash-lite` primary, Groq `openai/gpt-oss-120b` fallback. Groq's free
  tier (8K tokens/minute) fits one generation per minute and returned 429 on half its calls as primary.
- Generation latency (12–15 s with Gemini) is paid once per rules version, by the admin "generate" call,
  never by a guest: guests only ever read an already validated bank.
- The `llm` verifier is not independent of the generator: with the recommended setup the same Gemini model
  writes and checks the questions. In live runs it returned "supported" at confidence 1.0 for 59/59 questions,
  so it adds little signal. The deterministic validator is the real gate; an independent verifier (Jev,
  optional phase 6) is the planned fix.
- Each generation call has an explicit output budget of 6,000 tokens (largest real output ~4.3K). It stays
  below Groq's per-minute limit, which counts input + maximum output.

## NOT BUILT

_Phase 5._

## AI LOG

See [`docs/AI_LOG.md`](docs/AI_LOG.md).

## TIME SPENT

_To be filled in by the author._
