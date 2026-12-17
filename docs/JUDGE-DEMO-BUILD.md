# PlainPaper judge demo: build handoff

**Local judge cut, not a public capability.** The owner approved synthetic
JPEG/PNG desktop uploads on loopback with mocked Fireworks. The default
browser and production build remain text-only under
[Decision 0003](decisions/0003-v1-text-only-browser-intake.md). See the
[product spec](PRODUCT-SPEC.md) and the [local test commands](../evaluation/judge-demo/README.md).
Phone access, live rehearsal, and public claims still require separate approval.
The [demo runbook](JUDGE-DEMO-RUNBOOK.md) is the shared acceptance scenario.

**Product promise:** PlainPaper shows you what a letter says, where it says it,
and what to double-check before you pay, call, or miss a deadline. The demo is
for someone handling confusing medical mail for themselves or a family member.
Do not promise scam detection, letter authentication, or verified payments.

## Build order and agent lanes

A and C can start in parallel once the fixture inputs and field interfaces are
agreed. B can start against a small geometry fixture while A builds intake.
D owns the final browser flow and brings the lanes together. Each lane should
hand off a patch, verification command and result, and any remaining limits.

### A — P0: Capture one page and preserve OCR geometry

- Own `scripts/intake/main.swift`, `scripts/intake.ts`, the photo/proxy data
  path, and `app/src/components/Intake.tsx`. Reuse the macOS Vision helper
  and existing text extraction path rather than adding an OCR vendor.
- Provide phone camera capture with a file-picker fallback; let desktop users
  upload the same photo. Freeze and preview the page; let the user retake or
  cancel. Preserve pasted text and sample playback. Start with JPEG and PNG;
  show recovery for unsupported formats, oversized files, and unreadable photos.
- For the demo, a phone may connect to the macOS host running local OCR; it
  isn't standalone phone OCR. Keep the extraction proxy loopback-only. Serve
  the phone UI over an approved restricted origin with access controls covering
  both the UI and its forwarded API routes. Verify that an unauthorized device
  cannot invoke extraction. Use desktop upload if restricted phone access is
  not ready; do not open an unauthenticated dev server to the internet.
- Agree on an internal interface before coding: OCR returns the exact joined
  text used for validation plus ordered lines with text offsets and normalized
  rectangles. Use the displayed, orientation-corrected image as the coordinate
  space. Agree on offset units with B (browser string offsets are UTF-16).
- Enforce server-side upload-byte and decoded-image-size limits and an OCR
  timeout. Process in memory or clean up temporary inputs on success, failure,
  and timeout. Tell users that the image goes to the demo host for OCR and that
  OCR text can go to Fireworks for live extraction. No raw photos, text, or
  identifiers in logs.
- **Accept when:** the same synthetic page works in the loopback desktop browser,
  rotated photos stay aligned, and a blank or unsupported image gives
  a useful recovery message without an upstream extraction call. Verify physical
  phone capture separately only if phone access is approved.

### B — P0: Tap a checked fact to zoom to the ink

- Own `app/src/components/SourceDocument.tsx` and the image viewer. Keep
  existing text evidence and keyboard/screen-reader access. Coordinate result
  layout changes with D rather than editing the same component in parallel.
- Map already-validated text spans back to the OCR lines they overlap. Highlight
  all relevant lines and pan/zoom to them on the still photo. Do not ask the
  model for coordinates, guess at ambiguous matches, or place a box when no
  geometry is available. Fall back to verified source text where appropriate.
- Prioritize the appeal deadline and printed phone number; support amounts when
  mapped. Use distinct labels such as **Found in letter** and **Couldn’t confirm**.
  Never style source presence as trustworthiness or use an AI confidence badge.
- Keep focus on the triggering control, announce the excerpt, honor reduced
  motion, and retain high contrast and large text. Highlighting must not rely on
  color alone.
- **Accept when:** each fact opens the actual printed line at phone and desktop
  sizes; keyboard users can reach and activate the same controls; a cropped date
  or an ambiguous occurrence never produces a misleading box.

### C — P0: Independently compare one printed contact

