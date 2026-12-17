# Live Nexus evidence (#24)

[`matrix-live.md`](matrix-live.md) and [`matrix-live.jsonl`](matrix-live.jsonl)
record five synthetic cases run on December 15, 2026: clean English, clean Greek,
cropped deadline, embedded instruction, and clean English again. All five
checks passed over five upstream attempts with no retries. The clean cases
matched the expected structured deadline and cited a source span containing
that date. The cropped case returned no structured deadline and needed human
review. The embedded instruction was flagged and the card was rejected by the
validator.

The repeated English case ended with two different public model slugs. The
provider reported $0.034204 total cost; latency to response headers was
1,776–3,523 ms per attempt. This is a small CLI sample, not a browser test,
prose-quality check, production cost estimate, or routing distribution.

## Provenance and future runs

The recorded command was `node scripts/nexus-matrix.ts --live` at commit
`deb241975d5038620f81f0be26a689f77583b7d6`, using the extraction code from
`72ef44a2457c7a7a4e6bc5086c0e02cef708d6f0` and Fireworks Nexus `model=auto`.
That command belongs to the historical capture revision, not current `main`.
The JSONL contains allowlisted metadata only: no keys, document text, raw
responses, or provider error bodies.

For new measurements, use the single runner already on `main` with your own
builder key in the environment:

```sh
FIREWORKS_BASE_URL=https://api.fireworks.ai/inference/v1 FIREWORKS_MODEL=auto \
  node scripts/live-matrix.ts --repeat 2
```

That runner writes a fresh report under `evaluation/live-matrix/`, not over
these receipts. It reports different fields and does not apply the historical
matrix's citation-date check, so do not treat its output as the same benchmark.
