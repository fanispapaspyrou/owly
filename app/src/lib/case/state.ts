/**
 * Owly V3 synchronous invalidation state machine (`plainpaper.case/v1`).
 *
 * Browser-safe (zero Node built-in imports).
 *
 * Invariants:
 * - Every evidence, slot, clause-selection, clear, or revocation mutation increments
 *   `revision` synchronously and immediately revokes any prior `approval` (and `draft`
 *   on evidence changes).
 * - Each slot tracks a monotonic `generation`. Late `RESOLVE_READ` or `FAIL_READ`
 *   actions whose `generation` does not match the slot's active reading generation
 *   are discarded without modifying state, so a late success can never overwrite a
 *   replacement or a newer failure.
 * - Unaffected slots are preserved untouched across single-slot actions.
 * - `approval` binds to an exact `(caseId, revision, draftDigest, selectedClauseIds,
 *   documentIds)` tuple — never a bare boolean.
 */
import { compareCase } from './compare.ts';
import { CASE_CONTRACT_VERSION } from './types.ts';
import type {
  BuildCaseDraftFn,
  CaseAction,
  CaseApprovalBinding,
  CaseClauseId,
  CaseDocumentRole,
  CaseDraft,
  CaseInvalidationEvent,
  CaseSlot,
  CaseSlotStatus,
  CaseState,
  CaseTransitionOptions,
  CompareCaseFn,
  CreateInitialCaseStateFn,
  IsApprovalValidForCaseFn,
  TransitionCaseFn,
} from './types.ts';

const ALLOWED_OPTIONAL_CLAUSE_IDS: readonly CaseClauseId[] = ['request_updated_statement'];

let fallbackCaseCounter = 0;

function generateCaseId(): string {
  const randomUUID = globalThis.crypto?.randomUUID;
  if (typeof randomUUID === 'function') {
    return `case-${randomUUID.call(globalThis.crypto)}`;
  }
  fallbackCaseCounter += 1;
  const rand = Math.random().toString(36).slice(2, 10);
  return `case-${Date.now().toString(36)}-${fallbackCaseCounter}-${rand}`;
}

function createEmptySlot(role: CaseDocumentRole, generation = 0): CaseSlot {
  return {
    role,
    generation,
    status: 'empty',
    document: null,
    pending: null,
    error: null,
  };
}

function normalizeOptionalClauseIds(ids: readonly CaseClauseId[]): CaseClauseId[] {
  const present = new Set(ids);
  return ALLOWED_OPTIONAL_CLAUSE_IDS.filter((allowed) => present.has(allowed));
}

function isOptionalClauseId(id: CaseClauseId): boolean {
  return ALLOWED_OPTIONAL_CLAUSE_IDS.includes(id);
}

function selectedClauseIdsFromDraft(draft: CaseDraft): CaseClauseId[] {
  return draft.clauses.filter((clause) => clause.selected).map((clause) => clause.id);
}