- Own comparison logic, fixtures, the contact-check component, and extraction
  and verifier contract changes. Agree on uniqueness and span behavior with B,
  and result composition with D. For photo-linked facts, resolve repeated quotes
  unambiguously or withhold the box; the first text match alone isn't proof.
  Derive the comparison phone from its uniquely grounded excerpt, not an
  unverified model value. Use deterministic normalization under a known region;
  never trust a sender identity inferred only from letter text.
- Use a small team-maintained **synthetic reference directory**, separate from
  the letters. Use the known demo issuer as the reference context, selected
  independently of the document; label the directory and the issuer as fictional.
  Do not build a general search agent, send letter data to a registry, follow
  links or QR codes found in a letter, or dial demo numbers.
- Show the number from the letter and the reference number side by side, with
  source and status. **Mismatch:** don't use the printed number yet; find the
  organization's contact through an independent channel. **Match:** contact
  matches the reference; this does not authenticate the letter. **Not checked:**
  no comparable number or reference; no green light. Use reserved fictional
  numbers and keep the demo free of real records or identifiers.
- **Accept when:** match, mismatch, missing reference, repeated quotes, and a
  model phone that disagrees with its quote all behave as specified. A mismatch
  never becomes “scam confirmed,” and a match never becomes “safe to pay.”

### D — P0: Integrate, measure, and rehearse

- Own app/result composition, demo fixture coordination, and browser acceptance.
  Preserve origin labels for live extraction versus sample playback. The contact
  reference has its own provenance label; a live AI read does not make the
  synthetic directory live or official.
- Measure from capture confirmation or file acceptance to first rendered,
  checked fact and to the final rendered card (including contact-check status).
  If both appear together, show one honest elapsed time. Include OCR, network,
  validation, and rendering; do not substitute response-header latency. Record
  device, fixture, mode, timings and outcome for repeated runs. Mark retries,
  refusals and playback separately; don't promise a fixed time.
- Preserve the existing action-card and refusal paths. On an unreadable deadline,
  offer a concrete retake instruction. On an upstream failure, say live reading
  didn't complete and offer a separately labeled sample; never silently replay.
- **Accept when:** the three runbook cases pass back-to-back on the demo setup,
  twice, with no hand-edited output or misleading timing. Capture a short receipt
  with outcomes plus phone/desktop screenshots using only synthetic content.

### P1 — Read the checked card aloud

Only start after P0 rehearses cleanly. Make speech user-initiated and stoppable;
read the same checked facts, uncertainty, and next step the card shows. Don't
auto-play, generate a second interpretation, or ship letter data to a new voice
service. Preserve the existing screen-reader path whether speech is available
or not. Accept when stop/restart works and reading a new letter cannot play the
old card. Keep the feature muted in the video unless rules have been confirmed.

## Cut list and fallback

- Out: multi-page/PDF intake, continuous camera overlays, shoebox batch triage,
  payment calendars, IBAN ownership, broad registries, payments, and automated
  submission. Keep the existing appeal draft out of the main cut.
- If phone-to-host capture is flaky, rehearse desktop upload of the printed
  letter's photo. If photo evidence or live reading is not reliable, fall back
  to the existing text demo and label sample playback; do not imply photo
  support or present a manufactured timer.
- No new dependency or external service without approval. For any proposed
  service, describe the CLI, MCP server, or skill, what data would leave the
  device, and why the existing local path is insufficient.

## How we'll verify

- Run `npm test` (requires loopback for proxy tests) and `npm run build:web`.
  Add targeted coverage for fact-to-box mapping, contact comparison outcomes,
  and refusal behavior in the implementation lanes.
- Run the [three-case rehearsal](JUDGE-DEMO-RUNBOOK.md) twice on the actual
  demo setup after live approval. Use desktop unless phone access is approved
  and verified. Verify rotated geometry, keyboard activation, high contrast,
  large text, reduced motion, and screen-reader announcement of evidence and status.
- Save screenshots and elapsed-time receipts; inspect them for secret or personal
  data. Check the final claims against what is visibly demonstrated.
