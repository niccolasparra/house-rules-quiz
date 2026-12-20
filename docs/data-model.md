# Data model

## Data flow

```mermaid
flowchart LR
  gist[("Gist<br/>raw Markdown")] -->|"fetchRules: http(s), 200,<br/>size + not-HTML checks"| fetch["fetch + sha256"]
  fetch -->|"new hash only"| rv[("rule_versions<br/>content_hash, markdown, fetched_at")]
  fetch -.->|"same hash"| reuse["run outcome = reused"]
  rv --> run[("generation_runs<br/>provider, tokens, verifier,<br/>outcome, cost")]
  run -->|"generate → validate → verify"| qs[("questions<br/>approved / review / rejected,<br/>source_quote, verdict")]
  qs -->|"approved only: 8 drawn (2-3 multi),<br/>ordered by risk, weights 1.1^i"| att[("attempts<br/>question_ids, weights,<br/>rule_version_id")]
  att -->|"PUT per question"| ans[("answers<br/>selected_indices, score")]
  ans -->|"submit: score + pass rule"| att
  att -->|"retake: new attempt,<br/>previous_attempt_id"| att
  att --> ins["insights<br/>first submitted attempt per guest;<br/>retakes separate"]
  ans --> ins
  qs --> ins
```

An attempt stores its own `question_ids`, `weights` and `rule_version_id`, so a later regeneration never
changes what a guest saw or how they were graded. Reproduce the trace of one guest (create, answer, reload,
submit, retake) and print the rows written to each table with `scripts/trace-guest.sh` against a running
server.


SQLite via Drizzle (`src/db/schema.ts`, migrations in `drizzle/`). Six tables:

```
buildings ─┬─< rule_versions ─┬─< questions >── generation_runs
           │                  │
           ├─< generation_runs┘
           └─< attempts >── rule_versions
                  └─< answers >── questions
```

| Table | What a row is |
| --- | --- |
| `buildings` | A building and the URL of its rules document. |
| `rule_versions` | One distinct rules document per building, keyed by the SHA-256 of its Markdown. Unique per (building, hash). |
| `generation_runs` | One pipeline run: provider calls, latency, tokens, counts by rejection reason, outcome, verifier model and whether it was independent of the generator. Written for every run, including failures. |
| `questions` | Every candidate a run evaluated, with `status` (`approved` / `review` / `rejected`), `rejection_reason`, verifier verdict. |
| `attempts` | One guest quiz. |
| `answers` | One row per (attempt, question). |

## What a bank is

A **bank** is the set of `approved` questions of one generation run (at most 16). The bank used for new
attempts is the newest run that produced approved questions for the building. Running generate on an
unchanged document reuses that bank (`outcome = reused`, no LLM call). `?force=true` creates a new run, and
therefore a new bank, on the same rule version. If newer rules fail to generate, the older bank keeps
serving and new attempts are marked `served_from_fallback = true`.

## What an attempt is

An attempt is one guest's quiz for one building, created from the current bank:

- 8 questions sampled from the bank, exactly 2 or 3 of them multi-answer, ordered by `risk_score` ascending
  (the costliest rules come last and weigh most);
- `question_ids` (that order) and `weights` (1.1^i) stored on the attempt;
- an unguessable `token` (32 random bytes, base64url) that is the guest's only credential.

## What is immutable

| What | Enforced by |
| --- | --- |
| Questions (stem, options, correct answers, quote, risk) | Trigger `questions_immutable`: any UPDATE aborts. A rules change creates a new rule version and new questions. |
| An attempt's question order, weights, rule version, building, token | Trigger `attempts_snapshot_immutable`. |
| A submitted attempt and its answers | Triggers `attempts_submitted_readonly`, `answers_submitted_readonly_*`; the API also returns 409. |

Because questions are never edited and the attempt stores their IDs in order, the attempt's
questions, options, correct answers, order and weights are a snapshot: regenerating the bank later
does not change any existing attempt.

## Reload

`GET /api/attempts/:token` always returns the same 8 questions in the same order, plus the answers
saved so far. Answers are upserted (`PUT .../answers/:questionId`) until submission. Correct answers,
explanations and quotes are never returned before submit.

## Submit

Scores every question with the snapshotted weights (unanswered = 0 and gets an answer row with `[]`),
stores `final_score`, unrounded `percent`, `passed` (decided on the percent rounded to 1 decimal, the
same value the guest sees), then freezes the attempt.

## Retake

`POST /api/attempts/:token/retake` (only after submit) creates a new attempt for the same guest with a
fresh sample from the current bank and `previous_attempt_id` pointing to the old one. The old attempt is
kept. The front desk lists the latest attempt per guest (guest = reservation ref + name).

## Most missed

Every answer with `score < 4` counts as missed (partial credit and unanswered included). Insights use only
each guest's **first** submitted attempt (what they misunderstood before arrival, before reading any
explanation): per question (asked, missed, miss rate, most-chosen wrong option) and per section. Retakes
are reported separately (count, pass rate).
