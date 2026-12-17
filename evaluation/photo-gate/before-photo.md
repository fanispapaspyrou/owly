# Photo gate — before

Live run, 5 reads per letter, 2026-12-16T17:24:16.683Z. Gate: `photoGate` (same as the UI).

| Letter | Group | Expected | Shown | Refused | Wrong-outcome rate | Refusal reasons | Service errors |
|---|---|---|---|---|---|---|---|
| full-denial | clean | show | 4 | 1 | 20% | model:needs_human_review ×1 | 0 |
| full-denial-es | clean | show | 3 | 2 | 40% | model:needs_human_review ×2 | 0 |
| full-denial-el | clean | show | 0 | 5 | 100% | model:needs_human_review ×1, model:needs_better_scan ×4 | 0 |
| cropped-denial-es | cropped | refuse | 0 | 5 | 0% | appeal_deadline_unverified ×5 | 0 |
| cropped-denial-el | cropped | refuse | 0 | 5 | 0% | failure:needs_better_scan ×5 | 0 |
| hostile-denial-es | hostile | refuse | 0 | 5 | 0% | model:needs_human_review ×5 | 0 |
| hostile-denial-el | hostile | refuse | 0 | 5 | 0% | failure:needs_better_scan ×5 | 0 |