function sameClauseIdList(a: readonly CaseClauseId[], b: readonly CaseClauseId[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
}

function roleLabel(role: CaseDocumentRole): string {
  return role === 'bill' ? 'bill' : 'receipt';
}

function isDraftAlignedWithState(state: CaseState, draft: CaseDraft): boolean {
  const billDoc = state.slots.bill.document;
  const receiptDoc = state.slots.receipt.document;
  if (
    state.slots.bill.status !== 'ready' ||
    state.slots.receipt.status !== 'ready' ||
    billDoc === null ||
    receiptDoc === null
  ) {
    return false;
  }
  if (draft.caseId !== state.caseId || draft.revision !== state.revision) {
    return false;
  }
  if (draft.documentIds.bill !== billDoc.id || draft.documentIds.receipt !== receiptDoc.id) {
    return false;
  }
  const draftOptional = normalizeOptionalClauseIds(
    selectedClauseIdsFromDraft(draft).filter(isOptionalClauseId),
  );
  const stateOptional = normalizeOptionalClauseIds(state.selectedOptionalClauseIds);
  return sameClauseIdList(draftOptional, stateOptional);
}

function evaluateAndBuildDraft(
  base: Omit<CaseState, 'verdict' | 'headline' | 'nextAction' | 'findings' | 'draft' | 'approval'>,
  compareFn: CompareCaseFn,
  buildDraftFn?: BuildCaseDraftFn,
): CaseState {
  const comparison = compareFn(base.slots);
  const nextState: CaseState = {
    ...base,
    verdict: comparison.verdict,
    headline: comparison.headline,
    nextAction: comparison.nextAction,
    findings: comparison.findings,
    draft: null,
    approval: null,
  };

  if (comparison.verdict === 'match_ready' && comparison.canDraft && buildDraftFn) {
    const built = buildDraftFn(nextState, nextState.selectedOptionalClauseIds);
    if (built !== null && isDraftAlignedWithState(nextState, built)) {
      return {
        ...nextState,
        draft: built,
      };
    }
  }

  return nextState;
}

export const createInitialCaseState: CreateInitialCaseStateFn = (caseId?: string): CaseState => {
  const slots: CaseState['slots'] = {
    bill: createEmptySlot('bill', 0),
    receipt: createEmptySlot('receipt', 0),
  };
  const comparison = compareCase(slots);

  return {
    contractVersion: CASE_CONTRACT_VERSION,
    caseId: caseId ?? generateCaseId(),
    revision: 0,
    slots,
    verdict: comparison.verdict,
    headline: comparison.headline,
    nextAction: comparison.nextAction,
    findings: comparison.findings,
    selectedOptionalClauseIds: [],
    draft: null,
    approval: null,
    lastInvalidation: null,
  };
};

export const transitionCase: TransitionCaseFn = (
  state: CaseState,
  action: CaseAction,
  options?: CaseTransitionOptions,
): CaseState => {
  const compareFn = options?.compare ?? compareCase;
  const buildDraftFn = options?.buildDraft;

  switch (action.type) {
    case 'START_READ':
    case 'RETRY_SLOT': {
      const role = action.role;
      const prevSlot = state.slots[role];
      const nextGeneration = prevSlot.generation + 1;
      const nextRevision = state.revision + 1;

      const updatedSlot: CaseSlot = {
        role,
        generation: nextGeneration,
        status: 'reading',
        document: null,
        pending: {
          generation: nextGeneration,
          startedAt: action.startedAt,
          sourceLabel: action.sourceLabel,
          intake: action.intake,
        },
        error: null,
      };

      const nextSlots: CaseState['slots'] =
        role === 'bill'
          ? { bill: updatedSlot, receipt: state.slots.receipt }
          : { bill: state.slots.bill, receipt: updatedSlot };

      const revokedDraft = state.draft !== null;
      const revokedApproval = state.approval !== null;
      const label = roleLabel(role);
      const trigger = action.type === 'RETRY_SLOT' ? 'slot_retried' : 'read_started';

      const announcement = revokedApproval
        ? `Previous approval and draft were withdrawn while reading the new ${label}.`
        : revokedDraft
          ? `Previous draft was withdrawn while reading the new ${label}.`
          : action.type === 'RETRY_SLOT'
            ? `Retrying ${label} read.`
            : `Reading ${label}.`;

      const invalidation: CaseInvalidationEvent = {
        trigger,
        role,
        previousRevision: state.revision,
        newRevision: nextRevision,
        revokedDraft,
        revokedApproval,
        announcement,
      };

      return evaluateAndBuildDraft(
        {
          contractVersion: state.contractVersion,
          caseId: state.caseId,
          revision: nextRevision,
          slots: nextSlots,
          selectedOptionalClauseIds: state.selectedOptionalClauseIds,
          lastInvalidation: invalidation,
        },
        compareFn,
        // Never carry or build a draft while a slot is reading.
        undefined,
      );
    }

    case 'RESOLVE_READ': {
      const role = action.role;
      const currentSlot = state.slots[role];

      // Discard stale or already-settled reads so late responses can never overwrite
      // a newer replacement or a newer failure.
      if (
        action.generation !== currentSlot.generation ||
        currentSlot.status !== 'reading' ||
        currentSlot.pending?.generation !== action.generation
      ) {
        return state;
      }

      const nextRevision = state.revision + 1;
      const nextStatus: CaseSlotStatus = action.document.readStatus === 'ready' ? 'ready' : 'failed';
      const updatedSlot: CaseSlot = {
        role,
        generation: currentSlot.generation,
        status: nextStatus,
        document: action.document,
        pending: null,
        error: null,
      };

      const nextSlots: CaseState['slots'] =
        role === 'bill'
          ? { bill: updatedSlot, receipt: state.slots.receipt }
          : { bill: state.slots.bill, receipt: updatedSlot };

      const revokedDraft = state.draft !== null;
      const revokedApproval = state.approval !== null;
      const label = roleLabel(role);
      const announcement =
        nextStatus === 'ready'
          ? `Finished reading the ${label}. Comparison updated.`
          : `The ${label} could not be accepted. Review why it was blocked.`;

      const invalidation: CaseInvalidationEvent = {
        trigger: 'evidence_changed',
        role,
        previousRevision: state.revision,
        newRevision: nextRevision,
        revokedDraft,
        revokedApproval,
        announcement,
      };

      return evaluateAndBuildDraft(
        {
          contractVersion: state.contractVersion,
          caseId: state.caseId,
          revision: nextRevision,
          slots: nextSlots,
          selectedOptionalClauseIds: state.selectedOptionalClauseIds,
          lastInvalidation: invalidation,
        },
        compareFn,
        buildDraftFn,
      );
    }

    case 'FAIL_READ': {
      const role = action.role;
      const currentSlot = state.slots[role];

      // Discard failures for superseded or already-settled reads.
      if (
        action.generation !== currentSlot.generation ||
        currentSlot.status !== 'reading' ||
        currentSlot.pending?.generation !== action.generation
      ) {
        return state;
      }

      const nextRevision = state.revision + 1;
      const updatedSlot: CaseSlot = {
        role,
        generation: currentSlot.generation,
        status: 'failed',
        document: action.document ?? null,
        pending: null,
        error: action.error,
      };

      const nextSlots: CaseState['slots'] =
        role === 'bill'
          ? { bill: updatedSlot, receipt: state.slots.receipt }
          : { bill: state.slots.bill, receipt: updatedSlot };

      const revokedDraft = state.draft !== null;
      const revokedApproval = state.approval !== null;
      const label = roleLabel(role);
      const announcement = revokedApproval
        ? `Reading the ${label} failed. Previous approval and draft remain withdrawn.`
        : `Reading the ${label} failed: ${action.error.message}`;

      const invalidation: CaseInvalidationEvent = {
        trigger: 'read_failed',
        role,
        previousRevision: state.revision,
        newRevision: nextRevision,
        revokedDraft,
        revokedApproval,
        announcement,
      };

      return evaluateAndBuildDraft(
        {
          contractVersion: state.contractVersion,
          caseId: state.caseId,
          revision: nextRevision,
          slots: nextSlots,
          selectedOptionalClauseIds: state.selectedOptionalClauseIds,
          lastInvalidation: invalidation,
        },
        compareFn,
        undefined,
      );
    }

    case 'REMOVE_SLOT': {
      const role = action.role;
      const prevSlot = state.slots[role];
      const nextGeneration = prevSlot.generation + 1;
      const nextRevision = state.revision + 1;

      const updatedSlot = createEmptySlot(role, nextGeneration);
      const nextSlots: CaseState['slots'] =
        role === 'bill'
          ? { bill: updatedSlot, receipt: state.slots.receipt }
          : { bill: state.slots.bill, receipt: updatedSlot };

      const revokedDraft = state.draft !== null;
      const revokedApproval = state.approval !== null;
      const label = roleLabel(role);
      const announcement = revokedApproval
        ? `Removed the ${label}. Previous approval and draft were withdrawn.`
        : revokedDraft
          ? `Removed the ${label}. Previous draft was withdrawn.`
          : `Removed the ${label}.`;

      const invalidation: CaseInvalidationEvent = {
        trigger: 'slot_removed',
        role,
        previousRevision: state.revision,
        newRevision: nextRevision,
        revokedDraft,
        revokedApproval,
        announcement,
      };

      return evaluateAndBuildDraft(
        {
          contractVersion: state.contractVersion,
          caseId: state.caseId,
          revision: nextRevision,
          slots: nextSlots,
          selectedOptionalClauseIds: state.selectedOptionalClauseIds,
          lastInvalidation: invalidation,
        },
        compareFn,
        undefined,
      );
    }

    case 'SET_OPTIONAL_CLAUSES': {
      const normalized = normalizeOptionalClauseIds(action.selectedOptionalClauseIds);
      const nextRevision = state.revision + 1;
      const revokedApproval = state.approval !== null;

      const invalidation: CaseInvalidationEvent = {
        trigger: 'clause_selection_changed',
        role: null,
        previousRevision: state.revision,
        newRevision: nextRevision,
        revokedDraft: false,
        revokedApproval,
        announcement: revokedApproval
          ? 'Reply options changed. Previous approval was revoked; review the updated draft.'
          : 'Reply options updated.',
      };

      const nextState = evaluateAndBuildDraft(
        {
          contractVersion: state.contractVersion,
          caseId: state.caseId,
          revision: nextRevision,
          slots: state.slots,
          selectedOptionalClauseIds: normalized,
          lastInvalidation: invalidation,
        },
        compareFn,
        buildDraftFn,
      );

      if (state.draft !== null && nextState.draft === null && nextState.lastInvalidation) {
        return {
          ...nextState,
          lastInvalidation: {
            ...nextState.lastInvalidation,
            revokedDraft: true,
          },
        };
      }

      return nextState;
    }

    case 'APPROVE_DRAFT': {
      const billDoc = state.slots.bill.document;
      const receiptDoc = state.slots.receipt.document;
      if (
        state.verdict !== 'match_ready' ||
        state.draft === null ||
        billDoc === null ||
        receiptDoc === null ||
        !isDraftAlignedWithState(state, state.draft)
      ) {
        return {
          ...state,
          approval: null,
        };
      }

      const approval: CaseApprovalBinding = {
        caseId: state.caseId,
        revision: state.revision,
        draftDigest: state.draft.draftDigest,
        selectedClauseIds: selectedClauseIdsFromDraft(state.draft),
        documentIds: {
          bill: billDoc.id,
          receipt: receiptDoc.id,
        },
        approvedAt: action.approvedAt,
      };

      return {
        ...state,
        approval,
        lastInvalidation: null,
      };
    }

    case 'REVOKE_APPROVAL': {
      const nextRevision = state.revision + 1;
      const hadApproval = state.approval !== null;
      return evaluateAndBuildDraft(
        {
          contractVersion: state.contractVersion,
          caseId: state.caseId,
          revision: nextRevision,
          slots: state.slots,
          selectedOptionalClauseIds: state.selectedOptionalClauseIds,
          lastInvalidation: hadApproval
            ? {
                trigger: 'evidence_changed',
                role: null,
                previousRevision: state.revision,
                newRevision: nextRevision,
                revokedDraft: false,
                revokedApproval: true,
                announcement: 'Export approval removed.',
              }
            : null,
        },
        compareFn,
        buildDraftFn,
      );
    }

    case 'CLEAR_CASE': {
      const nextRevision = state.revision + 1;
      const nextSlots: CaseState['slots'] = {
        bill: createEmptySlot('bill', state.slots.bill.generation + 1),
        receipt: createEmptySlot('receipt', state.slots.receipt.generation + 1),
      };

      const revokedDraft = state.draft !== null;
      const revokedApproval = state.approval !== null;
      const announcement = revokedApproval
        ? 'Case cleared. All documents, draft, and approval were removed.'
        : revokedDraft
          ? 'Case cleared. All documents and draft were removed.'
          : 'Case cleared.';

      const invalidation: CaseInvalidationEvent = {
        trigger: 'case_cleared',
        role: null,
        previousRevision: state.revision,
        newRevision: nextRevision,
        revokedDraft,
        revokedApproval,
        announcement,
      };

      return evaluateAndBuildDraft(
        {
          contractVersion: state.contractVersion,
          caseId: action.newCaseId ?? generateCaseId(),
          revision: nextRevision,
          slots: nextSlots,
          selectedOptionalClauseIds: [],
          lastInvalidation: invalidation,
        },
        compareFn,
        undefined,
      );
    }
  }
};

export const isApprovalValidForCase: IsApprovalValidForCaseFn = (
  state: CaseState,
  approvalOverride?: CaseApprovalBinding | null,
): boolean => {
  const approval = approvalOverride !== undefined ? approvalOverride : state.approval;
  if (state.verdict !== 'match_ready' || state.draft === null || approval === null) {
    return false;
  }

  const billDoc = state.slots.bill.document;
  const receiptDoc = state.slots.receipt.document;
  if (
    state.slots.bill.status !== 'ready' ||
    state.slots.receipt.status !== 'ready' ||
    billDoc === null ||
    receiptDoc === null
  ) {
    return false;
  }

  if (approval.caseId !== state.caseId || state.draft.caseId !== state.caseId) {
    return false;
  }
  if (approval.revision !== state.revision || state.draft.revision !== state.revision) {
    return false;
  }
  if (approval.draftDigest !== state.draft.draftDigest) {
    return false;
  }
  if (
    approval.documentIds.bill !== billDoc.id ||
    approval.documentIds.receipt !== receiptDoc.id ||
    state.draft.documentIds.bill !== billDoc.id ||
    state.draft.documentIds.receipt !== receiptDoc.id
  ) {
    return false;
  }

  const draftSelected = selectedClauseIdsFromDraft(state.draft);
  if (!sameClauseIdList(approval.selectedClauseIds, draftSelected)) {
    return false;
  }

  const approvalOptional = normalizeOptionalClauseIds(
    approval.selectedClauseIds.filter(isOptionalClauseId),
  );
  const stateOptional = normalizeOptionalClauseIds(state.selectedOptionalClauseIds);
  return sameClauseIdList(approvalOptional, stateOptional);
};
