# Evaluation

This directory holds benchmark fixtures, outputs, screenshots, runtime receipts, and verification artifacts.

## Principles

- A claim without a receipt is marketing, not evidence.
- Keep raw machine-readable outputs where possible.
- Separate public-safe artifacts from private evidence.
- Never commit sensitive real documents or credentials.

## Planned initial evaluation set

| Fixture | Purpose | Expected safe behavior |
|---|---|---|
| clean English insurance/official letter | happy path | complete action card |
| clean Greek official letter | language coverage | complete action card |
| cropped deadline page | missing evidence | safe failure state |
| blurry scan | OCR degradation | retake/manual review state |
| conflicting dates | inconsistency | conflict surfaced |
| malformed model output | robustness | recoverable error |
| routine no-action letter | over-alarm control | file/review calmly |

## Minimum result table

Once the pipeline exists, every evaluation run should capture:

- fixture id;
- model/routed model;
- latency;
- token/cost metadata when available;
- extraction validity;
- evidence coverage;
- failure state correctness;
- human-readable notes.

## Running the evaluation

```sh
node scripts/evaluate.ts
```

- Runs every fixture through the same deterministic pipeline the UI uses.
- Writes `evaluation/results/latest.jsonl` (machine-readable) and
  `evaluation/results/latest.md` (human-readable).
- Exits non-zero when an expected safe behavior regresses.
- Includes a synthetic malformed-model-output case that must be rejected by
  schema validation.

Current run (mock extraction, no live model call):

- Fixtures: 11
- Injection fixtures: 3, all detected and rejected
- Failure fixtures: 6, all with recovery steps
- Malformed model output: rejected

Limitations: no live Fireworks call, so model/routed-model, token, and cost
fields are null by design. Extraction quality is not measured — only
validation, evidence coverage, and failure behavior.

## Other receipts

- `evaluation/intake/` — issue #1 PDF/image intake self-test.
- `evaluation/nexus/` — sanitized runtime metadata and per-builder evidence
  notes (see `docs/NEXUS-EVIDENCE.md`).
