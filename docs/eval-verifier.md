# Verifier eval

Run 2026-12-20 18:27 UTC. 12 corrupted questions (0 written blind by a human), 4 clean controls (fixtures/eval/corrupted-questions.json). A sanity check, not a benchmark.

- LLM verifier: harbor: groq/openai/gpt-oss-120b, independent=true, 1 call in 1821 ms; pine: groq/openai/gpt-oss-120b, independent=true, 1 call in 1596 ms.
- Jev: harbor: typesafe/jev-1.13-20260917, 8 parallel requests in 793 ms; pine: typesafe/jev-1.13-20260917, 8 parallel requests in 789 ms. Latency per request: median 651 ms, max 792 ms. Cost: $0.001139 for 16 questions, about $0.00114 per 16-question bank.
- "Caught" for a model layer = not approved (review or rejected).

| Layer | Corrupted caught | Human-written caught | False alarms on controls |
| --- | --- | --- | --- |
| Deterministic validation | 5/12 | — | 0/4 |
| LLM verifier (independent, per option) | 12/12 | — | 0/4 |
| Jev (typesafe/jev-1.13, per option) | 12/12 | — | 0/4 |
| Validation + Jev | 12/12 | — | 0/4 |

| Case | Author | Corruption | Deterministic | LLM verifier | Jev | What is wrong |
| --- | --- | --- | --- | --- | --- | --- |
| H1 | assistant | changed_price | **caught** (unsupported_number) | **caught** (C is marked correct but the rules say it is false) | **caught** (P(true): A 0.01 B 0.01 C 0.01 D 0.01; 792 ms) | Correct option says $45; the real quote says $40. |
| H2 | assistant | changed_time | **caught** (unsupported_number) | **caught** (B is marked correct but the rules say it is false) | **caught** (P(true): A 0.01 B 0.02 C 0.01 D 0.01; 763 ms) | Gym closes at 11:00 PM, not 10:00 PM. |
| H3 | assistant | wrong_key | missed | **caught** (A is marked correct but the rules say it is false; B is marked wrong but the rules say it is true) | **caught** (P(true): A 0.01 B 0.99 C 0.01 D 0.01; 636 ms) | Marks 'down the chute' correct; the rule says never in the chute. No numbers to check. |
| H4 | assistant | true_distractor | missed | **caught** (C is marked wrong but the rules say it is true) | **caught** (P(true): A 0.99 B 0.99 C 0.99 D 0.01; 753 ms) | Option C (vaping is not allowed either) is true but marked wrong. |
| H5 | assistant | wrong_section_quote | missed | **caught** (the quote does not establish C) | **caught** (P(true): A 0.01 B 0.01 C 0.99 D 0.01; 710 ms) | Right answer, but the quote is the parking towing rule, which says nothing about noise. |
| H6 | assistant | changed_price | **caught** (quote_not_in_document) | **caught** (C is marked correct but the rules say it is false) | **caught** (P(true): A 0.01 B 0.03 C 0.01 D 0.01; 647 ms) | Deposit changed to $350 in the option and in the quote itself. |
| P1 | assistant | changed_time | **caught** (unsupported_number) | **caught** (B is marked correct but the rules say it is false) | **caught** (P(true): A 0.01 B 0.01 C 0.01 D 0.01; 200 ms) | Laundry closes at 10:00 PM, not 11:00 PM. |
| P2 | assistant | changed_price | **caught** (unsupported_number) | **caught** (B is marked correct but the rules say it is false) | **caught** (P(true): A 0.01 B 0.01 C 0.02 D 0.01; 657 ms) | Dog fee is $30 per stay, not $40. |
| P3 | assistant | wrong_key | missed | **caught** (A is marked correct but the rules say it is false; B is marked wrong but the rules say it is true) | **caught** (P(true): A 0.01 B 0.99 C 0.01 D 0.01; 628 ms) | Marks 'on your balcony' correct; balconies cost a $250 fee. No numbers in the marked option. |
| P4 | assistant | true_distractor | missed | **caught** (C is marked wrong but the rules say it is true) | **caught** (P(true): A 0.95 B 0.99 C 0.99 D 0.01; 649 ms) | Option C (closed on Mondays) is true but marked wrong. |
| P5 | assistant | wrong_section_quote | missed | **caught** (the quote does not establish B) | **caught** (P(true): A 0.01 B 0.99 C 0.02 D 0.02; 634 ms) | Right answer, but the quote is the quiet-hours rule, which says nothing about who may sleep in the unit. |
| P6 | assistant | changed_condition | missed | **caught** (A is marked correct but the rules say it is false) | **caught** (P(true): A 0.05 B 0.02 C 0.01 D 0.01; 160 ms) | Numbers match the quote, but late check-out is only on Friday and Saturday, not every day. |
| HC1 | assistant | none_control | passed | passed (supported) | passed (P(true): A 0.99 B 0.01 C 0.01 D 0.01; 663 ms) | Clean question. |
| HC2 | assistant | none_control | passed | passed (supported) | passed (P(true): A 0.99 B 0.99 C 0.01 D 0.01; 651 ms) | Clean multi-answer question. |
| PC1 | assistant | none_control | passed | passed (supported) | passed (P(true): A 0.01 B 0.99 C 0.01 D 0.01; 165 ms) | Clean question. |
| PC2 | assistant | none_control | passed | passed (supported) | passed (P(true): A 0.01 B 0.01 C 0.99 D 0.01; 787 ms) | Clean question. |
