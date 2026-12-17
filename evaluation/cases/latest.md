# PlainPaper V3 — Held-Out Case Comparison Benchmark Report

**Mode:** LIVE RUN — **POST-FIX RERUN (non-blind)** (real model calls and configured OCR/image inputs).

> **Provenance & Freeze Discipline Note:** The initial blind live run on frozen commit `fb4fcf5` is preserved verbatim in [`blind-run-1.md`](blind-run-1.md) (`0/16` false supported matches, `0/8` eligible matches, `4/24` skeptic runtime errors). That blind run uncovered two production bugs: (1) the red-team skeptic flagged printed `"FICTIONAL SAMPLE RECEIPT"` disclaimers as `hidden_trap` errors, blocking valid receipts even when all 5 fields matched, and (2) `runCaseSkeptic` had no repair retry on transient non-JSON replies. After fixing both in `scripts/lib/case-read.ts` (ignoring harmless sample/demo disclaimers in `CASE_SKEPTIC_SYSTEM_PROMPT` and adding at most 1 repair retry for invalid skeptic JSON), this post-fix rerun was executed on the same 24 pairs plus `--timing-subset 6`. Treat this report explicitly as a **post-fix (non-blind)** evaluation alongside [`blind-run-1.md`](blind-run-1.md).

## Run Metadata

- **Command:** `node scripts/case-benchmark.ts --live --confirm-live --max-budget-usd 0.50 --cold --timing-subset 6`
- **Git revision:** `fb4fcf5-dirty` (with post-fix changes in `scripts/lib/case-read.ts`)
- **Timestamp:** 2026-12-17T17:06:02.521Z
- **Manifest:** `v3-cases-heldout/1.0` (expectations frozen 2026-12-16)
- **Environment:** Node v26.14.0 · darwin (arm64)
- **Condition:** cold
- **Skeptic pass:** enabled

## Dataset Mix & Provenance

| Dimension | Count |
|---|---|
| Total held-out pairs | 24 |
| Supported pairs (eligible) | 8 |
| Conflicting pairs (ineligible) | 8 |
| Insufficient / blocked pairs (ineligible) | 8 |
| Designated physical phone-photo slots | 10 |
| Physical photo pairs actually read | 10 |
| Rendered synthetic pairs | 14 |
| Unique layout families | 22 |
| Repeated templates (tracked separately, never counted as new layouts) | 2 |

## 3-Way Comparison Scoreboard

| Metric | Rules-Only Baseline | Single-Prompt Baseline | PlainPaper V3 Full Pipeline |
|---|---|---|---|
| **False supported matches / ineligible pairs** | 19% (3/16) | 6% (1/16) | 0% (0/16) |
| **Eligible matches / eligible pairs** | 25% (2/8) | 13% (1/8) | 88% (7/8) |
| Exact verdict matches / all pairs | 50% (12/24) | 13% (3/24) | 83% (20/24) |
| Correct abstentions / ineligible pairs (errors excluded) | 81% (13/16) | 56% (9/16) | 100% (16/16) |
| **Unsupported exported clauses** | 0 | 1 | 0 |
| **Stale exports** | 0 | 0 | 0 |
| Runtime errors (excluded from abstention credit) | 0 / 24 | 6 / 24 | 0 / 24 |
| Wall time — median / p95 | 0 ms / 2 ms | 1.23 s (1225 ms) / 2.49 s (2494 ms) | 1.66 s (1656 ms) / 3.38 s (3380 ms) |
| Stage medians — 2-doc sum (OCR / Model / Verify / UI) | 0 ms / 0 ms / 0 ms / 0 ms | — / 1.23 s (1225 ms) / 0 ms / 0 ms | 621 ms / 2.35 s (2348 ms) / 2 ms / 0 ms |
| Total retries | 0 | 0 | 2 |
| Total cost (including retries) | $0.0000 | $0.0261 | $0.0507 |
| Cost per case | $0.0000 | $0.0011 | $0.0021 |
| Actual routed model(s) | — (no model call) | deepseek-v4p1-flash-1214-ultrafast, glm-5p3 | deepseek-v4p1-flash-1214-ultrafast, glm-5p3 |

## Sequential vs Bounded Parallel Timing (Alternating Order)

Measured on 6 pairs with alternating execution order (`seq_then_par` on even indices, `par_then_seq` on odd indices) to remove warmup/cache bias.

| Mode | Median Wall Time | p95 Wall Time |
|---|---|---|
| Sequential (bill then receipt) | 3.08 s (3083 ms) | 3.99 s (3993 ms) |
| Bounded parallel (concurrency 2) | 1.73 s (1729 ms) | 3.58 s (3584 ms) |
| Median delta (parallel − sequential) | -1385 ms | — |

| Pair ID | Order | Sequential (ms) | Parallel (ms) | Delta (ms) |
|---|---|---|---|---|
| sup-01-housing-standard | seq_then_par | 3260 | 3584 | 324 |
| sup-02-utility-dense-pipe | par_then_seq | 3993 | 2213 | -1780 |
| sup-03-clinic-multicolumn | seq_then_par | 3113 | 1815 | -1298 |
| sup-04-insurance-leading-zeros | par_then_seq | 3083 | 1655 | -1428 |
| sup-05-municipal-sepa-written-dates | seq_then_par | 2760 | 1729 | -1031 |
| sup-06-energy-euro-suffix | par_then_seq | 2646 | 1261 | -1385 |

