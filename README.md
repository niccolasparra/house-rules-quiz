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

## NOT BUILT

_Phase 5._

## AI LOG

See [`docs/AI_LOG.md`](docs/AI_LOG.md).

## TIME SPENT

_To be filled in by the author._
