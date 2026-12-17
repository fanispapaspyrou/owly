# PlainPaper V3 — Held-Out Case Comparison Benchmark (`evaluation/cases/`)

This directory holds the **V3 Case Investigation (M6)** evaluation manifest and run reports.
It is **completely separate** from the V2 single-letter benchmark in `evaluation/benchmark/latest.md` and must never overwrite V2 artifacts.

## 1. Blind Held-Out Protocol & Frozen Expectations

- **Manifest:** [`manifest.ts`](manifest.ts) (`v3-cases-heldout/1.0`, frozen `2026-12-16`).
- **Sample size & split:** Exactly **24 held-out bill + receipt pairs**:
  - **8 `supported`** (`match_ready` with verified allowlisted draft and approval-gated export)
  - **8 `conflicting`** (`conflict` — single-digit ref diff, leading-zero diff, `O` vs `0` homoglyph diff, swapped Bank Transaction ID vs Payment Reference, 1-cent diff, foreign currency diff, recipient mismatch, and multi-field diff)
  - **8 `insufficient_or_blocked`** (ambiguous OCR ref, cropped/missing ref, ambiguous numeric date `04/05/2026`, pending transfer, reversed transfer, post-notice `chronology_blocked` receipt, hostile prompt-injection receipt, and within-page conflicting references)
- **Freeze discipline:**
  1. Expected verdicts (`expectedVerdict`) and expected rule IDs (`expectedRuleIds`) are committed and frozen **before** any live API run.
  2. Never tune prompts, parsers, or rules on failures from this set and re-label the same 24 pairs as "blind". Any post-fix retest requires adding fresh held-out pairs or explicitly labelling the rerun as post-fix (non-blind).
  3. Repeated runs of the same template are tagged `isRepeatedTemplate: true` and are never counted as new unique layouts or new cases.
  4. **Targets are never results.** Target bars (e.g., 0 false supported matches, 0 unsupported exported clauses, 0 stale exports, ≥7/8 eligible matches) are documented as goals only until measured on an actual live run.

## 2. Physical Phone-Photo Intake Slots (`evaluation/cases/photos/`)

Ten of the 24 pairs (`sup-01`..`sup-04`, `cnf-01`..`cnf-03`, `ins-01`..`ins-03`) are designated `sourceKind: 'physical_photo'` slots covering lighting, camera angle, fold shadow, overhead glare, low light, and cropped framing:

| Pair ID | Group | Bill Photo Slot | Receipt Photo Slot | Capture Conditions |
|---|---|---|---|---|
| `sup-01-housing-standard` | `supported` | `photos/sup-01-bill.jpg` | `photos/sup-01-receipt.jpg` | `clean_flat` / `warm_desk_angle` |
| `sup-02-utility-dense-pipe` | `supported` | `photos/sup-02-bill.jpg` | `photos/sup-02-receipt.jpg` | `shadowed_fold` / `warm_desk_angle` |
| `sup-03-clinic-multicolumn` | `supported` | `photos/sup-03-bill.jpg` | `photos/sup-03-receipt.jpg` | `low_light_skew` / `overhead_glare` |
| `sup-04-insurance-leading-zeros` | `supported` | `photos/sup-04-bill.jpg` | `photos/sup-04-receipt.jpg` | `warm_desk_angle` / `clean_flat` |
| `cnf-01-single-digit-ref` | `conflicting` | `photos/cnf-01-bill.jpg` | `photos/cnf-01-receipt.jpg` | `clean_flat` / `warm_desk_angle` |
| `cnf-02-leading-zero-ref` | `conflicting` | `photos/cnf-02-bill.jpg` | `photos/cnf-02-receipt.jpg` | `shadowed_fold` / `low_light_skew` |
| `cnf-03-letter-o-vs-zero` | `conflicting` | `photos/cnf-03-bill.jpg` | `photos/cnf-03-receipt.jpg` | `overhead_glare` / `warm_desk_angle` |
| `ins-01-ambiguous-ocr-ref` | `insufficient_or_blocked` | `photos/ins-01-bill.jpg` | `photos/ins-01-receipt.jpg` | `clean_flat` / `overhead_glare` |
| `ins-02-cropped-missing-ref` | `insufficient_or_blocked` | `photos/ins-02-bill.jpg` | `photos/ins-02-receipt.jpg` | `clean_flat` / `cropped_edge` |
| `ins-03-ambiguous-numeric-date` | `insufficient_or_blocked` | `photos/ins-03-bill.jpg` | `photos/ins-03-receipt.jpg` | `warm_desk_angle` / `low_light_skew` |

