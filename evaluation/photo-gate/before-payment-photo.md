# Photo gate — before-payment (photo input)

Live run, rendered photo → OCR → /api/photo, 5 reads per letter, 2026-12-16T18:10:50.206Z. Gate: `photoGate` (same as the UI).

Refusal reasons: `before_model:` = refused at OCR/intake before any model call; `gate:` = deterministic check; `model:` = the model's failure_state.

| Letter | Group | Expected | Shown | Refused | Wrong-outcome rate | Refusal reasons | Service errors |
|---|---|---|---|---|---|---|---|
| full-payment-en | clean | show | 3 | 0 | INCOMPLETE (0% of 3) | — | 2 |
| full-payment-es | clean | show | 3 | 2 | 40% | model:needs_human_review ×2 | 0 |
| full-payment-el | clean | show | 0 | 5 | 100% | before_model:needs_better_scan ×5 | 0 |
| cropped-payment-en | cropped | refuse | 2 | 3 | 40% | model:needs_human_review ×3 | 0 |
| cropped-payment-es | cropped | refuse | 0 | 5 | 0% | model:needs_human_review ×5 | 0 |
| cropped-payment-el | cropped | refuse | 0 | 5 | 0% | before_model:needs_better_scan ×5 | 0 |
