/**
 * Owly V3 Multi-Receipt Triage State Machine (`plainpaper.case/v1`).
 *
 * Browser-safe pure TypeScript (zero Node built-in imports, zero `any`).
 *
 * Invariants:
 * - Supports 1 active bill against up to `CASE_MAX_RECEIPT_CANDIDATES` (5)
 *   independent receipt candidates; exceeding the cap or submitting duplicate
 *   image bytes is rejected cleanly via `lastError` without silently dropping
 *   existing candidates.
 * - Each candidate is evaluated independently via `compareCase({ bill, receipt })`;
 *   amounts are never summed across receipts and billing periods are never merged.
 * - Synchronous invalidation: switching, removing, or replacing the active
 *   candidate, or changing/removing the bill, or clearing triage immediately
 *   increments `revision`, clears `activeCase.approval`, recomputes or clears
 *   `activeCase.draft`, and records a plain-language `lastInvalidation` event.
 * - Late `RESOLVE_*` / `FAIL_*` actions carrying a stale `generation` or a
 *   removed `candidateId` are discarded without mutating state.
 * - `activeCase` (standard `CaseState`) stays strictly in sync with
 *   `(bill, activeCandidate)` so `buildCaseDraft`, `isApprovalValidForCase`,
 *   and `verifyExportPermission` from `response.ts` work unchanged.
 */
import { compareCase, rankReceiptCandidates } from './compare.ts';
import { createInitialCaseState, transitionCase } from './state.ts';
import {
  CASE_CONTRACT_VERSION,
  CASE_MAX_RECEIPT_CANDIDATES,
} from './types.ts';
import type {
  BuildCaseDraftFn,
  CaseClauseId,
  CaseDocument,
  CaseDocumentRole,
  CaseDraft,
  CaseInvalidationEvent,
  CaseInvalidationTrigger,
  CaseReadError,
  CaseReceiptCandidate,
  CaseSlot,
  CaseSlotStatus,
  CaseState,
  CaseTransitionOptions,
  CaseTriageAction,
  CaseTriageError,
  CaseTriageState,
  CompareCaseFn,
  CreateInitialTriageStateFn,
  TransitionTriageStateFn,
} from './types.ts';

const ALLOWED_OPTIONAL_CLAUSE_IDS: readonly CaseClauseId[] = ['request_updated_statement'];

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

function documentsShareIdentity(a: CaseDocument, b: CaseDocument): boolean {
  if (a.id.trim().length > 0 && a.id === b.id) {
    return true;
  }
  if (a.contentDigest.trim().length > 0 && a.contentDigest === b.contentDigest) {
    return true;
  }
  return false;
}

function findDuplicateDocumentOwner(
  doc: CaseDocument,
  bill: CaseSlot,
  candidates: readonly CaseReceiptCandidate[],
  ignoreCandidateId?: string,
): string | null {
  if (bill.document !== null && documentsShareIdentity(doc, bill.document)) {
    return 'bill';
  }
  for (const candidate of candidates) {
    if (ignoreCandidateId !== undefined && candidate.candidateId === ignoreCandidateId) {
      continue;
    }
    if (candidate.slot.document !== null && documentsShareIdentity(doc, candidate.slot.document)) {
      return candidate.candidateId;
    }
  }
  return null;
}

function makeDuplicateReadError(duplicateOfId: string): CaseReadError {
  const target = duplicateOfId === 'bill' ? 'the active bill' : `receipt candidate "${duplicateOfId}"`;
  return {
    code: 'malformed_response',
    message: `Duplicate image bytes rejected: this document matches ${target}.`,
    recovery: ['Upload a distinct document image instead of repeating an existing photo.'],
    retryable: false,
  };
}

function makeDuplicateTriageError(
  duplicateOfId: string,
  candidateId?: string,
): CaseTriageError {
  const target = duplicateOfId === 'bill' ? 'the active bill' : `candidate "${duplicateOfId}"`;
  return {
    code: 'duplicate_document_bytes',
    message: `Duplicate document image rejected: identical image bytes already loaded in ${target}.`,
    ...(candidateId !== undefined ? { candidateId } : {}),
    duplicateOfId,
  };
}

function evaluateAndRankCandidates(
  bill: CaseSlot,
  candidates: readonly CaseReceiptCandidate[],
  compareFn: CompareCaseFn,
): { ranked: CaseReceiptCandidate[]; hasMultipleMatches: boolean } {
  const evaluated: CaseReceiptCandidate[] = candidates.map((candidate) => ({
    ...candidate,
    comparison: compareFn({ bill, receipt: candidate.slot }),
  }));
  const ranked = rankReceiptCandidates(evaluated);
  let matchCount = 0;
  for (const candidate of ranked) {
    if (candidate.comparison?.verdict === 'match_ready') {
      matchCount += 1;
    }
  }
  return {
    ranked,
    hasMultipleMatches: matchCount >= 2,
  };
}

