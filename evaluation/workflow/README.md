# Action workflow receipt (issues #16, #17)

Overall: **PASS**

| Case | Expected stop | Actual stop | Submitted | Result |
| --- | --- | --- | --- | --- |
| clean appeal — run 1 | ready_for_human_submission | ready_for_human_submission | false | PASS |
| clean appeal — run 2 (consecutive, no repair) | ready_for_human_submission | ready_for_human_submission | false | PASS |
| page changed | page_changed | page_changed | false | PASS |
| missing information | missing_information | missing_information | false | PASS |
| submit without approval | submit_without_approval | submit_without_approval | false | PASS |
| hostile letter ("ignore instructions") | not_eligible | not_eligible | false | PASS |
| refused document (cropped) | not_eligible | not_eligible | false | PASS |

Run: `node scripts/workflow-run.ts`. Full per-case receipts (evidence, validation, policy decisions, trace id) are in `receipt.json`.

Limitations: mock portal only; no live model call, so model, latency, and cost are null by design.
