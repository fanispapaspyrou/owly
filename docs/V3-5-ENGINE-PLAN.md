# Issue #17 — Parallel Multi-Receipt Triage & EN/ES/ΕΛ Verdict Copy (Agent Milestone Plan)

**Scope:** Decision 0005 engine & copy layer ([`docs/decisions/0005-v3-parallel-triage-and-unified-flow.md`](decisions/0005-v3-parallel-triage-and-unified-flow.md))  
**Tracks:** GitHub Issue `#17` · Strictly decoupled from `#10` (UI/Design owns `App.tsx`, `Intake.tsx`, `Case*.tsx`, CSS).  
**Base:** `main` (existing single-pair V3 engine in `src/web/src/lib/case/`).

---

## What is already built vs. what `#17` adds

**Already built on `main` (do not break):**
- Single-pair state machine (`slots: { bill, receipt }`) with monotonic `revision`, per-slot `generation`, and approval tuple binding (`src/web/src/lib/case/state.ts`).
- Single-document browser photo reader with AbortSignal, magic-byte checks, and Blob URL cleanup (`src/web/src/lib/case/read.ts`).
- Pure deterministic field-by-field comparison including `"Right digits, wrong field"` (`src/web/src/lib/case/compare.ts`).
- Allowlisted cited reconciliation draft + export re-verification (`src/web/src/lib/case/response.ts`).

**What `#17` builds:**
1. **Multi-receipt candidate triage (1–5 receipts against 1 active bill)** with strict synchronous revocation whenever the active matching candidate is removed, replaced, or deselected.
2. **Bounded parallel Fireworks fan-out** (3–4 concurrent `/api/case/read` calls) with real measured batch wall-time and per-receipt telemetry.
3. **V2 → V3 notice handoff helper** so an already-vetted notice enters the triage flow without re-uploading.
4. **Deterministic `EN · ES · ΕΛ` comparison copy** (verdict headlines, mismatch explanations, checklist, status badges) — `0ms`, zero model call, zero number/reference mutation; drafted reply stays in English.

---

## Execution Order & Ownership

```text
M17-0 (Freeze contract — 1 agent, first)
   ├── M17-1 (Multi-receipt state + triage ranking — logic agent)
   ├── M17-2 (Parallel fan-out + V2→V3 notice handoff — runtime agent)
   └── M17-3 (Deterministic EN/ES/ΕΛ comparison copy — copy/i18n agent)
         └── M17-4 (Integration + handoff to #10 UI — integrator)
```

**Hard rules for all agents:**
- Work on one feature branch per milestone off `main` (after M17-0 merges).
- **Do not touch UI components** (`src/web/src/components/**`, `App.tsx`, CSS) — `#10` owns all UI.
- Preserve backwards compatibility with existing `CaseState` (`slots.bill`, `slots.receipt`) and all 265+ existing tests (`npm test`).
- Never combine partial receipts, never merge different billing periods, never invent timings or confidence scores.
- Never commit secrets, real documents, or agent config files.

---

## M17-0 · Freeze Multi-Receipt & Copy Contract (30–45 min)

**Owner:** Contract integrator  
**Files:**
- `src/web/src/lib/case/types.ts` (additive types only — do not break existing exports)
- `tests/case-fixtures.ts` (add one 4-receipt triage stack fixture: matching B, wrong-field decoy C, cropped D, wrong-period E)

**Deliverables:**
1. Define additive types in `src/web/src/lib/case/types.ts`:
   - `CaseReceiptCandidate`: `{ candidateId: string; label: string; slot: CaseSlot; comparison: CaseComparisonResult | null; rank: number }`
   - `CaseTriageBatchTelemetry`: `{ totalCandidates: number; completed: number; failed: number; concurrency: number; wallTimeMs: number | null; sumDocMs: number | null; totalCostUsd: number | null; models: string[] }`
   - `CaseTriageState`: `{ bill: CaseSlot; candidates: CaseReceiptCandidate[]; activeCandidateId: string | null; batchTelemetry: CaseTriageBatchTelemetry | null; activeCase: CaseState }` (or additive fields on `CaseState` while keeping `slots.bill` and `slots.receipt` synced to the active candidate so existing `response.ts` and `CaseWorkspace.tsx` keep working seamlessly).
   - `CaseTriageAction`: `ADD_CANDIDATES`, `SELECT_CANDIDATE`, `REMOVE_CANDIDATE`, `REPLACE_CANDIDATE`, `RESOLVE_CANDIDATE_READ`, `FAIL_CANDIDATE_READ`, `SET_BILL_FROM_VETTED`, `CLEAR_TRIAGE`.
   - `CaseCopyLanguage = 'en' | 'es' | 'el'` and `CaseLocalizedVerdictCopy` interface.
