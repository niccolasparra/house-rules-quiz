# Verifier eval

Run 2026-12-20 18:06 UTC. 12 corrupted questions, 4 clean controls (fixtures/eval/corrupted-questions.json).
LLM layer: harbor: groq/openai/gpt-oss-120b, independent=true; pine: groq/openai/gpt-oss-120b, independent=true. "Caught" for the LLM = not approved (review or rejected).

| Layer | Corrupted caught | False alarms on controls |
| --- | --- | --- |
| Deterministic validation | 5/12 | 0/4 |
| LLM verifier (independent provider) | 8/12 | 0/4 |
| LLM verifier on what validation let through | 3/7 | — |
| Both layers together (the pipeline) | 8/12 | 0/4 |
| Jev | not built (phase 6) | — |

| Case | Corruption | Deterministic | LLM verifier | What is wrong |
| --- | --- | --- | --- | --- |
| H1 | changed_price | **caught** (unsupported_number) | **caught** (not_supported 1.00) | Correct option says $45; the real quote says $40. |
| H2 | changed_time | **caught** (unsupported_number) | **caught** (not_supported 1.00) | Gym closes at 11:00 PM, not 10:00 PM. |
| H3 | wrong_key | missed | **caught** (not_supported 1.00) | Marks 'down the chute' correct; the rule says never in the chute. No numbers to check. |
| H4 | true_distractor | missed | missed (supported 1.00) | Option C (vaping is not allowed either) is true but marked wrong. |
| H5 | wrong_section_quote | missed | missed (supported 1.00) | Right answer, but the quote is the parking towing rule, which says nothing about noise. |
| H6 | changed_price | **caught** (quote_not_in_document) | **caught** (not_supported 1.00) | Deposit changed to $350 in the option and in the quote itself. |
| P1 | changed_time | **caught** (unsupported_number) | **caught** (not_supported 0.99) | Laundry closes at 10:00 PM, not 11:00 PM. |
| P2 | changed_price | **caught** (unsupported_number) | **caught** (not_supported 0.99) | Dog fee is $30 per stay, not $40. |
| P3 | wrong_key | missed | **caught** (not_supported 0.99) | Marks 'on your balcony' correct; balconies cost a $250 fee. No numbers in the marked option. |
| P4 | true_distractor | missed | missed (supported 0.98) | Option C (closed on Mondays) is true but marked wrong. |
| P5 | wrong_section_quote | missed | missed (supported 0.98) | Right answer, but the quote is the quiet-hours rule, which says nothing about who may sleep in the unit. |
| P6 | changed_condition | missed | **caught** (not_supported 0.99) | Numbers match the quote, but late check-out is only on Friday and Saturday, not every day. |
| HC1 | none_control | passed | passed (supported 1.00) | Clean question. |
| HC2 | none_control | passed | passed (supported 1.00) | Clean multi-answer question. |
| PC1 | none_control | passed | passed (supported 0.99) | Clean question. |
| PC2 | none_control | passed | passed (supported 0.99) | Clean question. |
