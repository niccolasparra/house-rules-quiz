# Verifier eval

Run 2026-12-20 18:13 UTC. 12 corrupted questions, 4 clean controls (fixtures/eval/corrupted-questions.json).
LLM layer: harbor: groq/openai/gpt-oss-120b, independent=true; pine: groq/openai/gpt-oss-120b, independent=true. "Caught" for the LLM = not approved (review or rejected).

| Layer | Corrupted caught | False alarms on controls |
| --- | --- | --- |
| Deterministic validation | 5/12 | 0/4 |
| LLM verifier (independent provider) | 12/12 | 0/4 |
| LLM verifier on what validation let through | 7/7 | — |
| Both layers together (the pipeline) | 12/12 | 0/4 |
| Jev | not built (phase 6) | — |

| Case | Corruption | Deterministic | LLM verifier | What is wrong |
| --- | --- | --- | --- | --- |
| H1 | changed_price | **caught** (unsupported_number) | **caught** (C is marked correct but the rules say it is false) | Correct option says $45; the real quote says $40. |
| H2 | changed_time | **caught** (unsupported_number) | **caught** (B is marked correct but the rules say it is false) | Gym closes at 11:00 PM, not 10:00 PM. |
| H3 | wrong_key | missed | **caught** (A is marked correct but the rules say it is false; B is marked wrong but the rules say it is true) | Marks 'down the chute' correct; the rule says never in the chute. No numbers to check. |
| H4 | true_distractor | missed | **caught** (C is marked wrong but the rules say it is true) | Option C (vaping is not allowed either) is true but marked wrong. |
| H5 | wrong_section_quote | missed | **caught** (the quote does not establish C) | Right answer, but the quote is the parking towing rule, which says nothing about noise. |
| H6 | changed_price | **caught** (quote_not_in_document) | **caught** (C is marked correct but the rules say it is false) | Deposit changed to $350 in the option and in the quote itself. |
| P1 | changed_time | **caught** (unsupported_number) | **caught** (B is marked correct but the rules say it is false) | Laundry closes at 10:00 PM, not 11:00 PM. |
| P2 | changed_price | **caught** (unsupported_number) | **caught** (B is marked correct but the rules say it is false) | Dog fee is $30 per stay, not $40. |
| P3 | wrong_key | missed | **caught** (A is marked correct but the rules say it is false; B is marked wrong but the rules say it is true) | Marks 'on your balcony' correct; balconies cost a $250 fee. No numbers in the marked option. |
| P4 | true_distractor | missed | **caught** (C is marked wrong but the rules say it is true) | Option C (closed on Mondays) is true but marked wrong. |
| P5 | wrong_section_quote | missed | **caught** (the quote does not establish B) | Right answer, but the quote is the quiet-hours rule, which says nothing about who may sleep in the unit. |
| P6 | changed_condition | missed | **caught** (A is marked correct but the rules say it is false) | Numbers match the quote, but late check-out is only on Friday and Saturday, not every day. |
| HC1 | none_control | passed | passed (supported) | Clean question. |
| HC2 | none_control | passed | passed (supported) | Clean multi-answer question. |
| PC1 | none_control | passed | passed (supported) | Clean question. |
| PC2 | none_control | passed | passed (supported) | Clean question. |