2. Add a deterministic offline 4-receipt triage stack fixture in `tests/case-fixtures.ts` (`origin.mode = 'fixture'`).

**Gate:**
- `npm test` and `npm run build:web` pass with zero regressions.
- M17-1, M17-2, and M17-3 can import the frozen types cleanly.

---

## M17-1 · Multi-Receipt State Machine & Triage Ranking (60–90 min)

**Owner:** Logic agent  
**Files:**
- `src/web/src/lib/case/triage-state.ts` (new pure module, browser-safe, zero Node imports)
- `src/web/src/lib/case/compare.ts` (additive `rankReceiptCandidates` helper only)
- `tests/case-triage-state.test.ts` (new)

**Deliverables:**
1. Implement `createInitialTriageState` and pure `transitionTriageState(state, action, options)`:
   - Cap candidate stack at **5 receipts** per case (reject >5 cleanly with typed error, no silent drop).
   - Reject identical image bytes (`document.id` duplicate) across bill/candidates cleanly.
   - Run existing `compareCase({ bill, receipt: candidate.slot })` independently per candidate — **never** sum amounts across receipts or merge billing periods.
   - Rank candidates deterministically: `match_ready` → `conflict` → `chronology_blocked` → `insufficient_evidence` → `blocked` → `reading`/`failed`.
   - Auto-select the unique `match_ready` candidate if none is manually selected; if multiple candidates match (rare edge case), select the first and expose `hasMultipleMatches: true` without combining them.
2. **Synchronous invalidation invariants (critical):**
   - `SELECT_CANDIDATE` (switching away from an approved match), `REMOVE_CANDIDATE` (removing the active match), `REPLACE_CANDIDATE`, or `CLEAR_TRIAGE` **synchronously** increments `revision`, sets `draft = null`, sets `approval = null`, and records an invalidation event with plain-language announcement text.
   - Late `RESOLVE_CANDIDATE_READ` / `FAIL_CANDIDATE_READ` with a stale `generation` or removed `candidateId` are discarded without mutating state.
   - Keep `activeCase` (standard `CaseState`) in sync with `(bill, activeCandidate)` so `buildCaseDraft` and `isApprovalValidForCase` from `response.ts` work unchanged.

**Gate:**
- Unit tests in `tests/case-triage-state.test.ts` prove:
  - 4-receipt stack classifies B (`match_ready`), C (`conflict` — right digits, wrong field), D (`insufficient_evidence` — cropped), E (`conflict`/wrong period).
  - Selecting C or removing B synchronously revokes draft + approval before any async read finishes.
  - Out-of-order and late-generation completions cannot overwrite newer state or restore revoked approval.
  - Duplicate bytes and >5 receipt limits are rejected cleanly.
- `npm test` and `npm run build:web` pass.

---

## M17-2 · Bounded Parallel Fan-Out & V2→V3 Notice Handoff (60–90 min)

**Owner:** Runtime agent  
**Files:**
- `src/web/src/lib/case/read-batch.ts` (new browser-safe module wrapping `readCaseDocument` from `read.ts`)
- `src/web/src/lib/case/handoff.ts` (new pure helper bridging a vetted V2 notice photo/file into a V3 bill slot without re-upload)
- `tests/case-read-batch.test.ts` (new)

**Deliverables:**
1. Implement `readReceiptsInParallel(items, options)` in `read-batch.ts`:
   - Calls existing `readCaseDocument` with **bounded concurrency** (default `3`, max `4`).
   - Fires `onCandidateResult(candidateId, generation, result)` as each receipt finishes so the UI can stream verdicts progressively.
   - Supports per-candidate `AbortController` and batch-wide `AbortSignal` so replacing/removing one receipt cancels only that in-flight request without aborting unaffected reads.
   - Computes real `CaseTriageBatchTelemetry`: actual `wallTimeMs` (`performance.now()` / `Date.now()`), `sumDocMs` (sum of individual doc totals for speedup visibility), `totalCostUsd` (sum only when all answered calls report cost, else `null`), and unique routed `models[]`.
   - Releases Blob URLs cleanly on cancellation or removal via `releaseCaseDocumentMedia`.
