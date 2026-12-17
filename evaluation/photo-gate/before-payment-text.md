# Photo gate — before-payment (text input)

Live run, letter text → /api/extract (no OCR), 5 reads per letter, 2026-12-16T17:43:34.679Z. Gate: `photoGate` (same as the UI).

Refusal reasons: `before_model:` = refused at OCR/intake before any model call; `gate:` = deterministic check; `model:` = the model's failure_state.

| Letter | Group | Expected | Shown | Refused | Wrong-outcome rate | Refusal reasons | Service errors |
|---|---|---|---|---|---|---|---|
| full-payment-en | clean | show | 5 | 0 | 0% | — | 0 |
| full-payment-es | clean | show | 5 | 0 | 0% | — | 0 |
| full-payment-el | clean | show | 2 | 3 | 60% | model:needs_human_review ×3 | 0 |
| cropped-payment-en | cropped | refuse | 0 | 5 | 0% | model:needs_human_review ×2, model:needs_better_scan ×3 | 0 |
| cropped-payment-es | cropped | refuse | 0 | 5 | 0% | model:needs_human_review ×5 | 0 |
| cropped-payment-el | cropped | refuse | 1 | 4 | 20% | model:needs_human_review ×4 | 0 |