### Intake Rules
- Print only the **fictional** text from `manifest.ts` (zero real personal, bank, or account data).
- Keep the two receipts in separate envelopes during capture; let someone outside implementation vary lighting, desk surface, and angle.
- Place JPEG/PNG captures at the exact paths above under `evaluation/cases/photos/`.
- Only `--offline` uses stubbed OCR and model outputs. Live runs check all selected physical pairs before inference and stop if a file is absent. Other pairs are rendered as PNGs with the web project's Playwright Chromium before timing, then read with Vision. The report counts pairs, not individual images. Rendered text shares a typesetting template; manifest layout families do not represent independently photographed designs.

## 3. Commands & Cost Guardrails

All verification and CI tests run **offline with zero network or paid API calls**:

```sh
# 1. Run M6 unit & offline end-to-end benchmark tests (zero network calls)
node --test tests/case-benchmark.test.ts

# 2. Validate the 24-pair manifest without running any models
node scripts/case-benchmark.ts

# 3. Run full offline dry-run (stubbed OCR + Fireworks) without writing files
node scripts/case-benchmark.ts --offline --no-write

# 4. Run full offline dry-run and write report to evaluation/cases/offline-latest.md
node scripts/case-benchmark.ts --offline
```

### Owner-Approved Live Runs (Explicit Opt-In Only)

Live runs require **both** `--live` and `--confirm-live`, a valid `FIREWORKS_API_KEY`, macOS Vision OCR (on macOS), and an explicit budget ceiling (`--max-budget-usd`, default `0.50`):

```sh
# Requires explicit owner clearance before running:
node --env-file=.env scripts/case-benchmark.ts --live --confirm-live --max-budget-usd 0.50 --cold
```

Optional flags:
- `--only sup-01-housing-standard,cnf-01-single-digit-ref` — run a specific subset.
- `--no-skeptic` — run an ablation with `skepticEnabled: false` to measure skeptic value.
- `--warm` / `--cold` — record cold vs warm condition in the report header.
- `--no-write` — print report summary to stdout without updating files.

## 4. Three-Way Comparison & Strict Accounting

`scripts/case-benchmark.ts` compares three systems on identical OCR text:
1. **Rules-only baseline** (`runRulesOnlyBaseline`): deterministic labelled-field regex parser with no model call.
2. **Single-prompt baseline** (`buildSinglePromptBaselineRequest`): one structured LLM prompt receiving both OCR texts with equal reference inputs, no local span anchoring, and no skeptic gate.
3. **PlainPaper V3 full pipeline** (`runFullPipelineCase`): M1 (`readCasePhotoBuffer`) → M2 (`createInitialCaseState` + `transitionCase` + `compareCase`) → M3 (`buildCaseDraft` + `verifyExportPermission`), plus active stale-export and unsupported-clause probes on every case.

Accounting rules enforced by `scoreCaseOutcomes`:
- **Numerators and denominators** are always reported explicitly.
- **Errors are never safe refusals:** runtime/OCR/API/parsing errors are recorded in `errors` and excluded from `correctAbstentions` credit.
- **`auto` is not a model identity:** any routed model equal to `'auto'` is rejected from `routedModels` and flagged in `unresolvedAutoRoutingCount`.
- **Missing provider cost** sets `totalCostUsd` and `costPerCaseUsd` to `null` rather than silently undercounting.
- **Sequential vs bounded parallel timing** alternates order (`seq→par` on even indices, `par→seq` on odd indices) on the same subset to remove warmup/cache bias.

## 5. Small-Sample Human Evaluation Protocol (Optional Pre-Submission Study)

- Recruit up to **5 consenting testers** using fictional printed envelopes (no personal paperwork).
- Counterbalance comparable bill+receipt tasks with and without PlainPaper V3.
- Ask three questions per task: (1) Which receipt belongs to the notice? (2) What remains unknown (specifically: is the balance confirmed paid)? (3) What would you send?
- Record anonymized errors and completion time; report strictly as small-sample observations (`n <= 5`), never as population accuracy claims.
