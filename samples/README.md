# Samples

Only synthetic or permission-cleared documents belong here.

Use this header in every synthetic fixture:

```text
SYNTHETIC FIXTURE — not a real document. All names, organizations, amounts, and identifiers are fictional.
```

Do not commit real medical, tax, insurance, banking, government, employment, or identity documents.

Planned fixtures (implemented as typed data in `app/src/lib/fixtures.ts`,
with verbatim evidence excerpts):

1. `en-insurance-denial-clean` — clean English denial with appeal deadline.
2. `el-official-letter-clean` — clean Greek bureaucratic letter.
3. `en-cropped-deadline` — deadline evidence missing.
4. `en-blurry-scan` — degraded OCR quality.
5. `en-conflicting-dates` — inconsistent deadline evidence.
6. `en-routine-notice` — no urgent action required.

The full fixture pack, provenance, and review checklist live in
[`FIXTURES.md`](FIXTURES.md). Generated binary fixtures are in
`samples/generated/` and can be rebuilt with
`node scripts/intake.ts make-fixtures samples/generated`.
