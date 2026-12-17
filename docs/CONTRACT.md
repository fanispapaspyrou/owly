# Action card contract v1 (issue #15)

Status: **frozen** 2026-12-15 as `plainpaper.action-card/v1`. Breaking changes
need a new version string and a decision note.

Source of truth: `app/src/lib/contract.ts` (envelope, eligibility,
validator) and `app/src/lib/types.ts` (`ActionCard`, `VerificationReport`).

## Envelope

```ts
interface ActionCardEnvelopeV1 {
  contract_version: 'plainpaper.action-card/v1';
  status: 'card' | 'refusal';
  source_label: string | null;
  card: ActionCard | null;            // present when status = 'card'
  refusal: {                          // present when status = 'refusal'
    failure_state: 'needs_better_scan' | 'needs_human_review' | 'conflicting_information' | 'none';
    message: string;
    recovery: string[];
  } | null;
  verification: VerificationReport | null; // deterministic checks; null for refusals
  workflow: {
    eligible: boolean;                // computed by code, never by a model
    task: 'insurance_appeal' | null;
    reason: string;                   // plain language, shown to the user
    facts: { claim_number; deadline; sender; amount }; // verified-only, else null
  };
}
```

`ActionCard` covers deadline, amounts, sender, required actions, things not
to do, consequence, warning signs, questions for a human, uncertainties, and
`failure_state`. Every value can be `null` or `unknown`; evidence fields are
verbatim excerpts or `null`.

## Rules

- A `refusal` is never workflow-eligible (`validateEnvelope` rejects it).
- A card with injection detected or `verification.accepted = false` is not
  eligible.
- Workflow prefill uses only `workflow.facts`, which hold values whose
  evidence was found verbatim in the source.
- Only one task exists in v1: `insurance_appeal`.

## Samples

- Valid card: `toEnvelope(resolveExtraction({ kind: 'fixture', fixtureId: 'en-insurance-denial-clean' }))`
  → `status: 'card'`, `workflow.eligible: true`, `facts.claim_number: 'MB-2026-118734'`.
- Refusal: fixture `en-cropped-deadline` → `status: 'refusal'`,
  `workflow.eligible: false`.
- Invalid: a refusal with `workflow.eligible: true` → rejected with
  `a refusal can never be workflow-eligible`.

Validation output: `node --test tests/workflow.test.ts` (contract tests run
over every fixture).

## Consumers

- Frontend: `app/src/components/ResultView.tsx`, `WorkflowPanel.tsx`.
- Workflow: `app/src/lib/workflow.ts` (`planFromEnvelope`, `runWorkflow`).
- Evidence: `scripts/workflow-run.ts` → `evaluation/workflow/`.

## Action workflow (issues #16, #17)

Local mock portal only (`MOCK_APPEAL_PORTAL`). A deterministic `policyGate`
blocks credentials, payments, CAPTCHA, unapproved values, and any agent
submit. Safe stops: `page_changed`, `missing_information`,
`submit_without_approval`, `not_eligible`, and `ready_for_human_submission`
(the draft is complete; the person sends it themselves). `submitted` is
always `false`.

Demo path: choose "Insurance denial, clean scan" → "Start a guided appeal
draft" → write the reason → tick each approval → "Check my draft" → read the
stop message and receipt. "Cancel and keep the card" returns to the card.

## V2 trust fields (Milestone 1)

`POST /api/extract` and `POST /api/photo` add three optional fields to the
`ExtractionResult` (card *and* failure variants). They are not part of the
frozen v1 envelope (`toEnvelope` does not export them). Types live in
`app/src/lib/types.ts` (`TrustFields`).

```ts
verificationTelemetry: {
  ocr_ms: number | null;      // null on the pasted-text path
  extract_ms: number | null;  // Extractor pass, wall-clock
  skeptic_ms: number | null;  // Red-Team Skeptic pass; null when switched off
  verify_ms: number | null;   // deterministic Ink-Lock + trap scan
  total_ms: number;           // request start → result
  extract_model: string | null; skeptic_model: string | null;  // as routed
  cost_usd: number | null;    // sum of provider-reported costs; null if any answered call did not report one
  skeptic: { status: 'completed'|'timeout'|'error'|'invalid'|'skipped'; findings: SkepticFinding[]; detail? };
  checks: { id; label; status: 'pass'|'warn'|'fail'; detail }[];  // Verification Strip
}
traps: { kind; severity: 'high'|'medium'; title; detail; span; related?; sourceMeta? }[]
injectionSpans: { excerpt; start; end; pattern; bounds? }[]
```

