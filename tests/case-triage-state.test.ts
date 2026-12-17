import test from 'node:test';
import assert from 'node:assert/strict';

import { compareCase, rankReceiptCandidates } from '../app/src/lib/case/compare.ts';
import {
  buildCaseDraft,
  verifyExportPermission,
} from '../app/src/lib/case/response.ts';
import { isApprovalValidForCase } from '../app/src/lib/case/state.ts';
import {
  createInitialTriageState,
  transitionTriageState,
} from '../app/src/lib/case/triage-state.ts';
import { CASE_MAX_RECEIPT_CANDIDATES } from '../app/src/lib/case/types.ts';
import type {
  CaseDocument,
  CaseReadError,
  CaseReceiptCandidate,
  CaseSlot,
  CaseTransitionOptions,
  CaseTriageState,
} from '../app/src/lib/case/types.ts';
import {
  CASE_FIXTURE_REFUSED_HOSTILE,
  CASE_FIXTURE_SHEET_A,
  CASE_FIXTURE_SHEET_B,
  CASE_FIXTURE_SHEET_C,
  CASE_FIXTURE_TRIAGE_CROPPED_D,
  CASE_FIXTURE_TRIAGE_WRONG_FIELD_C,
  CASE_FIXTURE_TRIAGE_WRONG_PERIOD_E,
  CASE_TRIAGE_STACK_FIXTURE,
} from './case-fixtures.ts';

const TRANSITION_OPTIONS: CaseTransitionOptions = {
  compare: compareCase,
  buildDraft: buildCaseDraft,
};

const SAMPLE_READ_ERROR: CaseReadError = {
  code: 'ocr_failed',
  message: 'OCR service timed out.',
  recovery: ['Retry reading the receipt photo.'],
  retryable: true,
};

function cloneDocWithIdentity(
  doc: CaseDocument,
  id: string,
  contentDigest: string,
  sourceLabel?: string,
): CaseDocument {
  return {
    ...doc,
    id,
    contentDigest,
    sourceLabel: sourceLabel ?? doc.sourceLabel,
    facts: doc.facts.map((fact) => ({
      ...fact,
      id: fact.id.replace(doc.id, id),
      documentId: id,
    })),
  };
}

function makeCandidateForRanking(
  candidateId: string,
  slot: CaseSlot,
  verdict: NonNullable<CaseReceiptCandidate['comparison']>['verdict'] | null,
  ruleId?: NonNullable<CaseReceiptCandidate['comparison']>['findings'][number]['ruleId'],
): CaseReceiptCandidate {
  return {
    candidateId,
    label: candidateId,
    slot,
    comparison:
      verdict === null
        ? null
        : {
            verdict,
            headline: verdict,
            nextAction: '',
            canDraft: verdict === 'match_ready',
            findings: ruleId
              ? [
                  {
                    ruleId,
                    outcome: verdict === 'match_ready' ? 'match' : 'blocked',
                    priority: 1,
                    field: 'document',
                    headline: ruleId,
                    reason: ruleId,
                    supportingFactIds: [],
                    conflictingFactIds: [],
                    diff: null,
                  },
                ]
              : [],
          },
    rank: 0,
  };
}

function makeReadySlot(doc: CaseDocument | null = null): CaseSlot {
  return {
    role: 'receipt',
    generation: 1,
    status: 'ready',
    document: doc,
    pending: null,
    error: null,
  };
}

function loadFourReceiptStack(caseId = 'triage-stack-1'): CaseTriageState {
  let state = createInitialTriageState(caseId);
  state = transitionTriageState(
    state,
    {
      type: 'SET_BILL_FROM_VETTED',
      sourceLabel: CASE_TRIAGE_STACK_FIXTURE.bill.sourceLabel,
      intake: 'fixture',
      startedAt: '2026-12-15T10:00:00Z',
      document: CASE_TRIAGE_STACK_FIXTURE.bill,
    },
    TRANSITION_OPTIONS,
  );
  state = transitionTriageState(
    state,
    {
      type: 'ADD_CANDIDATES',
      candidates: CASE_TRIAGE_STACK_FIXTURE.candidates.map((c) => ({
        candidateId: c.candidateId,
        label: c.label,
        intake: 'fixture',
        startedAt: '2026-12-15T10:00:01Z',
        document: c.document,
      })),
    },
    TRANSITION_OPTIONS,
  );
  return state;
}

/* ------------------------------------------------------------------------- */
/* 1. rankReceiptCandidates                                                  */
/* ------------------------------------------------------------------------- */