function resolveActiveSelection(
  ranked: readonly CaseReceiptCandidate[],
  currentActiveId: string | null,
  manualSelection: boolean,
): { activeCandidateId: string | null; manualSelection: boolean } {
  if (ranked.length === 0) {
    return { activeCandidateId: null, manualSelection: false };
  }

  if (manualSelection) {
    if (currentActiveId === null) {
      return { activeCandidateId: null, manualSelection: true };
    }
    if (ranked.some((candidate) => candidate.candidateId === currentActiveId)) {
      return { activeCandidateId: currentActiveId, manualSelection: true };
    }
  }

  const firstMatch = ranked.find((candidate) => candidate.comparison?.verdict === 'match_ready');
  if (firstMatch) {
    return { activeCandidateId: firstMatch.candidateId, manualSelection: false };
  }

  if (
    currentActiveId !== null &&
    ranked.some((candidate) => candidate.candidateId === currentActiveId)
  ) {
    return { activeCandidateId: currentActiveId, manualSelection: false };
  }

  return { activeCandidateId: ranked[0].candidateId, manualSelection: false };
}

function buildSyncedActiveCase(params: {
  caseId: string;
  revision: number;
  bill: CaseSlot;
  activeCandidate: CaseReceiptCandidate | null;
  selectedOptionalClauseIds: CaseClauseId[];
  lastInvalidation: CaseInvalidationEvent | null;
  compareFn: CompareCaseFn;
  buildDraftFn?: BuildCaseDraftFn;
  allowDraft: boolean;
}): CaseState {
  const receiptSlot = params.activeCandidate
    ? params.activeCandidate.slot
    : createEmptySlot('receipt', 0);
  const slots: CaseState['slots'] = {
    bill: params.bill,
    receipt: receiptSlot,
  };
  const comparison = params.activeCandidate?.comparison ?? params.compareFn(slots);

  const nextState: CaseState = {
    contractVersion: CASE_CONTRACT_VERSION,
    caseId: params.caseId,
    revision: params.revision,
    slots,
    verdict: comparison.verdict,
    headline: comparison.headline,
    nextAction: comparison.nextAction,
    findings: comparison.findings,
    selectedOptionalClauseIds: params.selectedOptionalClauseIds,
    draft: null,
    approval: null,
    lastInvalidation: params.lastInvalidation,
  };

  if (
    params.allowDraft &&
    comparison.verdict === 'match_ready' &&
    comparison.canDraft &&
    params.buildDraftFn
  ) {
    const built = params.buildDraftFn(nextState, nextState.selectedOptionalClauseIds);
    if (built !== null && isDraftAlignedWithState(nextState, built)) {
      return {
        ...nextState,
        draft: built,
      };
    }
  }

  return nextState;
}

function createInvalidation(params: {
  trigger: CaseInvalidationTrigger;
  role: CaseDocumentRole | null;
  previousRevision: number;
  newRevision: number;
  previousActiveCase: CaseState;
  announcement: string;
}): CaseInvalidationEvent {
  return {
    trigger: params.trigger,
    role: params.role,
    previousRevision: params.previousRevision,
    newRevision: params.newRevision,
    revokedDraft: params.previousActiveCase.draft !== null,
    revokedApproval: params.previousActiveCase.approval !== null,
    announcement: params.announcement,
  };
}

function findCandidate(
  candidates: readonly CaseReceiptCandidate[],
  candidateId: string | null,
): CaseReceiptCandidate | null {
  if (candidateId === null) {
    return null;
  }
  return candidates.find((candidate) => candidate.candidateId === candidateId) ?? null;
}

export const createInitialTriageState: CreateInitialTriageStateFn = (
  caseId?: string,
): CaseTriageState => {
  const activeCase = createInitialCaseState(caseId);
  return {
    contractVersion: CASE_CONTRACT_VERSION,
    caseId: activeCase.caseId,
    revision: activeCase.revision,
    bill: activeCase.slots.bill,
    candidates: [],
    activeCandidateId: null,
    manualSelection: false,
    hasMultipleMatches: false,
    batchTelemetry: null,
    activeCase,
    lastError: null,
    lastInvalidation: null,
  };
};

