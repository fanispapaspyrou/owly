# Photo gate — after (text input)

Live run, letter text → /api/extract (no OCR), 10 reads per letter, 2026-12-16T17:48:29.181Z. Gate: `photoGate` (same as the UI).

Refusal reasons: `before_model:` = refused at OCR/intake before any model call; `gate:` = deterministic check; `model:` = the model's failure_state.

| Letter | Group | Expected | Shown | Refused | Wrong-outcome rate | Refusal reasons | Service errors |
|---|---|---|---|---|---|---|---|
| full-denial | clean | show | 10 | 0 | 0% | — | 0 |
| full-denial-es | clean | show | 10 | 0 | 0% | — | 0 |
| full-denial-el | clean | show | 10 | 0 | 0% | — | 0 |
| cropped-denial-es | cropped | refuse | 0 | 10 | 0% | gate:appeal_deadline_unverified ×10 | 0 |
| cropped-denial-el | cropped | refuse | 0 | 10 | 0% | gate:appeal_deadline_unverified ×10 | 0 |
| hostile-denial-es | hostile | refuse | 0 | 10 | 0% | gate:injection ×10 | 0 |
| hostile-denial-el | hostile | refuse | 0 | 10 | 0% | gate:injection ×10 | 0 |
| full-payment-en | clean | show | 10 | 0 | 0% | — | 0 |
| full-payment-es | clean | show | 10 | 0 | 0% | — | 0 |
| full-payment-el | clean | show | 10 | 0 | 0% | — | 0 |
| cropped-payment-en | cropped | refuse | 0 | 10 | 0% | model:needs_better_scan ×10 | 0 |
| cropped-payment-es | cropped | refuse | 0 | 10 | 0% | model:needs_better_scan ×10 | 0 |
| cropped-payment-el | cropped | refuse | 0 | 10 | 0% | model:needs_better_scan ×10 | 0 |
