# PlainPaper Access product spec

## Problem

Official documents often use defensive, compressed, or legalistic language. People who are tired, blind or low-vision, reading in a second language, cognitively overloaded, or simply unfamiliar with bureaucracy can miss deadlines, pay incorrect amounts, ignore real obligations, or panic over routine letters.

Existing tools usually do one of two things:

- read or summarize the document, but do not turn it into safe action;
- extract actions, but hide uncertainty and make verification difficult.

## Product thesis

A useful system must make the next action obvious while making the evidence boundary visible.

The product should never imply certainty it cannot support.

## Target users

Primary:

- seniors and caregivers handling official mail;
- immigrants and second-language readers;
- low-literacy readers;
- blind and low-vision users;
- people with cognitive disabilities or attention fatigue.

Secondary:

- ordinary people facing insurance, tax, hospital, utility, rental, school, or government documents.

## Core user story

A person receives a threatening-looking letter. They paste its text (v1 prototype; photo and PDF are roadmap). Within seconds they see:

- what it is;
- whether it needs action;
- the exact next steps;
- the deadline and consequence;
- the amount and sender if present;
- which lines in the original support those facts;
- anything the system could not verify.

### Optional next step

For one supported task type, the card can lead into a guided action workflow on a permissioned or mock portal: explain each field, draft only values the user approves, stop before submission, and show a receipt. This is stretch scope with explicit kill criteria; see [`decisions/0002-plainpaper-plus-action.md`](decisions/0002-plainpaper-plus-action.md).

## V1 input types

- pasted text or a `.txt` file (browser demo).

Not in the v1 browser demo, by decision
[0003](decisions/0003-v1-text-only-browser-intake.md):

- PDF and phone photo/scanned image. Local extraction is proven by the macOS
  intake CLI (`evaluation/intake/`). A separate, owner-approved local judge cut
  allows one synthetic JPEG/PNG at a time on the loopback macOS host when
  photo intake is explicitly enabled in the dev UI and proxy. The production
  browser build stays text-only. The local cut has no
  photo-mode sharing or appeal prefill, and no approved phone origin. Desktop
  upload is the fallback. This exception is not a public v1 capability claim.

English and Greek fixtures first.

## V1 output contract

The action card should contain these fields, even if some are `null` or `unknown`:

```json
{
  "document_type": "string|null",
  "summary_plain_language": "string",
  "urgency": "act_now|act_soon|review|file_only|unknown",
  "deadline": {
    "date": "ISO-date|null",
    "evidence": "string|null",
    "confidence": "high|medium|low|unknown"
  },
  "amounts": [],
  "sender": {"name": "string|null", "evidence": "string|null"},
  "required_actions": [],
  "things_not_to_do": [],
  "warning_signs": [],
  "questions_for_a_human": [],
  "evidence_links": [],
  "uncertainties": [],
  "failure_state": "none|needs_better_scan|needs_human_review|conflicting_information"
}
```

Exact schema can evolve, but `unknown` must be representable. Do not force the model to invent values.

## Trust architecture

Documents are untrusted input. They can contain misleading instructions, malformed text, OCR artifacts, or adversarial content. The system must not let document text override product instructions.

1. Model performs extraction and plain-language drafting.
2. Deterministic validators check:
   - date parsing and deadline arithmetic;
   - amount consistency;
   - required schema fields;
   - evidence span presence in source text;
   - conflicting dates or amounts;
   - OCR confidence and missing/cropped content signals.
3. UI separates:
   - verified extraction;
   - model interpretation;
   - uncertainty;
   - user confirmation.
4. Human approves any letter or reply before export.

## Failure states to design first

- blurry image;
- cropped page;
- multi-page document with missing pages;
- handwritten or low-quality scan;
- two conflicting deadlines;
- no deadline found;
- unsupported language or document type;
- model timeout;
- model returns malformed JSON;
- extraction evidence not present in source;
- OCR text empty or garbled.

Each state needs copy a non-technical user can act on.

## Accessibility requirements

- Semantic HTML first.
- All core actions keyboard reachable.
- Visible focus state.
- High-contrast mode.
- Large-text mode.
- Screen-reader-friendly heading/order/labels.
- No color-only meaning.
- Avoid flashing or motion dependence.
- Output must remain understandable when read linearly by a screen reader.

## V1 acceptance checks

A build is not demo-ready unless:

- one clean English fixture produces a complete action card;
- one clean Greek fixture produces a complete action card;
- one blurry/cropped fixture produces a safe failure state rather than invented certainty;
- malformed model output is caught and shown as a recoverable failure;
- every displayed extracted fact has either source evidence or an uncertainty label;
- keyboard-only flow reaches upload, result, and restart;
- one action workflow reaches a review state and refuses to submit without explicit approval;
- a changed-page fixture produces a safe stop with a plain-language explanation;
- setup steps in README allow a fresh evaluator to run locally.

## Action workflow boundaries

- permissioned or mock portals only;
- no credentials, card numbers, or session cookies entered by the agent;
- no CAPTCHA or anti-bot bypassing;
- no silent or automatic submission, payment, or filing;
- a deterministic policy gate decides whether an action is allowed;
- a human approves every consequential step.

## Non-goals for v1

