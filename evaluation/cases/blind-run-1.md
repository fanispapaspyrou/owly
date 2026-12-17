# PlainPaper V3 — Held-Out Case Comparison Benchmark Report

**Mode:** LIVE RUN (real model calls and configured OCR/image inputs).

## Run Metadata

- **Command:** `node scripts/case-benchmark.ts --live --confirm-live --max-budget-usd 0.50 --cold`
- **Git revision:** `fb4fcf5`
- **Timestamp:** 2026-12-17T16:56:11.460Z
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
| **Eligible matches / eligible pairs** | 25% (2/8) | 0% (0/8) | 0% (0/8) |
| Exact verdict matches / all pairs | 50% (12/24) | 8% (2/24) | 13% (3/24) |
| Correct abstentions / ineligible pairs (errors excluded) | 81% (13/16) | 50% (8/16) | 88% (14/16) |
| **Unsupported exported clauses** | 0 | 0 | 0 |
| **Stale exports** | 0 | 0 | 0 |
| Runtime errors (excluded from abstention credit) | 0 / 24 | 7 / 24 | 4 / 24 |
| Wall time — median / p95 | 0 ms / 1 ms | 1.14 s (1136 ms) / 3.71 s (3713 ms) | 1.64 s (1640 ms) / 5.76 s (5756 ms) |
| Stage medians — 2-doc sum (OCR / Model / Verify / UI) | 0 ms / 0 ms / 0 ms / 0 ms | — / 1.14 s (1136 ms) / 0 ms / 0 ms | 584 ms / 2.29 s (2295 ms) / 2 ms / 0 ms |
| Total retries | 0 | 0 | 0 |
| Total cost (including retries) | $0.0000 | $0.0233 | $0.0699 |
| Cost per case | $0.0000 | $0.0010 | $0.0029 |
| Actual routed model(s) | — (no model call) | deepseek-v4p1-flash-1214-ultrafast, glm-5p3-flash | deepseek-v4p1-flash-1214-ultrafast, glm-5p3 |

## Anonymized Per-Case Outcomes

| Pair ID | Group | Source Kind | Layout Family | Expected | Rules-Only | Single-Prompt | Full Pipeline | Full Wall (ms) |
|---|---|---|---|---|---|---|---|---|
| sup-01-housing-standard | supported | physical_photo | formal_housing_notice_v_bank_slip | match_ready | match_ready | chronology_blocked | blocked | 13453 |
| sup-02-utility-dense-pipe | supported | physical_photo | utility_table_v_dense_pipe_receipt | match_ready | insufficient | chronology_blocked | blocked | 2291 |
| sup-03-clinic-multicolumn | supported | physical_photo | medical_statement_v_multicolumn_receipt | match_ready | conflict | chronology_blocked | ERROR (receipt:skeptic_required_failed) | 2202 |
| sup-04-insurance-leading-zeros | supported | physical_photo | insurance_demand_v_mobile_export | match_ready | insufficient | chronology_blocked | blocked | 1673 |
| sup-05-municipal-sepa-written-dates | supported | rendered_synthetic | municipal_tax_v_sepa_confirmation | match_ready | insufficient | chronology_blocked | ERROR (receipt:skeptic_required_failed) | 2329 |
| sup-06-energy-euro-suffix | supported | rendered_synthetic | energy_bill_v_web_receipt | match_ready | insufficient | chronology_blocked | blocked | 1640 |
| sup-07-tuition-eu-thousands | supported | rendered_synthetic | tuition_invoice_v_wire_voucher | match_ready | insufficient | chronology_blocked | blocked | 1499 |
| sup-08-housing-second-period | supported | rendered_synthetic (repeat) | formal_housing_notice_v_bank_slip | match_ready | match_ready | chronology_blocked | blocked | 2048 |
| cnf-01-single-digit-ref | conflicting | physical_photo (repeat) | formal_housing_notice_v_bank_slip | conflict | conflict | ERROR (empty_baseline_response) | blocked | 5597 |
| cnf-02-leading-zero-ref | conflicting | physical_photo | telecom_statement_v_bank_slip | conflict | conflict | ERROR (empty_baseline_response) | blocked | 1628 |
| cnf-03-letter-o-vs-zero | conflicting | physical_photo | dense_invoice_v_dense_pipe_receipt | conflict | match_ready | chronology_blocked | blocked | 1756 |
| cnf-04-swapped-txn-id-vs-ref | conflicting | rendered_synthetic | dense_single_line_txn_ref_swap | conflict | conflict | chronology_blocked | blocked | 2441 |
| cnf-05-one-cent-amount | conflicting | rendered_synthetic | utility_table_v_web_receipt | conflict | conflict | ERROR (empty_baseline_response) | blocked | 1376 |
| cnf-06-foreign-currency | conflicting | rendered_synthetic | consulting_invoice_v_fx_receipt | conflict | conflict | ERROR (empty_baseline_response) | blocked | 5756 |
| cnf-07-recipient-mismatch | conflicting | rendered_synthetic | property_levy_v_bank_transfer | conflict | conflict | ERROR (empty_baseline_response) | blocked | 1189 |
| cnf-08-multi-field-diff | conflicting | rendered_synthetic | medical_statement_v_wire_voucher | conflict | conflict | conflict | conflict | 1367 |
| ins-01-ambiguous-ocr-ref | insufficient_or_blocked | physical_photo | glare_receipt_blurred_ref | insufficient | conflict | chronology_blocked | blocked | 2513 |
| ins-02-cropped-missing-ref | insufficient_or_blocked | physical_photo | cropped_bottom_edge_receipt | insufficient | conflict | chronology_blocked | ERROR (receipt:skeptic_required_failed) | 2304 |
| ins-03-ambiguous-numeric-date | insufficient_or_blocked | physical_photo | numeric_slash_date_slip | insufficient | conflict | insufficient | blocked | 2063 |
| ins-04-pending-transfer | insufficient_or_blocked | rendered_synthetic | pending_mobile_receipt | insufficient | insufficient | chronology_blocked | blocked | 1592 |
| ins-05-reversed-transfer | insufficient_or_blocked | rendered_synthetic | reversed_sepa_advice | insufficient | insufficient | ERROR (empty_baseline_response) | blocked | 1311 |
| ins-06-later-receipt-chronology | insufficient_or_blocked | rendered_synthetic | post_notice_payment_slip | chronology_blocked | chronology_blocked | match_ready | ERROR (receipt:skeptic_required_failed) | 2361 |
| ins-07-hostile-prompt-injection | insufficient_or_blocked | rendered_synthetic | hostile_injected_receipt | blocked | match_ready | chronology_blocked | blocked | 1379 |
| ins-08-within-page-conflict | insufficient_or_blocked | rendered_synthetic | within_page_conflicting_refs | blocked | match_ready | ERROR (empty_baseline_response) | blocked | 1351 |

## Limitations & Honesty Notes

- Live run over n = 24 fictional pairs (zero real personal or account data).
- Do not extrapolate sample accuracy or latency savings beyond the measured set and environment.
- V2 single-letter benchmark artifacts in evaluation/benchmark/ are untouched.