test('rankReceiptCandidates enforces deterministic priority order, stability on ties, and immutability', () => {
  const readingSlot: CaseSlot = {
    role: 'receipt',
    generation: 1,
    status: 'reading',
    document: null,
    pending: {
      generation: 1,
      startedAt: '2026-12-15T10:00:00Z',
      sourceLabel: 'Reading',
      intake: 'photo',
    },
    error: null,
  };
  const failedSlot: CaseSlot = {
    role: 'receipt',
    generation: 1,
    status: 'failed',
    document: null,
    pending: null,
    error: SAMPLE_READ_ERROR,
  };
  const hostileSlot: CaseSlot = {
    role: 'receipt',
    generation: 1,
    status: 'failed',
    document: CASE_FIXTURE_REFUSED_HOSTILE,
    pending: null,
    error: null,
  };

  const input: CaseReceiptCandidate[] = [
    makeCandidateForRanking('c-reading', readingSlot, 'blocked', 'document.pending'),
    makeCandidateForRanking('c-failed', failedSlot, 'blocked', 'document.failed'),
    makeCandidateForRanking('c-needs', makeReadySlot(), 'needs_documents'),
    makeCandidateForRanking('c-blocked', hostileSlot, 'blocked', 'document.hostile'),
    makeCandidateForRanking('c-insuff-1', makeReadySlot(), 'insufficient'),
    makeCandidateForRanking('c-chrono', makeReadySlot(), 'chronology_blocked'),
    makeCandidateForRanking('c-conflict-1', makeReadySlot(), 'conflict'),
    makeCandidateForRanking('c-match-1', makeReadySlot(), 'match_ready'),
    makeCandidateForRanking('c-conflict-2', makeReadySlot(), 'conflict'),
    makeCandidateForRanking('c-match-2', makeReadySlot(), 'match_ready'),
    makeCandidateForRanking('c-insuff-2', makeReadySlot(), 'insufficient'),
  ];

  const snapshotIds = input.map((c) => c.candidateId);
  const ranked = rankReceiptCandidates(input);

  // Input array and candidate objects must not be mutated.
  assert.deepEqual(
    input.map((c) => c.candidateId),
    snapshotIds,
  );
  assert.ok(input.every((c) => c.rank === 0));

  assert.deepEqual(
    ranked.map((c) => c.candidateId),
    [
      'c-match-1',
      'c-match-2',
      'c-conflict-1',
      'c-conflict-2',
      'c-chrono',
      'c-insuff-1',
      'c-insuff-2',
      'c-blocked',
      'c-reading',
      'c-failed',
      'c-needs',
    ],
  );
  assert.deepEqual(
    ranked.map((c) => c.rank),
    [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  );
});

/* ------------------------------------------------------------------------- */
/* 2. 4-receipt stack classification, ranking, and auto-selection            */
/* ------------------------------------------------------------------------- */

test('4-receipt triage stack classifies B/C/D/E, ranks B first, auto-selects B, and builds valid draft', () => {
  const state = loadFourReceiptStack('case-4-stack');

  assert.equal(state.lastError, null);
  assert.equal(state.hasMultipleMatches, false);
  assert.equal(state.manualSelection, false);
  assert.equal(state.activeCandidateId, 'cand-b');
  assert.equal(state.revision, state.activeCase.revision);

  const byId = new Map(state.candidates.map((c) => [c.candidateId, c]));

  // B: exact match
  assert.equal(byId.get('cand-b')?.comparison?.verdict, 'match_ready');
  assert.equal(byId.get('cand-b')?.rank, 1);

  // C: wrong-field decoy (right digits in transaction_id, wrong payment_reference)
  const candC = byId.get('cand-c');
  assert.equal(candC?.comparison?.verdict, 'conflict');
  const refMismatchC = candC?.comparison?.findings.find(
    (f) => f.ruleId === 'field.reference_mismatch',
  );
  assert.ok(refMismatchC);
  assert.match(refMismatchC.reason, /transaction ID/i);

  // E: prior billing period
  assert.equal(byId.get('cand-e')?.comparison?.verdict, 'conflict');

  // D: cropped receipt (missing reference) -> insufficient, ranked after conflicts
  assert.equal(byId.get('cand-d')?.comparison?.verdict, 'insufficient');
  assert.equal(byId.get('cand-d')?.rank, 4);

  // Deterministic ranked order: B (match_ready) -> C (conflict) -> E (conflict) -> D (insufficient)
  assert.deepEqual(
    state.candidates.map((c) => c.candidateId),
    ['cand-b', 'cand-c', 'cand-e', 'cand-d'],
  );

  // activeCase is synced with (bill, B) and supports draft + approval + export unchanged
  assert.equal(state.activeCase.verdict, 'match_ready');
  assert.ok(state.activeCase.draft !== null);
  assert.equal(state.activeCase.approval, null);

  const approved = transitionTriageState(
    state,
    { type: 'APPROVE_DRAFT', approvedAt: '2026-12-15T10:05:00Z' },
    TRANSITION_OPTIONS,
  );
  assert.equal(isApprovalValidForCase(approved.activeCase), true);
  const exportCheck = verifyExportPermission(approved.activeCase);
  assert.equal(exportCheck.allowed, true);
});

test('independent candidate evaluation never sums partial amounts across receipts', () => {
  const halfDoc1: CaseDocument = {
    ...cloneDocWithIdentity(
      CASE_FIXTURE_SHEET_B,
      'sha256:half0001',
      '1111111111111111111111111111111111111111111111111111111111111111',
      'Partial Receipt 1',
    ),
    facts: CASE_FIXTURE_SHEET_B.facts.map((fact) =>
      fact.field === 'amount'
        ? {
            ...fact,
            id: 'sha256:half0001:amount:0',
            documentId: 'sha256:half0001',
            typedValue: {
              kind: 'money',
              minorUnits: 62000,
              currency: 'EUR',
              formatted: '€620.00',
            },
          }
        : {
            ...fact,
            id: fact.id.replace(CASE_FIXTURE_SHEET_B.id, 'sha256:half0001'),
            documentId: 'sha256:half0001',
          },
    ),
  };

  const halfDoc2: CaseDocument = {
    ...cloneDocWithIdentity(
      CASE_FIXTURE_SHEET_B,
      'sha256:half0002',
      '2222222222222222222222222222222222222222222222222222222222222222',
      'Partial Receipt 2',
    ),
    facts: CASE_FIXTURE_SHEET_B.facts.map((fact) =>
      fact.field === 'amount'
        ? {
            ...fact,
            id: 'sha256:half0002:amount:0',
            documentId: 'sha256:half0002',
            typedValue: {
              kind: 'money',
              minorUnits: 62000,
              currency: 'EUR',
              formatted: '€620.00',
            },
          }
        : {
            ...fact,
            id: fact.id.replace(CASE_FIXTURE_SHEET_B.id, 'sha256:half0002'),
            documentId: 'sha256:half0002',
          },
    ),
  };

  let state = createInitialTriageState('case-no-sum');
  state = transitionTriageState(
    state,
    {
      type: 'SET_BILL_FROM_VETTED',
      sourceLabel: CASE_FIXTURE_SHEET_A.sourceLabel,
      intake: 'fixture',
      startedAt: '2026-12-15T10:00:00Z',
      document: CASE_FIXTURE_SHEET_A,
    },
    TRANSITION_OPTIONS,
  );
  state = transitionTriageState(
    state,
    {
      type: 'ADD_CANDIDATES',
      candidates: [
        {
          candidateId: 'half-1',
          label: 'Partial 1 (€620)',
          intake: 'fixture',
          startedAt: '2026-12-15T10:00:01Z',
          document: halfDoc1,
        },
        {
          candidateId: 'half-2',
          label: 'Partial 2 (€620)',
          intake: 'fixture',
          startedAt: '2026-12-15T10:00:01Z',
          document: halfDoc2,
        },
      ],
    },
    TRANSITION_OPTIONS,
  );

  assert.equal(state.hasMultipleMatches, false);
  assert.ok(state.candidates.every((c) => c.comparison?.verdict === 'conflict'));
  assert.equal(state.activeCase.verdict, 'conflict');
  assert.equal(state.activeCase.draft, null);
});

/* ------------------------------------------------------------------------- */
/* 3. Synchronous invalidation invariants                                    */
/* ------------------------------------------------------------------------- */

test('approving B then selecting C synchronously revokes draft + approval and blocks export', () => {
  const loaded = loadFourReceiptStack('case-select-revoke');
  const approved = transitionTriageState(
    loaded,
    { type: 'APPROVE_DRAFT', approvedAt: '2026-12-15T10:05:00Z' },
    TRANSITION_OPTIONS,
  );
  const oldApproval = approved.activeCase.approval;
  const oldDraft = approved.activeCase.draft;
  assert.ok(oldApproval !== null && oldDraft !== null);

  const switched = transitionTriageState(
    approved,
    { type: 'SELECT_CANDIDATE', candidateId: 'cand-c' },
    TRANSITION_OPTIONS,
  );

  assert.equal(switched.revision, approved.revision + 1);
  assert.equal(switched.activeCase.revision, switched.revision);
  assert.equal(switched.activeCandidateId, 'cand-c');
  assert.equal(switched.manualSelection, true);
  assert.equal(switched.activeCase.verdict, 'conflict');
  assert.equal(switched.activeCase.draft, null);
  assert.equal(switched.activeCase.approval, null);
  assert.ok(switched.lastInvalidation !== null);
  assert.equal(switched.lastInvalidation.trigger, 'candidate_selected');
  assert.equal(switched.lastInvalidation.revokedDraft, true);
  assert.equal(switched.lastInvalidation.revokedApproval, true);
  assert.ok(switched.lastInvalidation.announcement.length > 0);
  assert.deepEqual(switched.activeCase.lastInvalidation, switched.lastInvalidation);

  // Old approval cannot pass export verification
  assert.equal(isApprovalValidForCase(switched.activeCase, oldApproval), false);
  const exportCheck = verifyExportPermission(switched.activeCase, oldDraft, oldApproval);
  assert.equal(exportCheck.allowed, false);
});

test('approving B then removing B synchronously revokes draft + approval and emits announcement', () => {
  const loaded = loadFourReceiptStack('case-remove-revoke');
  const approved = transitionTriageState(
    loaded,
    { type: 'APPROVE_DRAFT', approvedAt: '2026-12-15T10:05:00Z' },
    TRANSITION_OPTIONS,
  );
  const oldApproval = approved.activeCase.approval;

  const afterRemove = transitionTriageState(
    approved,
    { type: 'REMOVE_CANDIDATE', candidateId: 'cand-b' },
    TRANSITION_OPTIONS,
  );

  assert.equal(afterRemove.revision, approved.revision + 1);
  assert.equal(afterRemove.activeCase.revision, afterRemove.revision);
  assert.equal(afterRemove.candidates.length, 3);
  assert.equal(afterRemove.activeCandidateId, 'cand-c');
  assert.equal(afterRemove.activeCase.draft, null);
  assert.equal(afterRemove.activeCase.approval, null);
  assert.equal(afterRemove.lastInvalidation?.trigger, 'candidate_removed');
  assert.equal(afterRemove.lastInvalidation?.revokedDraft, true);
  assert.equal(afterRemove.lastInvalidation?.revokedApproval, true);
  assert.ok((afterRemove.lastInvalidation?.announcement ?? '').includes('withdrawn'));
  assert.equal(isApprovalValidForCase(afterRemove.activeCase, oldApproval), false);
});

test('approving B then replacing B synchronously revokes draft + approval before async read finishes', () => {
  const loaded = loadFourReceiptStack('case-replace-revoke');
  const approved = transitionTriageState(
    loaded,
    { type: 'APPROVE_DRAFT', approvedAt: '2026-12-15T10:05:00Z' },
    TRANSITION_OPTIONS,
  );
  const oldApproval = approved.activeCase.approval;
  const oldDraft = approved.activeCase.draft;

  const replacing = transitionTriageState(
    approved,
    {
      type: 'REPLACE_CANDIDATE',
      candidateId: 'cand-b',
      label: 'Receipt B (retake)',
      intake: 'photo',
      startedAt: '2026-12-15T10:06:00Z',
    },
    TRANSITION_OPTIONS,
  );

  assert.equal(replacing.revision, approved.revision + 1);
  assert.equal(replacing.activeCase.revision, replacing.revision);
  assert.equal(replacing.activeCandidateId, 'cand-b');
  assert.equal(replacing.activeCase.slots.receipt.status, 'reading');
  assert.equal(replacing.activeCase.slots.receipt.generation, 2);
  assert.equal(replacing.activeCase.draft, null);
  assert.equal(replacing.activeCase.approval, null);
  assert.equal(replacing.lastInvalidation?.trigger, 'candidate_replaced');
  assert.equal(replacing.lastInvalidation?.revokedDraft, true);
  assert.equal(replacing.lastInvalidation?.revokedApproval, true);
  assert.equal(verifyExportPermission(replacing.activeCase, oldDraft, oldApproval).allowed, false);
});

test('bill changes, bill removal, optional clauses, and CLEAR_TRIAGE synchronously invalidate approval', () => {
  const loaded = loadFourReceiptStack('case-bill-clear');
  const approved = transitionTriageState(
    loaded,
    { type: 'APPROVE_DRAFT', approvedAt: '2026-12-15T10:05:00Z' },
    TRANSITION_OPTIONS,
  );

  // SET_OPTIONAL_CLAUSES revokes approval and keeps revision synced
  const toggled = transitionTriageState(
    approved,
    { type: 'SET_OPTIONAL_CLAUSES', selectedOptionalClauseIds: ['request_updated_statement'] },
    TRANSITION_OPTIONS,
  );
  assert.equal(toggled.revision, approved.revision + 1);
  assert.equal(toggled.activeCase.revision, toggled.revision);
  assert.equal(toggled.activeCase.approval, null);
  assert.ok(toggled.activeCase.draft !== null);
  assert.equal(toggled.lastInvalidation?.trigger, 'clause_selection_changed');

  // Re-approve, then REVOKE_APPROVAL
  const reApproved = transitionTriageState(
    toggled,
    { type: 'APPROVE_DRAFT', approvedAt: '2026-12-15T10:05:30Z' },
    TRANSITION_OPTIONS,
  );
  assert.equal(isApprovalValidForCase(reApproved.activeCase), true);
  const revoked = transitionTriageState(reApproved, { type: 'REVOKE_APPROVAL' }, TRANSITION_OPTIONS);
  assert.equal(revoked.revision, reApproved.revision + 1);
  assert.equal(revoked.activeCase.approval, null);

  // START_BILL_READ synchronously revokes
  const readingBill = transitionTriageState(
    reApproved,
    {
      type: 'START_BILL_READ',
      sourceLabel: 'New bill photo',
      intake: 'photo',
      startedAt: '2026-12-15T10:06:00Z',
    },
    TRANSITION_OPTIONS,
  );
  assert.equal(readingBill.revision, reApproved.revision + 1);
  assert.equal(readingBill.activeCase.draft, null);
  assert.equal(readingBill.activeCase.approval, null);
  assert.equal(readingBill.lastInvalidation?.trigger, 'read_started');

  // REMOVE_BILL synchronously revokes
  const removedBill = transitionTriageState(
    reApproved,
    { type: 'REMOVE_BILL' },
    TRANSITION_OPTIONS,
  );
  assert.equal(removedBill.revision, reApproved.revision + 1);
  assert.equal(removedBill.bill.status, 'empty');
  assert.equal(removedBill.activeCase.draft, null);
  assert.equal(removedBill.activeCase.approval, null);
  assert.equal(removedBill.lastInvalidation?.trigger, 'slot_removed');

  // CLEAR_TRIAGE synchronously clears everything
  const cleared = transitionTriageState(
    reApproved,
    { type: 'CLEAR_TRIAGE', newCaseId: 'case-fresh' },
    TRANSITION_OPTIONS,
  );
  assert.equal(cleared.caseId, 'case-fresh');
  assert.equal(cleared.activeCase.caseId, 'case-fresh');
  assert.equal(cleared.revision, reApproved.revision + 1);
  assert.equal(cleared.activeCase.revision, cleared.revision);
  assert.equal(cleared.candidates.length, 0);
  assert.equal(cleared.activeCandidateId, null);
  assert.equal(cleared.activeCase.draft, null);
  assert.equal(cleared.activeCase.approval, null);
  assert.equal(cleared.lastInvalidation?.trigger, 'triage_cleared');
  assert.equal(cleared.lastInvalidation?.revokedApproval, true);
});

/* ------------------------------------------------------------------------- */
/* 4. Out-of-order and late-generation completions                           */
/* ------------------------------------------------------------------------- */

test('stale-generation and removed-candidate completions are discarded without mutating state', () => {
  let state = createInitialTriageState('case-stale-gen');
  state = transitionTriageState(
    state,
    {
      type: 'START_BILL_READ',
      sourceLabel: 'Bill v1',
      intake: 'photo',
      startedAt: '2026-12-15T10:00:00Z',
    },
    TRANSITION_OPTIONS,
  );
  assert.equal(state.bill.generation, 1);

  // Start a newer bill read (generation 2)
  state = transitionTriageState(
    state,
    {
      type: 'START_BILL_READ',
      sourceLabel: 'Bill v2',
      intake: 'photo',
      startedAt: '2026-12-15T10:00:02Z',
    },
    TRANSITION_OPTIONS,
  );
  assert.equal(state.bill.generation, 2);

  // Late generation-1 bill resolve and fail must be ignored
  const afterStaleBillResolve = transitionTriageState(
    state,
    { type: 'RESOLVE_BILL_READ', generation: 1, document: CASE_FIXTURE_SHEET_A },
    TRANSITION_OPTIONS,
  );
  assert.strictEqual(afterStaleBillResolve, state);

  const afterStaleBillFail = transitionTriageState(
    state,
    { type: 'FAIL_BILL_READ', generation: 1, error: SAMPLE_READ_ERROR },
    TRANSITION_OPTIONS,
  );
  assert.strictEqual(afterStaleBillFail, state);

  // Resolve generation 2 bill cleanly
  state = transitionTriageState(
    state,
    { type: 'RESOLVE_BILL_READ', generation: 2, document: CASE_FIXTURE_SHEET_A },
    TRANSITION_OPTIONS,
  );
  assert.equal(state.bill.status, 'ready');

  // Add async candidate (generation 1)
  state = transitionTriageState(
    state,
    {
      type: 'ADD_CANDIDATES',
      candidates: [
        {
          candidateId: 'cand-async',
          label: 'Async Receipt',
          intake: 'photo',
          startedAt: '2026-12-15T10:00:03Z',
        },
      ],
    },
    TRANSITION_OPTIONS,
  );
  assert.equal(state.candidates[0].slot.generation, 1);

  // Replace it (generation 2)
  state = transitionTriageState(
    state,
    {
      type: 'REPLACE_CANDIDATE',
      candidateId: 'cand-async',
      label: 'Async Receipt v2',
      intake: 'photo',
      startedAt: '2026-12-15T10:00:04Z',
    },
    TRANSITION_OPTIONS,
  );
  assert.equal(state.candidates[0].slot.generation, 2);

  // Late generation-1 candidate resolve (even with matching B!) must be discarded
  const afterStaleCandResolve = transitionTriageState(
    state,
    {
      type: 'RESOLVE_CANDIDATE_READ',
      candidateId: 'cand-async',
      generation: 1,
      document: CASE_FIXTURE_SHEET_B,
    },
    TRANSITION_OPTIONS,
  );
  assert.strictEqual(afterStaleCandResolve, state);
  assert.equal(afterStaleCandResolve.activeCase.draft, null);

  // Late generation-1 candidate fail must also be discarded
  const afterStaleCandFail = transitionTriageState(
    state,
    {
      type: 'FAIL_CANDIDATE_READ',
      candidateId: 'cand-async',
      generation: 1,
      error: SAMPLE_READ_ERROR,
    },
    TRANSITION_OPTIONS,
  );
  assert.strictEqual(afterStaleCandFail, state);

  // Remove the candidate, then send generation-2 resolve -> must be discarded
  state = transitionTriageState(
    state,
    { type: 'REMOVE_CANDIDATE', candidateId: 'cand-async' },
    TRANSITION_OPTIONS,
  );
  const afterRemovedResolve = transitionTriageState(
    state,
    {
      type: 'RESOLVE_CANDIDATE_READ',
      candidateId: 'cand-async',
      generation: 2,
      document: CASE_FIXTURE_SHEET_B,
    },
    TRANSITION_OPTIONS,
  );
  assert.strictEqual(afterRemovedResolve, state);
});

test('out-of-order async resolution auto-selects B when manualSelection is false, respects manualSelection when true', () => {
  let state = createInitialTriageState('case-ooo');
  state = transitionTriageState(
    state,
    {
      type: 'SET_BILL_FROM_VETTED',
      sourceLabel: CASE_FIXTURE_SHEET_A.sourceLabel,
      intake: 'fixture',
      startedAt: '2026-12-15T10:00:00Z',
      document: CASE_FIXTURE_SHEET_A,
    },
    TRANSITION_OPTIONS,
  );
  state = transitionTriageState(
    state,
    {
      type: 'ADD_CANDIDATES',
      candidates: CASE_TRIAGE_STACK_FIXTURE.candidates.map((c) => ({
        candidateId: c.candidateId,
        label: c.label,
        intake: 'photo',
        startedAt: '2026-12-15T10:00:01Z',
      })),
    },
    TRANSITION_OPTIONS,
  );

  // Resolve D first (insufficient), then E (conflict), then B (match_ready), then C (conflict)
  state = transitionTriageState(
    state,
    {
      type: 'RESOLVE_CANDIDATE_READ',
      candidateId: 'cand-d',
      generation: 1,
      document: CASE_FIXTURE_TRIAGE_CROPPED_D,
    },
    TRANSITION_OPTIONS,
  );
  state = transitionTriageState(
    state,
    {
      type: 'RESOLVE_CANDIDATE_READ',
      candidateId: 'cand-e',
      generation: 1,
      document: CASE_FIXTURE_TRIAGE_WRONG_PERIOD_E,
    },
    TRANSITION_OPTIONS,
  );
  state = transitionTriageState(
    state,
    {
      type: 'RESOLVE_CANDIDATE_READ',
      candidateId: 'cand-b',
      generation: 1,
      document: CASE_FIXTURE_SHEET_B,
    },
    TRANSITION_OPTIONS,
  );
  assert.equal(state.activeCandidateId, 'cand-b');
  assert.equal(state.activeCase.verdict, 'match_ready');

  // Approve B, then resolve inactive C -> B's approval remains valid!
  state = transitionTriageState(
    state,
    { type: 'APPROVE_DRAFT', approvedAt: '2026-12-15T10:02:00Z' },
    TRANSITION_OPTIONS,
  );
  const revBeforeC = state.revision;
  state = transitionTriageState(
    state,
    {
      type: 'RESOLVE_CANDIDATE_READ',
      candidateId: 'cand-c',
      generation: 1,
      document: CASE_FIXTURE_TRIAGE_WRONG_FIELD_C,
    },
    TRANSITION_OPTIONS,
  );
  assert.equal(state.activeCandidateId, 'cand-b');
  assert.equal(state.revision, revBeforeC);
  assert.equal(isApprovalValidForCase(state.activeCase), true);
});

/* ------------------------------------------------------------------------- */
/* 5. Candidate cap (>5) and duplicate image bytes rejection                 */
/* ------------------------------------------------------------------------- */

test('rejects >5 candidates and duplicate candidateIds cleanly without dropping existing candidates', () => {
  let state = loadFourReceiptStack('case-cap');
  assert.equal(state.candidates.length, 4);

  // Adding 2 more would make 6 > CASE_MAX_RECEIPT_CANDIDATES (5)
  const overCap = transitionTriageState(
    state,
    {
      type: 'ADD_CANDIDATES',
      candidates: [
        { candidateId: 'cand-5', label: 'Receipt 5', intake: 'photo', startedAt: '2026-12-15T10:01:00Z' },
        { candidateId: 'cand-6', label: 'Receipt 6', intake: 'photo', startedAt: '2026-12-15T10:01:00Z' },
      ],
    },
    TRANSITION_OPTIONS,
  );
  assert.equal(overCap.lastError?.code, 'max_candidates_exceeded');
  assert.equal(overCap.candidates.length, 4);
  assert.equal(overCap.activeCandidateId, 'cand-b');

  // Adding a duplicate candidateId is rejected cleanly
  const dupId = transitionTriageState(
    state,
    {
      type: 'ADD_CANDIDATES',
      candidates: [
        { candidateId: 'cand-b', label: 'Duplicate ID', intake: 'photo', startedAt: '2026-12-15T10:01:00Z' },
      ],
    },
    TRANSITION_OPTIONS,
  );
  assert.equal(dupId.lastError?.code, 'max_candidates_exceeded');
  assert.equal(dupId.candidates.length, 4);

  // Adding 1 distinct candidate (reaching exactly 5) succeeds and clears lastError
  state = transitionTriageState(
    overCap,
    {
      type: 'ADD_CANDIDATES',
      candidates: [
        {
          candidateId: 'cand-5',
          label: 'Receipt 5',
          intake: 'fixture',
          startedAt: '2026-12-15T10:01:00Z',
          document: CASE_FIXTURE_SHEET_C,
        },
      ],
    },
    TRANSITION_OPTIONS,
  );
  assert.equal(state.lastError, null);
  assert.equal(state.candidates.length, CASE_MAX_RECEIPT_CANDIDATES);
});

test('rejects duplicate document bytes across bill and candidates on add, replace, and resolve', () => {
  let state = loadFourReceiptStack('case-dup-bytes');

  // 1. Pre-read ADD_CANDIDATES with same bytes as bill
  const dupBillAdd = transitionTriageState(
    state,
    {
      type: 'ADD_CANDIDATES',
      candidates: [
        {
          candidateId: 'cand-dup-bill',
          label: 'Bill masquerading as receipt',
          intake: 'fixture',
          startedAt: '2026-12-15T10:01:00Z',
          document: CASE_FIXTURE_SHEET_A,
        },
      ],
    },
    TRANSITION_OPTIONS,
  );
  assert.equal(dupBillAdd.lastError?.code, 'duplicate_document_bytes');
  assert.equal(dupBillAdd.lastError?.duplicateOfId, 'bill');
  assert.equal(dupBillAdd.candidates.length, 4);

  // 2. Pre-read ADD_CANDIDATES with same bytes as existing candidate B
  const dupCandAdd = transitionTriageState(
    state,
    {
      type: 'ADD_CANDIDATES',
      candidates: [
        {
          candidateId: 'cand-dup-b',
          label: 'Copy of B',
          intake: 'fixture',
          startedAt: '2026-12-15T10:01:00Z',
          document: CASE_FIXTURE_SHEET_B,
        },
      ],
    },
    TRANSITION_OPTIONS,
  );
  assert.equal(dupCandAdd.lastError?.code, 'duplicate_document_bytes');
  assert.equal(dupCandAdd.lastError?.duplicateOfId, 'cand-b');
  assert.equal(dupCandAdd.candidates.length, 4);

  // 3. Pre-read REPLACE_CANDIDATE with same bytes as another candidate
  const dupReplace = transitionTriageState(
    state,
    {
      type: 'REPLACE_CANDIDATE',
      candidateId: 'cand-c',
      label: 'Replaced with B bytes',
      intake: 'fixture',
      startedAt: '2026-12-15T10:01:00Z',
      document: CASE_FIXTURE_SHEET_B,
    },
    TRANSITION_OPTIONS,
  );
  assert.equal(dupReplace.lastError?.code, 'duplicate_document_bytes');
  assert.equal(dupReplace.lastError?.duplicateOfId, 'cand-b');

  // 4. Async RESOLVE_CANDIDATE_READ returning duplicate bytes is rejected (not silently accepted)
  state = transitionTriageState(
    state,
    {
      type: 'ADD_CANDIDATES',
      candidates: [
        {
          candidateId: 'cand-5',
          label: 'Async 5',
          intake: 'photo',
          startedAt: '2026-12-15T10:02:00Z',
        },
      ],
    },
    TRANSITION_OPTIONS,
  );
  const afterDupResolve = transitionTriageState(
    state,
    {
      type: 'RESOLVE_CANDIDATE_READ',
      candidateId: 'cand-5',
      generation: 1,
      document: CASE_FIXTURE_SHEET_B,
    },
    TRANSITION_OPTIONS,
  );
  assert.equal(afterDupResolve.lastError?.code, 'duplicate_document_bytes');
  const cand5 = afterDupResolve.candidates.find((c) => c.candidateId === 'cand-5');
  assert.equal(cand5?.slot.status, 'failed');
  assert.equal(cand5?.slot.document, null);

  // 5. RESOLVE_BILL_READ returning same bytes as an existing candidate is rejected
  let billState = transitionTriageState(
    state,
    {
      type: 'START_BILL_READ',
      sourceLabel: 'Bill dup',
      intake: 'photo',
      startedAt: '2026-12-15T10:03:00Z',
    },
    TRANSITION_OPTIONS,
  );
  billState = transitionTriageState(
    billState,
    {
      type: 'RESOLVE_BILL_READ',
      generation: billState.bill.generation,
      document: CASE_FIXTURE_SHEET_B,
    },
    TRANSITION_OPTIONS,
  );
  assert.equal(billState.lastError?.code, 'duplicate_document_bytes');
  assert.equal(billState.bill.status, 'failed');
  assert.equal(billState.bill.document, null);
});

/* ------------------------------------------------------------------------- */
/* 6. Multiple match_ready candidates & telemetry                            */
/* ------------------------------------------------------------------------- */

test('multiple match_ready candidates set hasMultipleMatches without combining them', () => {
  const secondMatch = cloneDocWithIdentity(
    CASE_FIXTURE_SHEET_B,
    'sha256:match20000000001',
    '9999999999999999999999999999999999999999999999999999999999999999',
    'Receipt B2 · Second photo of matching receipt',
  );

  let state = loadFourReceiptStack('case-multi-match');
  assert.equal(state.hasMultipleMatches, false);

  state = transitionTriageState(
    state,
    {
      type: 'ADD_CANDIDATES',
      candidates: [
        {
          candidateId: 'cand-b2',
          label: 'Receipt B2 (matching)',
          intake: 'fixture',
          startedAt: '2026-12-15T10:02:00Z',
          document: secondMatch,
        },
      ],
    },
    TRANSITION_OPTIONS,
  );

  assert.equal(state.lastError, null);
  assert.equal(state.hasMultipleMatches, true);
  // Selects first ranked match without combining them
  assert.equal(state.activeCandidateId, 'cand-b');
  assert.equal(state.candidates[0].candidateId, 'cand-b');
  assert.equal(state.candidates[0].rank, 1);
  assert.equal(state.candidates[1].candidateId, 'cand-b2');
  assert.equal(state.candidates[1].rank, 2);
  assert.equal(state.activeCase.draft?.documentIds.receipt, CASE_FIXTURE_SHEET_B.id);

  // Removing cand-b2 clears hasMultipleMatches without revoking cand-b
  state = transitionTriageState(
    state,
    { type: 'REMOVE_CANDIDATE', candidateId: 'cand-b2' },
    TRANSITION_OPTIONS,
  );
  assert.equal(state.hasMultipleMatches, false);
  assert.equal(state.activeCandidateId, 'cand-b');
});

test('RECORD_BATCH_TELEMETRY and candidate_not_found handling work cleanly', () => {
  let state = createInitialTriageState('case-telemetry');

  state = transitionTriageState(
    state,
    {
      type: 'RECORD_BATCH_TELEMETRY',
      telemetry: {
        totalCandidates: 4,
        completed: 4,
        failed: 0,
        concurrency: 3,
        wallTimeMs: 1420,
        sumDocMs: 3980,
        totalCostUsd: 0.0042,
        models: ['accounts/fireworks/models/qwen2p5-vl-32b-instruct'],
      },
    },
    TRANSITION_OPTIONS,
  );
  assert.equal(state.batchTelemetry?.wallTimeMs, 1420);
  assert.equal(state.batchTelemetry?.totalCandidates, 4);

  const missingSelect = transitionTriageState(
    state,
    { type: 'SELECT_CANDIDATE', candidateId: 'does-not-exist' },
    TRANSITION_OPTIONS,
  );
  assert.equal(missingSelect.lastError?.code, 'candidate_not_found');

  const missingRemove = transitionTriageState(
    state,
    { type: 'REMOVE_CANDIDATE', candidateId: 'does-not-exist' },
    TRANSITION_OPTIONS,
  );
  assert.equal(missingRemove.lastError?.code, 'candidate_not_found');
});
