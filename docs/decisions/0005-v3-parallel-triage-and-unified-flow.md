# Decision 0005: Unified notice vetting, parallel multi-receipt triage, and EN/ES/ΕΛ verdicts

Date: 2026-12-17
Status: accepted
Extends: [`0004-v3-case-comparison-and-reply.md`](0004-v3-case-comparison-and-reply.md)
Decision owner: Owner (approved 2026-12-17)

## Context

- Decision 0004 established the V3 bill-and-receipt comparison flow (`plainpaper.case/v1`) with synchronous invalidation and an allowlisted reconciliation reply, while preserving the V2 single-letter trust engine (IBAN mod-97, sourced phone directory, ink-anchored prompt-injection blocking, and `<50ms` deterministic `EN · ES · ΕΛ` copy switching) as a separate fallback.
- Reviewing the V3 scope against the **Fireworks Ultra-Fast Buildathon (Indie / Open + Closed)** podium bar surfaced three structural weaknesses:
  1. **Scope shrinkage:** A 1-bill-vs-1-receipt comparison siloed away from V2 reads as a narrow two-field diff tool rather than a complete paperwork defense system, and hides V2's proven traps and 38-letter benchmark.
  2. **Weak Fireworks Ultra-Fast causality:** Waiting a few seconds on a single bill/receipt pair does not make ultra-low-latency inference visibly causal to the user experience.
  3. **Lost inclusion/accessibility hook:** Dropping `EN · ES · ΕΛ` switching from the comparison verdict weakens the caregiver/immigrant story ("helping my dad answer a final notice").

## Decision

Extend V3 with three tightly scoped podium upgrades built directly on top of the existing V2 and V3 engines (no new external services, no chatbot, no auto-sending):

1. **Parallel multi-receipt triage ("Empty the camera roll").**
   - Allow uploading or dropping **3–5 candidate receipts/statements** against one active bill/notice in a single step, alongside single-slot replacement.
   - Fan out `/api/case/read` in parallel with bounded concurrency (e.g. 3–4 concurrent reads, 2 Fireworks calls per document: extractor + skeptic = **6–10 parallel Fireworks Ultra-Fast calls**), then run the existing pure `compare.ts` logic on each `(bill, candidate)` pair.
   - Classify each candidate cleanly (`match`, `conflict`, `insufficient`, `blocked`) with its exact labelled evidence and differing digit/reason (e.g., *"Right digits, wrong field"* when the bill reference appears only as a bank transaction ID, or *"Cropped / missing reference"*).
   - Only a uniquely verified matching candidate unlocks the allowlisted reconciliation reply. Replacing, removing, or deselecting the active matching candidate still triggers **synchronous invalidation** immediately—revoking draft and approval before any new model call finishes.

2. **Unified escalating defense flow (stop hiding V2).**
   - Unify V2 and V3 into one user journey:
     - **Step 1 — Vet the incoming demand (V2):** Upload or photograph the final notice. Run V2's full trust engine (verified deadline, IBAN mod-97, sourced phone directory check, ink-anchored prompt-injection blocking, and `EN · ES · ΕΛ` toggle).
     - **Step 2 — Prove your side (V3):** From that same vetted notice, choose **"I already paid — check my receipts"** without re-uploading the notice. Drop 1–5 candidate receipts, inspect the side-by-side ink evidence, and—only when supported—review and copy/print the cited reconciliation request.
   - Preserve existing deep links (`/?mode=case` and single-letter mode) and V2's standalone refusal/benchmark behavior. If bridging V2's read into V3 risks duplicate inference or stale state, keep the comparison-first entry and pass the vetted notice cleanly with explicit revision/generation guards.

3. **Deterministic `EN · ES · ΕΛ` verdict & explanation toggle on comparison results.**
   - Reuse the V2 `ui-copy.ts` deterministic fixed-copy pattern so caregivers and family members can flip the comparison verdict, mismatch explanations (*"Same amount, different payment reference"*), and checklist between **English, Spanish, and Greek** instantaneously (`~0–50ms`, zero model call, zero hallucination risk).
   - Keep the **reconciliation reply draft** in the issuer's language (English) and keep all ink highlights anchored to the exact original printed English lines.

## Hard boundaries (unchanged)

- No chatbot, free-form editing under a verified badge, automatic sending, payment execution, accounts, or persistent document storage.
- Never claim a debt is settled or paid in full; keep **"Only the issuer can confirm your balance."** visible throughout.
- Never combine multiple receipts to claim a partial-payment total or merge different billing periods.
- Never ship claims for any upgrade until it is implemented, tested, and measured; if any upgrade slips before Saturday freeze, cut in reverse priority (`EN · ES · ΕΛ` → unified bridge → multi-receipt stack) while keeping the verified 2-document comparison and synchronous invalidation intact.

## Consequences

- Creates dedicated engine/logic work (**#17**: parallel multi-receipt triage state/fan-out + deterministic `EN · ES · ΕΛ` comparison copy) cleanly separated from unified UI wiring (**#10**).
- Live evaluation (**#11**) adds a measured **parallel vs. sequential stack timing** (3–5 receipts) alongside the held-out 24-pair benchmark to provide real Fireworks Ultra-Fast causality receipts.
- [PITCH.md](../PITCH.md), [FINAL-SPRINT.md](../FINAL-SPRINT.md), [PRODUCT-SPEC.md](../PRODUCT-SPEC.md), [V3-CASE-INVESTIGATION-PLAN.md](../V3-CASE-INVESTIGATION-PLAN.md), and [SUBMISSION-DRAFT.md](../SUBMISSION-DRAFT.md) are updated to reflect the unified target while strictly separating shipped baseline from pending upgrades.

## Verification

- `npm test` and `npm run build:web` pass with new unit tests for multi-receipt triage state transitions, bounded parallel fan-out, synchronous invalidation on active-match removal/deselection, and deterministic `EN · ES · ΕΛ` comparison copy (no number/reference mutation).
- Browser acceptance (`scripts/case-acceptance.mjs`) verifies unified notice → multi-receipt stack → conflict/blocked/match triage → synchronous revocation → `EN · ES · ΕΛ` toggle on desktop and mobile widths, keyboard-only.
- Live benchmark (**#11**) records real parallel vs. sequential wall time, routed models, cost, and zero false supports / stale exports.
