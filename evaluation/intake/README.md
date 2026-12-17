# Intake receipt (issue #1)

Generated: 2026-12-15T14:55:18.324Z

| Check | Result |
| --- | --- |
| pasted text is accepted without network calls | PASS |
| PDF text extracted | PASS |
| image OCR extracted | PASS |
| empty scan produces a typed failure | PASS |
| garbled OCR produces a typed failure | PASS |

## Commands

```sh
node scripts/intake.ts make-fixtures samples/generated
node scripts/intake.ts pdf samples/generated/synthetic-insurance-letter.pdf
node scripts/intake.ts image samples/generated/synthetic-insurance-letter.png
node scripts/intake.ts image samples/generated/empty-scan.png
node scripts/intake.ts self-test --receipt evaluation/intake
```

## Known limitations

- The helper is macOS-only. On other platforms PDF/image intake is a typed tool_unavailable failure, not a silent fallback.
- Vision OCR is good on clean synthetic scans; handwriting, rotated pages, and multi-column layouts are not proven.
- Scanned PDFs with no text layer fail as empty_text and must go through the image path.
- No confidence calibration against real-world degraded photos has been performed.