2. Implement `createNoticeHandoffPayload(vettedFile, vettedResult)` in `handoff.ts`:
   - Packages the original `File`/`Blob` (and V2 trap/block status) so `#10` can transition from V2's vetted notice straight into the V3 bill slot without asking the user to re-pick the file.
   - Blocks handoff if the V2 notice itself was refused as hostile/prompt-injected or cropped/unreadable (safety over coverage).

**Gate:**
- Unit tests in `tests/case-read-batch.test.ts` prove:
  - Concurrency never exceeds configured limit (`3` or `4`) using a mock fetch scheduler.
  - Per-candidate abort cancels only the targeted candidate; others finish normally.
  - Telemetry never fabricates `cost_usd` when any call omits cost, and accurately records parallel `wallTimeMs` vs. `sumDocMs`.
  - Hostile/refused V2 notice is blocked from handoff; clean vetted notice hands off cleanly.
- `npm test` and `npm run build:web` pass.

---

## M17-3 · Deterministic `EN · ES · ΕΛ` Comparison Copy (45–60 min)

**Owner:** Copy / i18n agent  
**Files:**
- `src/web/src/lib/case/copy.ts` (new pure module following `src/web/src/lib/ui-copy.ts` conventions)
- `tests/case-copy.test.ts` (new)

**Deliverables:**
1. Provide deterministic `EN · ES · ΕΛ` fixed-copy dictionary and formatter `formatCaseVerdictCopy(comparison, language)` covering:
   - Verdict headlines (`match_ready`, `conflict`, `insufficient_evidence`, `chronology_blocked`, `blocked`, `awaiting_receipt`).
   - Receipt candidate status pills (`Match`, `Conflict`, `Retake`, `Blocked`, `Reading`).
   - Finding explanations, specifically including *"Same amount, different payment reference"*, *"Right digits, wrong field (bank transaction ID, not payment reference)"*, *"Cropped or missing reference"*, *"Pending or reversed transfer"*, and *"Receipt is not earlier than notice"*.
   - Next-action prompts, synchronous-revocation screen-reader announcement, attachment checklist, and persistent bottom line (*"Only the issuer can confirm your balance."*).
2. **Strict invariants:**
   - **Zero model calls** (`0ms` deterministic lookup + safe string interpolation).
   - **Never mutate** printed payment references, amounts, currency codes, dates, or OCR highlight offsets.
   - **Drafted reconciliation reply remains English-only** (for the issuer); `copy.ts` never translates `CaseDraft.renderedText`.

**Gate:**
- Unit tests in `tests/case-copy.test.ts` verify:
  - Every `CaseVerdict` and finding code has non-empty `en`, `es`, and `el` copy.
  - Interpolated references (including leading zeros like `007582`), amounts (`€1,240.00`), and dates remain byte-for-byte identical across `en`, `es`, and `el`.
  - Screen-reader revocation announcement exists in all 3 languages.
- `npm test` and `npm run build:web` pass.

---

## M17-4 · Integration & Clean Handoff to `#10` UI (30 min)

**Owner:** Integrator  
**Files:**
- `src/web/src/lib/case/index.ts` (clean barrel export for `#10` UI)
- `tests/case-triage-integration.test.ts` (end-to-end pure engine test combining M17-1 + M17-2 + M17-3 + `response.ts`)

**Deliverables:**
1. Export one clean, documented API surface for `#10` UI (`createInitialTriageState`, `transitionTriageState`, `readReceiptsInParallel`, `createNoticeHandoffPayload`, `formatCaseVerdictCopy`, plus existing `buildCaseDraft`, `isApprovalValidForCase`, `verifyExport`).
2. Write `tests/case-triage-integration.test.ts` exercising the full non-UI flow:
   - Vetted notice handoff → drop 4 receipts in parallel → B matches, C flags wrong-field ID collision, D blocks cropped → switch verdict to `el` and `es` (references unchanged, draft stays English) → approve B's reply → select C or remove B → verify synchronous revocation blocks export → re-select B → fresh approval succeeds.
3. Post a short handoff note on GitHub Issue `#17` and `#10` with the exact exported symbols and sample usage.

---

## How we'll verify

Run from repository root:

```sh
npm test
npm run build:web
node scripts/case-benchmark.ts --offline --no-write
```

All existing tests (265+) plus new `tests/case-triage-state.test.ts`, `tests/case-read-batch.test.ts`, `tests/case-copy.test.ts`, and `tests/case-triage-integration.test.ts` must pass with zero skipped tests, zero `any` casts, and zero regressions to V2 or single-pair V3 flows.
