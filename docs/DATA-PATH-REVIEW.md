# Runtime data path and privacy posture (issue #10)

Reviewed: 2026-12-15. Scope: the original **sample-only** browser build.

For the current opt-in live browser path, see [Live runtime](LIVE-RUNTIME.md).
When live reading is enabled, submitted text passes through a local proxy to
Fireworks AI. This review does not establish Fireworks data retention. Use
only fictional documents in the demo.

## Summary

The demo build processes documents **in memory, in the browser**. There is no
account, no database, no analytics, and no server. Nothing is written to
`localStorage`, cookies, or IndexedDB. The only outbound copy is what the user
explicitly asks for: the "Copy text" button writes a review summary to the
system clipboard.

## Step-by-step data path

1. **Input.** The user pastes text or chooses a synthetic sample letter.
   - Pasted text lives in React state only. Reloading the page discards it.
   - Uploaded `.txt`/`.md` files are read with `FileReader`-equivalent
     `file.text()` and kept in the same in-memory state. PDF/photo upload is
     not implemented in the browser in this build.
2. **Local intake (separate CLI, optional).** `scripts/intake.ts` runs on the
   builder's machine. It passes text to a Swift helper that uses macOS PDFKit
   and Vision. It does not make network calls and writes only the synthetic
   fixtures it generates under `samples/generated/`.
3. **Extraction.** In the demo build, extraction is a deterministic mock over
   committed synthetic fixtures. No model is called, so no document text
   leaves the machine during a demo.
4. **Live model path (not enabled by default).** `scripts/fireworks-extract.ts`
   would send the document text to the Fireworks inference API over HTTPS,
   authenticated with a builder-owned key from `FIREWORKS_API_KEY`. The
   receipt stores a SHA-256 of the document and response metadata, not the
   document. This path is not wired into the browser UI.
5. **Validation.** All checks run locally in plain TypeScript: schema shape,
   verbatim evidence spans, date/amount parsing and conflicts, missing fields,
   and prompt-injection patterns.
6. **Display.** The card and the original text render in the browser. Evidence
   highlighting is local text matching.
7. **Export.** Export requires an explicit checkbox approval. The resulting
   text stays in the page until the user copies it. The app never sends,
   files, pays, or calls a portal.

## Storage behavior

| Location | What is stored | Retention |
| --- | --- | --- |
| Browser memory | Pasted text, extraction result, UI state | Until reload |
| Browser storage APIs | Nothing | — |
| Server | No server exists in this build | — |
| CLI intake | Only generated synthetic fixtures | Until deleted |
| Evaluation receipts | Metadata, hashes, synthetic fixture ids | In git |

## Logging and redaction

- The web app has no logging, telemetry, or error reporting.
- CLI scripts print JSON to stdout for the operator. Receipts contain fixture
  ids, timestamps, latency, and a document hash — not document text.
- Fireworks receipts store the model response text for debugging. They must
  only ever be produced from synthetic fixtures in this repository.

## Sensitive-data risks and mitigations

| Risk | Mitigation |
| --- | --- |
| Real letter pasted during a demo | Demo uses committed synthetic fixtures; README and footer warn against real documents |
| Document text in model provider logs | Live path is opt-in, documented, and not part of the default demo; only synthetic fixtures are used |
| Accidental persistence | No storage APIs are used; no server exists |
| Clipboard leakage | Copy is user-initiated after reading a preview |
| Secrets in git | `.env*` ignored; harness reads `FIREWORKS_API_KEY` from the environment only |
| Receipts containing personal data | Receipts hash document text and reference synthetic fixture ids only |

## Honest limitations

- A live Fireworks call would send document text to a third party. That is
  inherent to model inference and is stated in the UI copy when the live
  adapter is enabled.
- Clipboard contents are controlled by the operating system after copying.
- Browser extensions and the OS can observe anything displayed on screen.
- No independent security audit has been performed.

## Follow-up issues created

- Live Fireworks adapter is not wired into the browser (issue #2 covers the
  harness; wiring is future work).
