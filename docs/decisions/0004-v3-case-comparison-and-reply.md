# Decision 0004: V3 bill-and-receipt comparison with reviewable reconciliation reply

Date: 2026-12-17
Status: accepted
Extends: [`0002-plainpaper-plus-action.md`](0002-plainpaper-plus-action.md), [`0003-v1-text-only-browser-intake.md`](0003-v1-text-only-browser-intake.md)
Decision owner: Owner (approved 2026-12-17)

## Context

- Decisions 0001–0003 established PlainPaper Access (single letter → verified action card), a scoped mock-portal appeal workflow (0002), and text-only public v1 intake with a local macOS Vision judge-cut exception (0003).
- In practice, a mock-portal appeal is still easy to read as "a careful summarizer plus a synthetic form." Comparing two real pieces of paper — a payment demand (bill/notice) and a bank transfer receipt — makes the evidence boundary directly observable: **changing one digit in the payment reference revokes permission to make the claim and withdraws the draft synchronously.**
- Keeping scope decisions separate from competition registration: this record updates product scope only and does not alter registered track/category or authorize production use, external spending, or submission.

## Decision

Build an isolated **V3 Compare a bill & receipt** flow alongside the preserved V1/V2 single-letter experience:

1. **Two-photo comparison (English, one page per photo, EUR).** Accept one bill/final notice and one bank receipt through the local macOS Vision OCR + Fireworks proxy path (`POST /api/case/read`). Compare explicit issuer/recipient, integer minor-unit amount + explicit currency, unambiguous dates, explicit completed payment status, and verbatim labelled **payment references** (distinct from distracting bank transaction IDs).
2. **Synchronous invalidation.** Adding, replacing, removing, retrying, or clearing a document immediately increments case revision, revokes any draft and approval, disables export, and invalidates superseded in-flight reads via per-slot generation tokens.
3. **Reviewable reconciliation reply (replaces the practice appeal as the V3 headline action).** When all required comparisons pass and the completed receipt predates the notice, offer a cautious, allowlisted reconciliation request asking the issuer to confirm crediting and any remaining balance — never claiming "paid in full", "safe", or "ignore the notice." Every factual clause links to active source spans; approval binds to exact `(caseId, revision, draftDigest, selectedClauseIds, documentIds)`. Export is explicit browser copy or print/save PDF only.
4. **Preserve V2 intact.** Keep the existing single-letter flow, refusal behavior, and V2 benchmark untouched as a working fallback. Do not reuse letter-specific `photoGate` rules to reject receipts or convert a refused letter into a receipt by changing its label.

## Hard boundaries

Not in scope for V3:

- persistent document storage, accounts, or server-side retention;
- automatic sending, email/portal submission, payment execution, or legal conclusions;
- arbitrary free-text editing under a verified/approved badge;
- fuzzy reference matching (`O` → `0`) or dropping leading zeros;
- inferring identity from a logo or including unverified due dates in the draft;
- broad document chat or new external services/dependencies without owner approval.

## Consequences

- `app/src/lib/case/types.ts` and `tests/case-fixtures.ts` freeze `plainpaper.case/v1` for parallel M1–M6 implementation.
- `docs/PRODUCT-SPEC.md`, `docs/CONTRACT.md`, and `docs/DATA-PATH-REVIEW.md` document the V3 scope, frozen contract, and runtime data path while preserving V1/V2 records as historical/fallback behavior.
- The V2 practice appeal remains in the codebase for compatibility but is kept out of the V3 narrative.
- Only fictional or permission-cleared non-sensitive documents may be used in local testing and demos; the bottom line **"Only the issuer can confirm your balance."** stays visible throughout.

## Verification

- Frozen contract and offline fixtures (A, B, C, conflicting IDs, refused hostile page, ambiguous reference) pass `node --test tests/case-contract.test.ts`, `npm test`, and `npm run build:web` without credentials.
- Subsequent milestones (M1–M6) prove real-photo OCR anchoring, deterministic comparison/invalidation, approval-bound export blocking, accessible UI, and held-out evaluation against this contract.