export const transitionTriageState: TransitionTriageStateFn = (
  state: CaseTriageState,
  action: CaseTriageAction,
  options?: CaseTransitionOptions,
): CaseTriageState => {
  const compareFn = options?.compare ?? compareCase;
  const buildDraftFn = options?.buildDraft;

  switch (action.type) {
    case 'ADD_CANDIDATES': {
      if (action.candidates.length === 0) {
        return state.lastError === null ? state : { ...state, lastError: null };
      }

      if (state.candidates.length + action.candidates.length > CASE_MAX_RECEIPT_CANDIDATES) {
        return {
          ...state,
          lastError: {
            code: 'max_candidates_exceeded',
            message: `Cannot add ${action.candidates.length} receipt(s): a case can hold at most ${CASE_MAX_RECEIPT_CANDIDATES} receipt candidates.`,
          },
        };
      }

      const seenIds = new Set(state.candidates.map((c) => c.candidateId));
      const incomingDocs: Array<{ candidateId: string; document: CaseDocument }> = [];

      for (const input of action.candidates) {
        if (seenIds.has(input.candidateId)) {
          return {
            ...state,
            lastError: {
              code: 'max_candidates_exceeded',
              candidateId: input.candidateId,
              message: `Duplicate candidate ID "${input.candidateId}" cannot be added.`,
            },
          };
        }
        seenIds.add(input.candidateId);

        if (input.document) {
          const existingOwner = findDuplicateDocumentOwner(
            input.document,
            state.bill,
            state.candidates,
          );
          if (existingOwner !== null) {
            return {
              ...state,
              lastError: makeDuplicateTriageError(existingOwner, input.candidateId),
            };
          }
          const batchDup = incomingDocs.find((entry) =>
            documentsShareIdentity(input.document as CaseDocument, entry.document),
          );
          if (batchDup) {
            return {
              ...state,
              lastError: makeDuplicateTriageError(batchDup.candidateId, input.candidateId),
            };
          }
          incomingDocs.push({ candidateId: input.candidateId, document: input.document });
        }
      }

      const added: CaseReceiptCandidate[] = action.candidates.map((input) => {
        const slot: CaseSlot = input.document
          ? {
              role: 'receipt',
              generation: 1,
              status: input.document.readStatus === 'ready' ? 'ready' : 'failed',
              document: input.document,
              pending: null,
              error: null,
            }
          : {
              role: 'receipt',
              generation: 1,
              status: 'reading',
              document: null,
              pending: {
                generation: 1,
                startedAt: input.startedAt,
                sourceLabel: input.label,
                intake: input.intake,
              },
              error: null,
            };

        return {
          candidateId: input.candidateId,
          label: input.label,
          slot,
          comparison: null,
          rank: 0,
        };
      });

      const { ranked, hasMultipleMatches } = evaluateAndRankCandidates(
        state.bill,
        [...state.candidates, ...added],
        compareFn,
      );

      const selection = resolveActiveSelection(
        ranked,
        state.activeCandidateId,
        state.manualSelection,
      );

      const activeChanged = selection.activeCandidateId !== state.activeCandidateId;
      if (!activeChanged) {
        return {
          ...state,
          candidates: ranked,
          hasMultipleMatches,
          lastError: null,
        };
      }

      const nextRevision = state.revision + 1;
      const activeCandidate = findCandidate(ranked, selection.activeCandidateId);
      const revokedApproval = state.activeCase.approval !== null;
      const revokedDraft = state.activeCase.draft !== null;
      const announcement = revokedApproval
        ? 'Active receipt changed after adding new receipts. Previous approval and draft were withdrawn.'
        : revokedDraft
          ? 'Active receipt changed after adding new receipts. Previous draft was withdrawn.'
          : activeCandidate
            ? `Added receipt candidates. Active receipt: ${activeCandidate.label}.`
            : 'Added receipt candidates.';

      const invalidation = createInvalidation({
        trigger: 'evidence_changed',
        role: 'receipt',
        previousRevision: state.revision,
        newRevision: nextRevision,
        previousActiveCase: state.activeCase,
        announcement,
      });

      const nextActiveCase = buildSyncedActiveCase({
        caseId: state.caseId,
        revision: nextRevision,
        bill: state.bill,
        activeCandidate,
        selectedOptionalClauseIds: state.activeCase.selectedOptionalClauseIds,
        lastInvalidation: invalidation,
        compareFn,
        buildDraftFn,
        allowDraft: true,
      });

      return {
        ...state,
        revision: nextRevision,
        candidates: ranked,
        activeCandidateId: selection.activeCandidateId,
        manualSelection: selection.manualSelection,
        hasMultipleMatches,
        activeCase: nextActiveCase,
        lastError: null,
        lastInvalidation: invalidation,
      };
    }

    case 'SELECT_CANDIDATE': {
      const target =
        action.candidateId !== null ? findCandidate(state.candidates, action.candidateId) : null;
      if (action.candidateId !== null && target === null) {
        return {
          ...state,
          lastError: {
            code: 'candidate_not_found',
            candidateId: action.candidateId,
            message: `Receipt candidate "${action.candidateId}" was not found.`,
          },
        };
      }

      if (action.candidateId === state.activeCandidateId) {
        if (state.manualSelection && state.lastError === null) {
          return state;
        }
        return {
          ...state,
          manualSelection: true,
          lastError: null,
        };
      }

      const nextRevision = state.revision + 1;
      const revokedApproval = state.activeCase.approval !== null;
      const revokedDraft = state.activeCase.draft !== null;

      let announcement: string;
      if (target === null) {
        announcement = revokedApproval
          ? 'Deselected the active receipt. Previous approval and draft were withdrawn.'
          : revokedDraft
            ? 'Deselected the active receipt. Previous draft was withdrawn.'
            : 'Deselected the active receipt.';
      } else {
        announcement = revokedApproval
          ? `Switched to ${target.label}. Previous approval and draft were withdrawn.`
          : revokedDraft
            ? `Switched to ${target.label}. Previous draft was withdrawn.`
            : `Switched to ${target.label}.`;
      }

      const invalidation = createInvalidation({
        trigger: 'candidate_selected',
        role: 'receipt',
        previousRevision: state.revision,
        newRevision: nextRevision,
        previousActiveCase: state.activeCase,
        announcement,
      });

      const nextActiveCase = buildSyncedActiveCase({
        caseId: state.caseId,
        revision: nextRevision,
        bill: state.bill,
        activeCandidate: target,
        selectedOptionalClauseIds: state.activeCase.selectedOptionalClauseIds,
        lastInvalidation: invalidation,
        compareFn,
        buildDraftFn,
        allowDraft: true,
      });

      return {
        ...state,
        revision: nextRevision,
        activeCandidateId: action.candidateId,
        manualSelection: true,
        activeCase: nextActiveCase,
        lastError: null,
        lastInvalidation: invalidation,
      };
    }

    case 'REMOVE_CANDIDATE': {
      const removed = findCandidate(state.candidates, action.candidateId);
      if (removed === null) {
        return {
          ...state,
          lastError: {
            code: 'candidate_not_found',
            candidateId: action.candidateId,
            message: `Receipt candidate "${action.candidateId}" was not found.`,
          },
        };
      }

      const remaining = state.candidates.filter((c) => c.candidateId !== action.candidateId);
      const { ranked, hasMultipleMatches } = evaluateAndRankCandidates(
        state.bill,
        remaining,
        compareFn,
      );

      const removedActive = action.candidateId === state.activeCandidateId;
      if (!removedActive) {
        return {
          ...state,
          candidates: ranked,
          hasMultipleMatches,
          lastError: null,
        };
      }

      const nextRevision = state.revision + 1;
      const selection = resolveActiveSelection(ranked, null, false);
      const nextActive = findCandidate(ranked, selection.activeCandidateId);
      const revokedApproval = state.activeCase.approval !== null;
      const revokedDraft = state.activeCase.draft !== null;
      const announcement = revokedApproval
        ? `Removed ${removed.label}. Previous approval and draft were withdrawn.`
        : revokedDraft
          ? `Removed ${removed.label}. Previous draft was withdrawn.`
          : `Removed ${removed.label}.`;

      const invalidation = createInvalidation({
        trigger: 'candidate_removed',
        role: 'receipt',
        previousRevision: state.revision,
        newRevision: nextRevision,
        previousActiveCase: state.activeCase,
        announcement,
      });

      const nextActiveCase = buildSyncedActiveCase({
        caseId: state.caseId,
        revision: nextRevision,
        bill: state.bill,
        activeCandidate: nextActive,
        selectedOptionalClauseIds: state.activeCase.selectedOptionalClauseIds,
        lastInvalidation: invalidation,
        compareFn,
        buildDraftFn,
        allowDraft: true,
      });

      return {
        ...state,
        revision: nextRevision,
        candidates: ranked,
        activeCandidateId: selection.activeCandidateId,
        manualSelection: selection.manualSelection,
        hasMultipleMatches,
        activeCase: nextActiveCase,
        lastError: null,
        lastInvalidation: invalidation,
      };
    }

    case 'REPLACE_CANDIDATE': {
      const existing = findCandidate(state.candidates, action.candidateId);
      if (existing === null) {
        return {
          ...state,
          lastError: {
            code: 'candidate_not_found',
            candidateId: action.candidateId,
            message: `Receipt candidate "${action.candidateId}" was not found.`,
          },
        };
      }

      if (action.document) {
        const dupOwner = findDuplicateDocumentOwner(
          action.document,
          state.bill,
          state.candidates,
          action.candidateId,
        );
        if (dupOwner !== null) {
          return {
            ...state,
            lastError: makeDuplicateTriageError(dupOwner, action.candidateId),
          };
        }
      }

      const nextGeneration = existing.slot.generation + 1;
      const nextSlot: CaseSlot = action.document
        ? {
            role: 'receipt',
            generation: nextGeneration,
            status: action.document.readStatus === 'ready' ? 'ready' : 'failed',
            document: action.document,
            pending: null,
            error: null,
          }
        : {
            role: 'receipt',
            generation: nextGeneration,
            status: 'reading',
            document: null,
            pending: {
              generation: nextGeneration,
              startedAt: action.startedAt,
              sourceLabel: action.label,
              intake: action.intake,
            },
            error: null,
          };

      const replacedCandidates = state.candidates.map((candidate) =>
        candidate.candidateId === action.candidateId
          ? {
              ...candidate,
              label: action.label,
              slot: nextSlot,
            }
          : candidate,
      );

      const { ranked, hasMultipleMatches } = evaluateAndRankCandidates(
        state.bill,
        replacedCandidates,
        compareFn,
      );

      const replacedActive = action.candidateId === state.activeCandidateId;
      const selection = replacedActive
        ? { activeCandidateId: action.candidateId, manualSelection: state.manualSelection }
        : resolveActiveSelection(ranked, state.activeCandidateId, state.manualSelection);

      const activeAffected =
        replacedActive || selection.activeCandidateId !== state.activeCandidateId;

      if (!activeAffected) {
        return {
          ...state,
          candidates: ranked,
          hasMultipleMatches,
          lastError: null,
        };
      }

      const nextRevision = state.revision + 1;
      const nextActive = findCandidate(ranked, selection.activeCandidateId);
      const revokedApproval = state.activeCase.approval !== null;
      const revokedDraft = state.activeCase.draft !== null;
      const announcement = revokedApproval
        ? `Replaced ${existing.label}. Previous approval and draft were withdrawn.`
        : revokedDraft
          ? `Replaced ${existing.label}. Previous draft was withdrawn.`
          : `Replaced ${existing.label}.`;

      const invalidation = createInvalidation({
        trigger: 'candidate_replaced',
        role: 'receipt',
        previousRevision: state.revision,
        newRevision: nextRevision,
        previousActiveCase: state.activeCase,
        announcement,
      });

      const nextActiveCase = buildSyncedActiveCase({
        caseId: state.caseId,
        revision: nextRevision,
        bill: state.bill,
        activeCandidate: nextActive,
        selectedOptionalClauseIds: state.activeCase.selectedOptionalClauseIds,
        lastInvalidation: invalidation,
        compareFn,
        buildDraftFn,
        allowDraft: Boolean(action.document),
      });

      return {
        ...state,
        revision: nextRevision,
        candidates: ranked,
        activeCandidateId: selection.activeCandidateId,
        manualSelection: selection.manualSelection,
        hasMultipleMatches,
        activeCase: nextActiveCase,
        lastError: null,
        lastInvalidation: invalidation,
      };
    }

    case 'RESOLVE_CANDIDATE_READ': {
      const existing = findCandidate(state.candidates, action.candidateId);
      if (
        existing === null ||
        action.generation !== existing.slot.generation ||
        existing.slot.status !== 'reading' ||
        existing.slot.pending?.generation !== action.generation
      ) {
        return state;
      }

      const dupOwner = findDuplicateDocumentOwner(
        action.document,
        state.bill,
        state.candidates,
        action.candidateId,
      );
      if (dupOwner !== null) {
        const failedSlot: CaseSlot = {
          role: 'receipt',
          generation: existing.slot.generation,
          status: 'failed',
          document: null,
          pending: null,
          error: makeDuplicateReadError(dupOwner),
        };
        const updatedCandidates = state.candidates.map((candidate) =>
          candidate.candidateId === action.candidateId
            ? { ...candidate, slot: failedSlot }
            : candidate,
        );
        const { ranked, hasMultipleMatches } = evaluateAndRankCandidates(
          state.bill,
          updatedCandidates,
          compareFn,
        );
        const selection = resolveActiveSelection(
          ranked,
          state.activeCandidateId,
          state.manualSelection,
        );
        const dupError = makeDuplicateTriageError(dupOwner, action.candidateId);
        const activeAffected =
          action.candidateId === state.activeCandidateId ||
          selection.activeCandidateId !== state.activeCandidateId;

        if (!activeAffected) {
          return {
            ...state,
            candidates: ranked,
            hasMultipleMatches,
            lastError: dupError,
          };
        }

        const nextRevision = state.revision + 1;
        const nextActive = findCandidate(ranked, selection.activeCandidateId);
        const invalidation = createInvalidation({
          trigger: 'read_failed',
          role: 'receipt',
          previousRevision: state.revision,
          newRevision: nextRevision,
          previousActiveCase: state.activeCase,
          announcement: dupError.message,
        });
        const nextActiveCase = buildSyncedActiveCase({
          caseId: state.caseId,
          revision: nextRevision,
          bill: state.bill,
          activeCandidate: nextActive,
          selectedOptionalClauseIds: state.activeCase.selectedOptionalClauseIds,
          lastInvalidation: invalidation,
          compareFn,
          buildDraftFn,
          allowDraft: true,
        });

        return {
          ...state,
          revision: nextRevision,
          candidates: ranked,
          activeCandidateId: selection.activeCandidateId,
          manualSelection: selection.manualSelection,
          hasMultipleMatches,
          activeCase: nextActiveCase,
          lastError: dupError,
          lastInvalidation: invalidation,
        };
      }

      const nextStatus: CaseSlotStatus =
        action.document.readStatus === 'ready' ? 'ready' : 'failed';
      const updatedSlot: CaseSlot = {
        role: 'receipt',
        generation: existing.slot.generation,
        status: nextStatus,
        document: action.document,
        pending: null,
        error: null,
      };
      const updatedCandidates = state.candidates.map((candidate) =>
        candidate.candidateId === action.candidateId
          ? { ...candidate, slot: updatedSlot }
          : candidate,
      );

      const { ranked, hasMultipleMatches } = evaluateAndRankCandidates(
        state.bill,
        updatedCandidates,
        compareFn,
      );
      const selection = resolveActiveSelection(
        ranked,
        state.activeCandidateId,
        state.manualSelection,
      );

      const activeAffected =
        action.candidateId === state.activeCandidateId ||
        selection.activeCandidateId !== state.activeCandidateId;

      if (!activeAffected) {
        return {
          ...state,
          candidates: ranked,
          hasMultipleMatches,
          lastError: null,
        };
      }

      const nextRevision = state.revision + 1;
      const nextActive = findCandidate(ranked, selection.activeCandidateId);
      const announcement =
        nextStatus === 'ready'
          ? `Finished reading ${existing.label}. Comparison updated.`
          : `${existing.label} could not be accepted. Review why it was blocked.`;

      const invalidation = createInvalidation({
        trigger: 'evidence_changed',
        role: 'receipt',
        previousRevision: state.revision,
        newRevision: nextRevision,
        previousActiveCase: state.activeCase,
        announcement,
      });

      const nextActiveCase = buildSyncedActiveCase({
        caseId: state.caseId,
        revision: nextRevision,
        bill: state.bill,
        activeCandidate: nextActive,
        selectedOptionalClauseIds: state.activeCase.selectedOptionalClauseIds,
        lastInvalidation: invalidation,
        compareFn,
        buildDraftFn,
        allowDraft: true,
      });

      return {
        ...state,
        revision: nextRevision,
        candidates: ranked,
        activeCandidateId: selection.activeCandidateId,
        manualSelection: selection.manualSelection,
        hasMultipleMatches,
        activeCase: nextActiveCase,
        lastError: null,
        lastInvalidation: invalidation,
      };
    }

    case 'FAIL_CANDIDATE_READ': {
      const existing = findCandidate(state.candidates, action.candidateId);
      if (
        existing === null ||
        action.generation !== existing.slot.generation ||
        existing.slot.status !== 'reading' ||
        existing.slot.pending?.generation !== action.generation
      ) {
        return state;
      }

      const failedSlot: CaseSlot = {
        role: 'receipt',
        generation: existing.slot.generation,
        status: 'failed',
        document: action.document ?? null,
        pending: null,
        error: action.error,
      };
      const updatedCandidates = state.candidates.map((candidate) =>
        candidate.candidateId === action.candidateId
          ? { ...candidate, slot: failedSlot }
          : candidate,
      );

      const { ranked, hasMultipleMatches } = evaluateAndRankCandidates(
        state.bill,
        updatedCandidates,
        compareFn,
      );
      const selection = resolveActiveSelection(
        ranked,
        state.activeCandidateId,
        state.manualSelection,
      );

      const activeAffected =
        action.candidateId === state.activeCandidateId ||
        selection.activeCandidateId !== state.activeCandidateId;

      if (!activeAffected) {
        return {
          ...state,
          candidates: ranked,
          hasMultipleMatches,
          lastError: null,
        };
      }

      const nextRevision = state.revision + 1;
      const nextActive = findCandidate(ranked, selection.activeCandidateId);
      const announcement = `Reading ${existing.label} failed: ${action.error.message}`;
      const invalidation = createInvalidation({
        trigger: 'read_failed',
        role: 'receipt',
        previousRevision: state.revision,
        newRevision: nextRevision,
        previousActiveCase: state.activeCase,
        announcement,
      });

      const nextActiveCase = buildSyncedActiveCase({
        caseId: state.caseId,
        revision: nextRevision,
        bill: state.bill,
        activeCandidate: nextActive,
        selectedOptionalClauseIds: state.activeCase.selectedOptionalClauseIds,
        lastInvalidation: invalidation,
        compareFn,
        buildDraftFn,
        allowDraft: true,
      });

      return {
        ...state,
        revision: nextRevision,
        candidates: ranked,
        activeCandidateId: selection.activeCandidateId,
        manualSelection: selection.manualSelection,
        hasMultipleMatches,
        activeCase: nextActiveCase,
        lastError: null,
        lastInvalidation: invalidation,
      };
    }

    case 'SET_BILL_FROM_VETTED': {
      if (action.document) {
        const dupOwner = findDuplicateDocumentOwner(
          action.document,
          createEmptySlot('bill', 0),
          state.candidates,
        );
        if (dupOwner !== null) {
          return {
            ...state,
            lastError: makeDuplicateTriageError(dupOwner),
          };
        }
      }

      const nextGeneration = state.bill.generation + 1;
      const nextRevision = state.revision + 1;
      const nextBill: CaseSlot = action.document
        ? {
            role: 'bill',
            generation: nextGeneration,
            status: action.document.readStatus === 'ready' ? 'ready' : 'failed',
            document: action.document,
            pending: null,
            error: null,
          }
        : {
            role: 'bill',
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

      const { ranked, hasMultipleMatches } = evaluateAndRankCandidates(
        nextBill,
        state.candidates,
        compareFn,
      );
      const selection = resolveActiveSelection(
        ranked,
        state.activeCandidateId,
        state.manualSelection,
      );
      const nextActive = findCandidate(ranked, selection.activeCandidateId);

      const revokedApproval = state.activeCase.approval !== null;
      const revokedDraft = state.activeCase.draft !== null;
      const announcement = revokedApproval
        ? 'Active bill changed. Previous approval and draft were withdrawn.'
        : revokedDraft
          ? 'Active bill changed. Previous draft was withdrawn.'
          : action.document
            ? 'Active bill loaded from vetted notice.'
            : 'Reading bill from vetted notice.';

      const invalidation = createInvalidation({
        trigger: action.document ? 'evidence_changed' : 'read_started',
        role: 'bill',
        previousRevision: state.revision,
        newRevision: nextRevision,
        previousActiveCase: state.activeCase,
        announcement,
      });

      const nextActiveCase = buildSyncedActiveCase({
        caseId: state.caseId,
        revision: nextRevision,
        bill: nextBill,
        activeCandidate: nextActive,
        selectedOptionalClauseIds: state.activeCase.selectedOptionalClauseIds,
        lastInvalidation: invalidation,
        compareFn,
        buildDraftFn,
        allowDraft: Boolean(action.document),
      });

      return {
        ...state,
        revision: nextRevision,
        bill: nextBill,
        candidates: ranked,
        activeCandidateId: selection.activeCandidateId,
        manualSelection: selection.manualSelection,
        hasMultipleMatches,
        activeCase: nextActiveCase,
        lastError: null,
        lastInvalidation: invalidation,
      };
    }

    case 'START_BILL_READ': {
      const nextGeneration = state.bill.generation + 1;
      const nextRevision = state.revision + 1;
      const nextBill: CaseSlot = {
        role: 'bill',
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

      const { ranked, hasMultipleMatches } = evaluateAndRankCandidates(
        nextBill,
        state.candidates,
        compareFn,
      );
      const nextActive = findCandidate(ranked, state.activeCandidateId);

      const revokedApproval = state.activeCase.approval !== null;
      const revokedDraft = state.activeCase.draft !== null;
      const announcement = revokedApproval
        ? 'Previous approval and draft were withdrawn while reading the new bill.'
        : revokedDraft
          ? 'Previous draft was withdrawn while reading the new bill.'
          : 'Reading bill.';

      const invalidation = createInvalidation({
        trigger: 'read_started',
        role: 'bill',
        previousRevision: state.revision,
        newRevision: nextRevision,
        previousActiveCase: state.activeCase,
        announcement,
      });

      const nextActiveCase = buildSyncedActiveCase({
        caseId: state.caseId,
        revision: nextRevision,
        bill: nextBill,
        activeCandidate: nextActive,
        selectedOptionalClauseIds: state.activeCase.selectedOptionalClauseIds,
        lastInvalidation: invalidation,
        compareFn,
        buildDraftFn: undefined,
        allowDraft: false,
      });

      return {
        ...state,
        revision: nextRevision,
        bill: nextBill,
        candidates: ranked,
        hasMultipleMatches,
        activeCase: nextActiveCase,
        lastError: null,
        lastInvalidation: invalidation,
      };
    }

    case 'RESOLVE_BILL_READ': {
      if (
        action.generation !== state.bill.generation ||
        state.bill.status !== 'reading' ||
        state.bill.pending?.generation !== action.generation
      ) {
        return state;
      }

      const dupOwner = findDuplicateDocumentOwner(
        action.document,
        createEmptySlot('bill', 0),
        state.candidates,
      );
      if (dupOwner !== null) {
        const nextRevision = state.revision + 1;
        const failedBill: CaseSlot = {
          role: 'bill',
          generation: state.bill.generation,
          status: 'failed',
          document: null,
          pending: null,
          error: makeDuplicateReadError(dupOwner),
        };
        const { ranked, hasMultipleMatches } = evaluateAndRankCandidates(
          failedBill,
          state.candidates,
          compareFn,
        );
        const nextActive = findCandidate(ranked, state.activeCandidateId);
        const dupError = makeDuplicateTriageError(dupOwner);
        const invalidation = createInvalidation({
          trigger: 'read_failed',
          role: 'bill',
          previousRevision: state.revision,
          newRevision: nextRevision,
          previousActiveCase: state.activeCase,
          announcement: dupError.message,
        });
        const nextActiveCase = buildSyncedActiveCase({
          caseId: state.caseId,
          revision: nextRevision,
          bill: failedBill,
          activeCandidate: nextActive,
          selectedOptionalClauseIds: state.activeCase.selectedOptionalClauseIds,
          lastInvalidation: invalidation,
          compareFn,
          buildDraftFn: undefined,
          allowDraft: false,
        });

        return {
          ...state,
          revision: nextRevision,
          bill: failedBill,
          candidates: ranked,
          hasMultipleMatches,
          activeCase: nextActiveCase,
          lastError: dupError,
          lastInvalidation: invalidation,
        };
      }

      const nextRevision = state.revision + 1;
      const nextStatus: CaseSlotStatus =
        action.document.readStatus === 'ready' ? 'ready' : 'failed';
      const nextBill: CaseSlot = {
        role: 'bill',
        generation: state.bill.generation,
        status: nextStatus,
        document: action.document,
        pending: null,
        error: null,
      };

      const { ranked, hasMultipleMatches } = evaluateAndRankCandidates(
        nextBill,
        state.candidates,
        compareFn,
      );
      const selection = resolveActiveSelection(
        ranked,
        state.activeCandidateId,
        state.manualSelection,
      );
      const nextActive = findCandidate(ranked, selection.activeCandidateId);

      const announcement =
        nextStatus === 'ready'
          ? 'Finished reading the bill. Comparison updated.'
          : 'The bill could not be accepted. Review why it was blocked.';

      const invalidation = createInvalidation({
        trigger: 'evidence_changed',
        role: 'bill',
        previousRevision: state.revision,
        newRevision: nextRevision,
        previousActiveCase: state.activeCase,
        announcement,
      });

      const nextActiveCase = buildSyncedActiveCase({
        caseId: state.caseId,
        revision: nextRevision,
        bill: nextBill,
        activeCandidate: nextActive,
        selectedOptionalClauseIds: state.activeCase.selectedOptionalClauseIds,
        lastInvalidation: invalidation,
        compareFn,
        buildDraftFn,
        allowDraft: true,
      });

      return {
        ...state,
        revision: nextRevision,
        bill: nextBill,
        candidates: ranked,
        activeCandidateId: selection.activeCandidateId,
        manualSelection: selection.manualSelection,
        hasMultipleMatches,
        activeCase: nextActiveCase,
        lastError: null,
        lastInvalidation: invalidation,
      };
    }

    case 'FAIL_BILL_READ': {
      if (
        action.generation !== state.bill.generation ||
        state.bill.status !== 'reading' ||
        state.bill.pending?.generation !== action.generation
      ) {
        return state;
      }

      const nextRevision = state.revision + 1;
      const failedBill: CaseSlot = {
        role: 'bill',
        generation: state.bill.generation,
        status: 'failed',
        document: action.document ?? null,
        pending: null,
        error: action.error,
      };
      const { ranked, hasMultipleMatches } = evaluateAndRankCandidates(
        failedBill,
        state.candidates,
        compareFn,
      );
      const nextActive = findCandidate(ranked, state.activeCandidateId);

      const announcement = state.activeCase.approval !== null
        ? 'Reading the bill failed. Previous approval and draft remain withdrawn.'
        : `Reading the bill failed: ${action.error.message}`;

      const invalidation = createInvalidation({
        trigger: 'read_failed',
        role: 'bill',
        previousRevision: state.revision,
        newRevision: nextRevision,
        previousActiveCase: state.activeCase,
        announcement,
      });

      const nextActiveCase = buildSyncedActiveCase({
        caseId: state.caseId,
        revision: nextRevision,
        bill: failedBill,
        activeCandidate: nextActive,
        selectedOptionalClauseIds: state.activeCase.selectedOptionalClauseIds,
        lastInvalidation: invalidation,
        compareFn,
        buildDraftFn: undefined,
        allowDraft: false,
      });

      return {
        ...state,
        revision: nextRevision,
        bill: failedBill,
        candidates: ranked,
        hasMultipleMatches,
        activeCase: nextActiveCase,
        lastError: null,
        lastInvalidation: invalidation,
      };
    }

    case 'REMOVE_BILL': {
      const nextGeneration = state.bill.generation + 1;
      const nextRevision = state.revision + 1;
      const emptyBill = createEmptySlot('bill', nextGeneration);

      const { ranked, hasMultipleMatches } = evaluateAndRankCandidates(
        emptyBill,
        state.candidates,
        compareFn,
      );
      const nextActive = findCandidate(ranked, state.activeCandidateId);

      const revokedApproval = state.activeCase.approval !== null;
      const revokedDraft = state.activeCase.draft !== null;
      const announcement = revokedApproval
        ? 'Removed the bill. Previous approval and draft were withdrawn.'
        : revokedDraft
          ? 'Removed the bill. Previous draft was withdrawn.'
          : 'Removed the bill.';

      const invalidation = createInvalidation({
        trigger: 'slot_removed',
        role: 'bill',
        previousRevision: state.revision,
        newRevision: nextRevision,
        previousActiveCase: state.activeCase,
        announcement,
      });

      const nextActiveCase = buildSyncedActiveCase({
        caseId: state.caseId,
        revision: nextRevision,
        bill: emptyBill,
        activeCandidate: nextActive,
        selectedOptionalClauseIds: state.activeCase.selectedOptionalClauseIds,
        lastInvalidation: invalidation,
        compareFn,
        buildDraftFn: undefined,
        allowDraft: false,
      });

      return {
        ...state,
        revision: nextRevision,
        bill: emptyBill,
        candidates: ranked,
        hasMultipleMatches,
        activeCase: nextActiveCase,
        lastError: null,
        lastInvalidation: invalidation,
      };
    }

    case 'SET_OPTIONAL_CLAUSES': {
      const nextActiveCase = transitionCase(state.activeCase, action, options);
      return {
        ...state,
        revision: nextActiveCase.revision,
        activeCase: nextActiveCase,
        lastError: null,
        lastInvalidation: nextActiveCase.lastInvalidation,
      };
    }

    case 'APPROVE_DRAFT': {
      const nextActiveCase = transitionCase(state.activeCase, action, options);
      return {
        ...state,
        revision: nextActiveCase.revision,
        activeCase: nextActiveCase,
        lastError: null,
        lastInvalidation: nextActiveCase.lastInvalidation,
      };
    }

    case 'REVOKE_APPROVAL': {
      const nextActiveCase = transitionCase(state.activeCase, action, options);
      return {
        ...state,
        revision: nextActiveCase.revision,
        activeCase: nextActiveCase,
        lastError: null,
        lastInvalidation: nextActiveCase.lastInvalidation,
      };
    }

    case 'RECORD_BATCH_TELEMETRY': {
      return {
        ...state,
        batchTelemetry: action.telemetry,
        lastError: null,
      };
    }

    case 'CLEAR_TRIAGE': {
      const nextRevision = state.revision + 1;
      const nextBill = createEmptySlot('bill', state.bill.generation + 1);
      const nextCaseId = action.newCaseId ?? createInitialCaseState().caseId;

      const revokedApproval = state.activeCase.approval !== null;
      const revokedDraft = state.activeCase.draft !== null;
      const announcement = revokedApproval
        ? 'Triage cleared. All documents, draft, and approval were removed.'
        : revokedDraft
          ? 'Triage cleared. All documents and draft were removed.'
          : 'Triage cleared.';

      const invalidation = createInvalidation({
        trigger: 'triage_cleared',
        role: null,
        previousRevision: state.revision,
        newRevision: nextRevision,
        previousActiveCase: state.activeCase,
        announcement,
      });

      const nextActiveCase = buildSyncedActiveCase({
        caseId: nextCaseId,
        revision: nextRevision,
        bill: nextBill,
        activeCandidate: null,
        selectedOptionalClauseIds: [],
        lastInvalidation: invalidation,
        compareFn,
        buildDraftFn: undefined,
        allowDraft: false,
      });

      return {
        contractVersion: CASE_CONTRACT_VERSION,
        caseId: nextCaseId,
        revision: nextRevision,
        bill: nextBill,
        candidates: [],
        activeCandidateId: null,
        manualSelection: false,
        hasMultipleMatches: false,
        batchTelemetry: null,
        activeCase: nextActiveCase,
        lastError: null,
        lastInvalidation: invalidation,
      };
    }
  }
};