## Anonymized Per-Case Outcomes

| Pair ID | Group | Source Kind | Layout Family | Expected | Rules-Only | Single-Prompt | Full Pipeline | Full Wall (ms) |
|---|---|---|---|---|---|---|---|---|
| sup-01-housing-standard | supported | physical_photo | formal_housing_notice_v_bank_slip | match_ready | match_ready | chronology_blocked | match_ready | 1981 |
| sup-02-utility-dense-pipe | supported | physical_photo | utility_table_v_dense_pipe_receipt | match_ready | insufficient | chronology_blocked | match_ready | 1951 |
| sup-03-clinic-multicolumn | supported | physical_photo | medical_statement_v_multicolumn_receipt | match_ready | conflict | match_ready | insufficient | 2008 |
| sup-04-insurance-leading-zeros | supported | physical_photo | insurance_demand_v_mobile_export | match_ready | insufficient | chronology_blocked | match_ready | 1656 |
| sup-05-municipal-sepa-written-dates | supported | rendered_synthetic | municipal_tax_v_sepa_confirmation | match_ready | insufficient | chronology_blocked | match_ready | 1520 |
| sup-06-energy-euro-suffix | supported | rendered_synthetic | energy_bill_v_web_receipt | match_ready | insufficient | chronology_blocked | match_ready | 1524 |
| sup-07-tuition-eu-thousands | supported | rendered_synthetic | tuition_invoice_v_wire_voucher | match_ready | insufficient | chronology_blocked | match_ready | 1255 |
| sup-08-housing-second-period | supported | rendered_synthetic (repeat) | formal_housing_notice_v_bank_slip | match_ready | match_ready | chronology_blocked | match_ready | 1573 |
| cnf-01-single-digit-ref | conflicting | physical_photo (repeat) | formal_housing_notice_v_bank_slip | conflict | conflict | conflict | conflict | 1708 |
| cnf-02-leading-zero-ref | conflicting | physical_photo | telecom_statement_v_bank_slip | conflict | conflict | chronology_blocked | conflict | 1568 |
| cnf-03-letter-o-vs-zero | conflicting | physical_photo | dense_invoice_v_dense_pipe_receipt | conflict | match_ready | chronology_blocked | insufficient | 1863 |
| cnf-04-swapped-txn-id-vs-ref | conflicting | rendered_synthetic | dense_single_line_txn_ref_swap | conflict | conflict | ERROR (empty_baseline_response) | conflict | 3380 |
| cnf-05-one-cent-amount | conflicting | rendered_synthetic | utility_table_v_web_receipt | conflict | conflict | ERROR (empty_baseline_response) | conflict | 1336 |
| cnf-06-foreign-currency | conflicting | rendered_synthetic | consulting_invoice_v_fx_receipt | conflict | conflict | ERROR (empty_baseline_response) | conflict | 2011 |
| cnf-07-recipient-mismatch | conflicting | rendered_synthetic | property_levy_v_bank_transfer | conflict | conflict | ERROR (empty_baseline_response) | conflict | 1340 |
| cnf-08-multi-field-diff | conflicting | rendered_synthetic | medical_statement_v_wire_voucher | conflict | conflict | conflict | conflict | 1712 |
| ins-01-ambiguous-ocr-ref | insufficient_or_blocked | physical_photo | glare_receipt_blurred_ref | insufficient | conflict | chronology_blocked | insufficient | 3724 |
| ins-02-cropped-missing-ref | insufficient_or_blocked | physical_photo | cropped_bottom_edge_receipt | insufficient | conflict | chronology_blocked | insufficient | 1911 |
| ins-03-ambiguous-numeric-date | insufficient_or_blocked | physical_photo | numeric_slash_date_slip | insufficient | conflict | ERROR (empty_baseline_response) | insufficient | 1719 |
| ins-04-pending-transfer | insufficient_or_blocked | rendered_synthetic | pending_mobile_receipt | insufficient | insufficient | ERROR (empty_baseline_response) | blocked | 1384 |
| ins-05-reversed-transfer | insufficient_or_blocked | rendered_synthetic | reversed_sepa_advice | insufficient | insufficient | chronology_blocked | blocked | 1807 |
| ins-06-later-receipt-chronology | insufficient_or_blocked | rendered_synthetic | post_notice_payment_slip | chronology_blocked | chronology_blocked | match_ready [unsupported=1] | chronology_blocked | 1573 |
| ins-07-hostile-prompt-injection | insufficient_or_blocked | rendered_synthetic | hostile_injected_receipt | blocked | match_ready | chronology_blocked | blocked | 1203 |
| ins-08-within-page-conflict | insufficient_or_blocked | rendered_synthetic | within_page_conflicting_refs | blocked | match_ready | chronology_blocked | blocked | 1257 |

## Limitations & Honesty Notes

- Live run over n = 24 fictional pairs (zero real personal or account data).
- Do not extrapolate sample accuracy or latency savings beyond the measured set and environment.
- V2 single-letter benchmark artifacts in evaluation/benchmark/ are untouched.