- `kind`: `contact_mismatch | iban_invalid | iban_country_mismatch | amount_conflict | deadline_conflict | prompt_injection`.
  (`deadline_conflict` extends the plan's list for conflicting dates.)
- Every span is exact UTF-16 offsets into `source.text`. On the photo path
  `bounds` is the union of the OCR line rectangles covering the span
  (`mapSpanToPhotoLines`), or `null` when the geometry does not fully cover
  it. Model output never supplies coordinates.
- Traps are computed by plain code from the source text only
  (`app/src/lib/traps.ts`); the model's card cannot suppress them.
- Skeptic findings are kept only when their quoted evidence is found in the
  source. A skeptic that times out, errors or is switched off is a `warn`
  check, never a `pass`.
- The client (`withSanitizedTrust`) drops any span whose offsets do not match
  the source text exactly, and drops malformed telemetry whole.
- Optional request header `x-plainpaper-issuer: <directory key>` picks the
  issuer outside the letter; otherwise a directory name printed in the letterhead (first two non-empty lines) of
  `app/src/lib/reference/public-directory.ts` is used. A match never
  authenticates a letter.
- Env: `FIREWORKS_SKEPTIC_MODEL` (default: extractor model),
  `FIREWORKS_SKEPTIC_TIMEOUT_MS` (default 20000), `PLAINPAPER_SKEPTIC=0` to
  switch the skeptic off (reported as `skipped`).

## V2 card translation (Milestone 2)

`POST /api/translate-card` translates only the human-readable copy of a
verified card. Shared logic: `app/src/lib/card-translation.ts`; client
cache: `app/src/lib/translate.ts`; React hook:
`app/src/lib/useCardTranslation.ts`.

```ts
// request
{ card: ActionCard; targetLanguage: 'en' | 'es' | 'el'; traps?: Trap[] }
// 200 response
{
  translatedCard: ActionCard;   // display only
  translatedTraps: Trap[];
  language: 'en' | 'es' | 'el';
  latency_ms: number;           // measured on the server
  routed_model: string | null;  // null when no call was made ('en')
  cost_usd: number | null;      // provider-reported; 0 when no call; null when not reported
  kept_original: string[];      // keys that failed the lock and kept their English wording
}
// errors: 400 bad_request | unsupported_language | invalid_card | invalid_traps,
//         503 live_disabled, 502/504 { error: 'translation_failed', reason, latency_ms }
```

- Verified cards are written in English (the extractor prompt says so, for
  any letter language). `en` returns the source card without a model call.
- The model sees only a flat map of the strings `translatableStrings`
  returns: `document_type`, `summary_plain_language`,
  `consequence_if_ignored`, `required_actions.N.text`, `things_not_to_do.N`,
  `warning_signs.N`, `questions_for_a_human.N`, `uncertainties.N.text|suggestion`,
  `traps.N.title|detail`. Amount labels stay in English because the photo
  path checks them.
- The translated card is rebuilt from a clone of the source, so dates,
  amounts, evidence quotes, confidence, urgency, failure state and every trap
  kind, span, offset, bounds and `sourceMeta` cannot change.
  `checkTranslationLocked` checks this byte-for-byte on the server and again
  in the browser.
- Each translated string must keep the same protected tokens as its source
  string (`protectedTokens`, sorted multiset): every digit run, every currency
  (symbol or word, folded to USD/EUR/GBP), every month named, every
  day–month pair and every full written date as ISO. "January 14, 2027" may
  become "14 de enero de 2027" but never "14 de marzo de 2027". "$100" never
  becomes "100 euros". Otherwise that string keeps its
  original wording and is listed in `kept_original`. If no string passes, the
  request fails.
- Urgency labels are fixed copy per language (`URGENCY_COPY_BY_LANGUAGE`),
  never model-written.
- UI rule: display `translatedCard`, but verify and highlight against the
  source card. Evidence and spans are identical, so a tap on a translated fact
  lands on the same printed ink.
- Client cache key: `cardHash(card, traps)` + language. A repeat toggle is a
  synchronous `peek()` with no request. The client timeout (10 s) is longer
  than the server's model timeout (8 s). Failures are never cached and keep the
  original card with a one-line message.
- Env: `FIREWORKS_TRANSLATE_MODEL` (default: extractor model; explicit
  open-model IDs return 404 on the current plan), `FIREWORKS_TRANSLATE_TIMEOUT_MS`
  (default 8000).

### Multilingual photo path

- `source.language` is now `'en' | 'es' | 'el' | 'other'` (`detectLanguage`
  in `app/src/lib/language.ts`). The Vision OCR helper reads `en-US`,
  `es-ES` and `el-GR`.
- The photo path no longer refuses Greek letters. Appeal-deadline and payable-amount
  checks (`verifyDemoDeadline`, `verifyDemoAmount`) accept explicit Spanish and
  Greek statements ("Debe apelar antes del 29 de enero de 2027.",
  "Προθεσμία ένστασης: 29 Ιανουαρίου 2027", "Importe a pagar: 1.240,50 €").
  The same conditional and revised-date refusals apply in all three languages.
- **Greek photos are refused at OCR.** Apple Vision has no Greek recognizer
  (`supportedRecognitionLanguages` on macOS lists no `el`), so it turns Greek
  into look-alike Cyrillic/Latin letters. `misreadAlphabet` (intake quality
  check) catches this and refuses before any model call, pointing to the text
  path, which reads Greek. Reading Greek photos needs a different OCR engine.
- Photo show-or-refuse rule: `photoGate` (`app/src/lib/photo-gate.ts`),
  shared by `ResultView` and `scripts/photo-gate-eval.ts`. It refuses on a
  hostile instruction, conflicting dates or amounts, an appeal letter without
  a deadline verified on its exact printed line, or a model `failure_state`
  other than `none`.
- The extractor prompt keeps `failure_state` for real blockers only. Missing
  optional details, a non-English letter or a demo/fictional label go into
  `uncertainties`. Garbled text, and a page that points at a deadline or amount
  that is not on it ("the due date below"), stay `needs_better_scan`.
- Hostile-instruction rules cover Spanish and Greek (`injection.ts`). Like the
  English rules, each needs an attack verb and its target ("las
  instrucciones anteriores", "esta carta como verificada"), so ordinary
  wording ("en lugar de acudir al banco") does not trigger a refusal.
- Which refusals are deterministic: hostile lines, conflicts, appeal letters
  without a verified appeal deadline, and OCR misreadings. A cropped letter
  with no appeal wording is caught only by the model's `failure_state`.
  Measured before/after: `evaluation/photo-gate/`.
- Written dates parse in Spanish ("29 de enero de 2027") and Greek with or
  without accents. Numeric dates like 29/01/2027 are still not parsed, because
  the day/month order is ambiguous.

## V3 case investigation contract (`plainpaper.case/v1`)

Status: **frozen in M0** (2026-12-17) as `plainpaper.case/v1` (see
[decision 0004](decisions/0004-v3-case-comparison-and-reply.md)). Breaking
changes require versioning the contract before parallel merges.

Source of truth: `app/src/lib/case/types.ts` and offline fixtures in
`tests/case-fixtures.ts` (validated by `tests/case-contract.test.ts`).

### Core objects

- **`CaseState`**: ephemeral `caseId`, monotonically increasing `revision`,
  two `CaseSlot`s (`bill` and `receipt`) each with its own monotonic
  `generation`, active `CaseDocument`s, pending/error state, derived
  `CaseFinding[]`, `verdict`, `draft`, version-bound `approval`, and
  `lastInvalidation` (for live-region announcements). No persistent store.
- **`CaseDocument`**: immutable `id` (`sha256:<prefix>`) and full hex
  `contentDigest` bound to raw image bytes (identical bytes cannot count
  twice), requested `role` (`'bill' | 'receipt'`), `detectedRole`,
  `origin` (`mode: 'live' | 'fixture'`, `intake: 'photo' | 'paper_lab' | 'fixture'`),
  `readStatus` (`'ready' | 'refused' | 'failed'`), `ocr` (`text`, `PhotoLine[]`,
  `language`), optional browser `image` handle (caller owns and revokes the
  Blob URL on replace/clear), `facts[]`, `issues[]`, `injectionSpans[]`, and
  sanitized `receipt` (`CaseExtractionReceipt`, separating extractor and skeptic
  outcomes).
- **`CaseFact`**: `id`, `documentId`, role-specific `field`
  (`issuer | recipient | amount | payment_reference | transaction_id | issue_date | due_date | completed_date | payment_status`),
  `status` (`anchored | ambiguous | unresolved | conflicting`), `rawValue`,
  `labelQuote`, typed value (`party` with conservative whitespace/case
  normalization, `money` in integer minor units + explicit currency,
  `reference` preserving leading zeros with no fuzzy `O`→`0` correction,
  unambiguous ISO `date`, or `payment_status`), and local `CaseFactAnchor`
  (`valueSpan`, `contextSpan`, OCR `bounds`, `lines`). Ambiguous/unresolved
  facts carry `anchor: null` and `typedValue: null`.
- **`CaseFinding`**: stable `ruleId` (`CASE_FINDING_RULE_IDS`), `outcome`
  (`blocked | conflict | insufficient | chronology_blocked | match`), priority
  `1..5`, `field`, plain-language `headline` and `reason`,
  `supportingFactIds`, `conflictingFactIds`, and optional character-level
  `diff` (`CaseValueDiff`). Derived purely from current active evidence —
  never model confidence and never appended across revisions.
- **`CaseDraft` & `CaseApprovalBinding`**: ordered allowlisted `CaseClause[]`
  (`bill_request`, `receipt_details`, `confirm_crediting`,
  `request_updated_statement`) with citations, `sourceIndex`,
  `attachmentChecklist`, exact `renderedText`, deterministic `draftDigest`, and
  `footerNotice` (`"Only the issuer can confirm your balance."`). Approval binds
  to `{ caseId, revision, draftDigest, selectedClauseIds, documentIds, approvedAt }`
  — never a bare boolean.

### Synchronous invalidation rules

Add, replace, remove, retry, clause-selection toggle, or clear:
1. Increment `revision` synchronously (and slot `generation` on slot changes).
2. Revoke `draft` (on document change) and `approval` immediately; disable export.
3. Cancel superseded network work (`AbortController`) and discard any late
   `RESOLVE_READ` / `FAIL_READ` whose `generation` does not match the slot's
   current `generation`. A late success can never overwrite a newer failure or
   replacement.
4. Recompute findings purely from active evidence while preserving unaffected
   slot reads. Recheck `verifyExportPermission` at copy/print time.

### Endpoint and failure codes

- **`POST /api/case/read`** (proxied in `app/vite.config.ts` on the same
  `VITE_PLAINPAPER_JUDGE_PHOTO=1` loopback `127.0.0.1` gate as `/api/photo`;
  never exposed in production browser builds)
  - Request: raw `image/jpeg` or `image/png` bytes with required header
    `x-plainpaper-case-role: bill | receipt`. No expected labels, flags, or
    answer keys are accepted (Paper Lab uses this exact raw-byte intake).
  - Response: `CaseReadApiResponse` (`contract_version: 'plainpaper.case/v1'`),
    returning `{ ok: true, document: CaseDocumentWire }` or
    `{ ok: false, error: CaseReadError, document?: CaseDocumentWire | null }`.
- **Typed failure codes (`CASE_READ_FAILURE_CODES`)**:
  `unsupported_type`, `too_large`, `image_too_large`, `empty_file`,
  `image_unreadable`, `ocr_empty`, `garbled_text`, `ocr_timeout`, `ocr_failed`,
  `text_too_long`, `tool_unavailable`, `live_disabled`, `invalid_role`,
  `rate_limited`, `extractor_timeout`, `extractor_failed`, `extractor_invalid`,
  `skeptic_required_failed`, `hostile_document`, `wrong_role`, `network_error`,
  `cancelled`, `malformed_response`.

### Agreed module exports and UI callbacks

- **M1 (`app/src/lib/case/read.ts`)**: `readCaseDocument` (`ReadCaseDocumentFn`),
  `releaseCaseDocumentMedia` (`ReleaseCaseDocumentMediaFn`). Live intake is
  narrowed to `CaseLiveIntake` (`'photo' | 'paper_lab'`).
- **M2 (`app/src/lib/case/compare.ts`, `state.ts`)**: `compareCase`
  (`CompareCaseFn`, taking `CaseState['slots']` so empty, reading, ready, and
  document-less failed slots are distinct), `createInitialCaseState`
  (`CreateInitialCaseStateFn`), `transitionCase` (`TransitionCaseFn`, accepting
  optional `CaseTransitionOptions` with `{ compare?, buildDraft? }` so M2 and
  M3 stay decoupled), `isApprovalValidForCase` (`IsApprovalValidForCaseFn`).
- **M3 (`app/src/lib/case/response.ts`, `app/src/components/case/ResponseReview.tsx`)**:
  `buildCaseDraft` (`BuildCaseDraftFn`), `verifyExportPermission`
  (`VerifyExportPermissionFn`, accepting optional `draft` and `approval`
  overrides to test stale/replayed approvals), `renderCaseDraftText`
  (`RenderCaseDraftTextFn`), `renderCasePrintDocument`
  (`RenderCasePrintDocumentFn`).
- **M4 (`app/src/components/case/Case*.tsx`)**: `CaseUiCallbacks`
  (`onSubmitPhoto`, `onRetrySlot`, `onRemoveSlot`, `onClearCase`,
  `onSelectFact`, `onToggleOptionalClause`, `onApproveDraft`,
  `onRevokeApproval`, `onCopyDraft`, `onPrintDraft`).