- Browser PDF/photo intake is not implemented; local intake proves the
  extraction path only (issue #1).
- A production build would need explicit retention policy, user deletion, and
  provider data-processing terms review.

---

## V3 Case Investigation data path (reviewed 2026-12-17)

Scope: the local macOS V3 **Compare a bill & receipt** path (`POST /api/case/read`)
built on top of the existing loopback proxy (`scripts/live-server.ts`) and local
Vision OCR helper (`scripts/lib/photo-ocr.ts`).

### Data flow

```text
Browser memory (React CaseState + Blob URLs; no localStorage/IndexedDB/cookies)
  │  POST /api/case/read  (raw JPEG/PNG bytes + x-plainpaper-case-role header)
  ▼
Vite dev proxy  explicit route /api/case/read → 127.0.0.1:8787
  (gated on VITE_PLAINPAPER_JUDGE_PHOTO=1 + host 127.0.0.1 in app/vite.config.ts;
   API key never reaches the browser)
  ▼
Local loopback proxy (scripts/live-server.ts, bound to 127.0.0.1 only)
  ├─ 1. Byte/header limits + SHA-256 digest in memory (rejections never call Fireworks)
  ├─ 2. Local macOS Vision OCR (scripts/lib/photo-ocr.ts):
  │      writes photo to a private mkdtemp directory on local disk, runs Swift Vision
  │      helper with a bounded timeout, and deletes the temp directory in `finally`
  │      (including on timeout or failure). Raw image bytes never leave localhost.
  ├─ 3. Fireworks AI HTTPS API (https://api.fireworks.ai/inference/v1):
  │      receives OCR text + V3 extractor/skeptic system prompts only (authenticated
  │      server-side via FIREWORKS_API_KEY). Never receives raw image bytes.
  └─ 4. Local deterministic anchoring & schema/hostile checks:
         maps quoted evidence to UTF-16 spans and OCR PhotoLine boxes locally; returns
         CaseDocumentWire + sanitized CaseExtractionReceipt to the browser.
```

### Verified storage, logging, and retention posture

| Location | What lives there | Retention & cleanup |
| --- | --- | --- |
| Browser memory | Active `CaseState`, orientation-corrected still Blob URLs, derived findings/draft | Until slot replacement, **Clear case**, or page reload; Blob URLs revoked via `URL.revokeObjectURL` on replace/clear |
| Browser storage APIs | Nothing (`localStorage`, `sessionStorage`, IndexedDB, cookies unused) | — |
| Local proxy memory (`scripts/live-server.ts`) | Raw upload buffer and OCR text for one in-flight request | Garbage-collected after response |
| Local temp disk (`scripts/lib/photo-ocr.ts`) | One image file inside `mkdtemp` for macOS Vision OCR | Removed unconditionally in `finally` (tested for normal completion and timeouts) |
| Server stdout logs (`scripts/live-server.ts`) | Sanitized JSON only: `at`, `event`, `ok`, `accepted`/`outcome`, `mode`, `routed_model`, `latency_ms`, `cost_usd`, `retries` | Operator terminal only; **no** image bytes, OCR text, filenames, prompts, secrets, or trace IDs |
| Fireworks AI (external third party) | OCR text and extraction/skeptic prompts sent over HTTPS | Governed by Fireworks AI provider terms; **not independently audited or zero-retention verified here** |
| CLI evaluation receipts (`evaluation/`) | Sanitized per-case metadata, hashes, and synthetic fixture IDs | Git (synthetic/fictional cases only — never run CLI receipt capture on real personal paperwork) |

### Privacy disclosure and honest limits

- Before upload, the V3 UI must disclose that OCR runs locally on this Mac while extracted OCR text is sent to Fireworks AI for structured reading, and warn users to use fictional or permission-cleared documents only.
- Already copied clipboard text or printed/saved PDFs cannot be recalled by PlainPaper after export.
- Do not claim zero third-party data retention or production privacy compliance on the basis of this local review.

### Live-call budget and benchmark operator (M0 governance)

- **Default rule:** zero paid live Fireworks API calls without explicit owner clearance. All M0/M2/M3/M4 unit and contract tests run strictly offline against `tests/case-fixtures.ts` and stubbed upstreams.
- **Live-call budget:** **$2.00 USD hard cap** across M1 live photo validation and the M6 24-pair benchmark + ablations (tracked via provider-reported `cost_usd` in sanitized receipts; stop and ask owner if cap is approached or if `cost_usd` is unreported).
- **Benchmark operator:** Project owner / designated local operator runs M6 live suites on macOS after held-out expectations are frozen.