- professional legal/medical/financial advice;
- automatic filing or sending;
- arbitrary third-party websites or general browser automation;
- more than one action workflow;
- broad document-chat capability;
- account system;
- persistent storage of sensitive documents;
- unsupported claims of accessibility-community endorsement.

## V3 scope — Compare a bill & receipt

Extends V1/V2 per [decision 0004](decisions/0004-v3-case-comparison-and-reply.md) while keeping the existing single-letter flow and refusal behavior intact.

### V3 core user story

Someone helping a family member sort out a repeated payment demand uploads or photographs a final notice (bill) and a bank transfer receipt (English, one page per photo, EUR). PlainPaper reads each page separately, puts the printed fields side by side with exact source spans/crops, distinguishes printed/matching/conflicting/unknown facts, and — only when all required comparisons pass — enables review of a cautious reconciliation request asking the issuer to check whether the payment was credited.

The bottom line stays visible throughout: **"Only the issuer can confirm your balance."**

### V3 decision priority (safety over coverage)

For supported layouts, re-read the complete labelled OCR field around the candidate. A substring, placeholder, previous balance, customer ID or neighboring currency cannot establish a match. Compare payment references separately from bank transaction IDs. If the bill reference appears only as the receipt's transaction ID, explain the misleading overlap. A low-confidence scan requires a retake; a grounded skeptic contradiction or hidden trap prevents drafting.

1. **Blocked:** pending, failed, hostile/injected, contradictory within a page, identical image bytes in both slots, or wrong document role → block draft, name the problem, offer retry/remove.
2. **Conflict:** two clear values disagree on payment reference, recipient/issuer, currency, or integer minor-unit amount → show the exact character/value difference and block the matched-payment response without inferring fraud or nonpayment.
3. **Insufficient evidence:** missing/cropped field, ambiguous OCR or numeric date, competing candidates, unrecognized format, or pending/reversed/failed transfer → ask for the specific missing line or a clearer receipt; never treat an unclear reference as a conflict or a match.
4. **Chronology blocked:** same-day or later receipt → show chronology without implying a prior payment was overlooked; no pre-notice reconciliation draft in V3.
5. **Match ready:** all required comparisons pass, receipt explicitly states completed, dates are unambiguous, and receipt predates notice → enable review of an allowlisted reconciliation request (never claiming "paid", "safe", or "ignore the notice").

### V3 invalidation and export rules

- **Synchronous invalidation:** adding, replacing, removing, retrying, or clearing either document increments case revision, revokes any existing draft and approval, disables export immediately, and rejects late results from superseded slot generations.
- **Allowlisted reply only:** factual clauses come from typed templates backed by active verified facts and clickable citations; neutral questions need no citation; optional clause selection revokes approval; arbitrary edits are not permitted under a verified badge.
- **Explicit export only:** copy or browser print/save PDF after human review; rechecked at export time; cleared on invalidation. No auto-send, no unverified contact addressing, and no due dates in the draft.

### V3 acceptance checks

- A+B (matching notice and receipt) enables review and renders the exact cited reconciliation request with source index and attachment checklist;
- replacing B with C (one-digit reference change) synchronously removes the draft and approval before any new model response completes and highlights the differing digit in text and crop views;
- a late response from B cannot overwrite C or restore an old approval;
- conflicting within-page IDs, hostile instructions, duplicate bytes, ambiguous OCR references, and wrong-role uploads block drafting with honest explanations;
- keyboard-only and screen-reader paths reach upload, comparison, live invalidation announcements, review, and clear case;
- existing V1/V2 single-letter and refusal flows remain unaffected.

## V3.5 podium upgrade — Unified notice vetting, parallel receipt triage & EN/ES/ΕΛ verdicts (target)

Extends V3 per [decision 0005](decisions/0005-v3-parallel-triage-and-unified-flow.md). **Target scope (pending #17 and #10); do not claim as shipped until verified.**

### Unified user story

1. **Vet the incoming notice (V2):** Upload or photograph a final notice. PlainPaper verifies printed facts, checks IBAN checksums, checks phone numbers against the sourced directory, blocks printed prompt injections, and supports instant `EN · ES · ΕΛ` reading locked to the English ink.
2. **Triage candidate receipts in parallel (V3.5):** Click **"I already paid — check my receipts"** without re-uploading the notice. Drop **3–5 candidate receipts/statements** at once. Fireworks Ultra-Fast fans out parallel extractor + skeptic passes across the stack, and local deterministic rules classify each receipt (`match`, `conflict`, `insufficient`, `blocked`).
3. **Inspect, switch language, and review:** Caregivers can flip the verdict, mismatch explanations, and checklist between `EN · ES · ΕΛ` deterministically (`0ms` fixed copy) while the cited reconciliation request remains in English for the issuer.
4. **Synchronous revocation:** Removing, replacing, or deselecting the matching receipt revokes the draft and approval immediately before any new model response completes.

### Hard invariants

- No combining partial receipts or merging different billing periods.
- Bounded parallel fan-out only; late responses from superseded generations cannot overwrite newer state or restore revoked approvals.
- Deterministic `EN · ES · ΕΛ` verdict copy never alters printed references, amounts, dates, or OCR highlight offsets.
