/**
 * Owly V3 Case Investigation & Multi-Receipt Triage Engine (`plainpaper.case/v1`).
 *
 * Clean, browser-safe barrel export for UI integration (Issue #10) and tests.
 * Zero Node built-in imports.
 */

// Contract constants & types
export * from './types.ts';

// Pure comparison & deterministic candidate ranking
export {
  compareCase,
  computeValueDiff,
  rankReceiptCandidates,
} from './compare.ts';

// Single-pair V3 state machine
export {
  createInitialCaseState,
  isApprovalValidForCase,
  transitionCase,
} from './state.ts';

// Multi-receipt triage state machine (M17-1)
export {
  createInitialTriageState,
  transitionTriageState,
} from './triage-state.ts';

// Browser photo readers & bounded parallel fan-out (M1, M17-2)
export {
  readCaseDocument,
  releaseCaseDocumentMedia,
} from './read.ts';

export {
  readReceiptsInParallel,
} from './read-batch.ts';

// V2 -> V3 vetted notice handoff (M17-2)
export {
  createNoticeHandoffPayload,
} from './handoff.ts';
export type { CreateNoticeHandoffOptions } from './handoff.ts';

// Deterministic EN / ES / EL comparison copy (M17-3)
export {
  CASE_COPY_LOCALES,
  CASE_STATUS_PILL_COPY,
  formatCandidateStatusPill,
  formatCaseVerdictCopy,
  formatRevocationAnnouncement,
} from './copy.ts';

// Allowlisted response drafting, export gate & print rendering (M3)
export {
  buildCaseDraft,
  renderCaseDraftText,
  renderCasePrintDocument,
  sanitizeInlineText,
  sha256Hex,
  verifyExportPermission,
  verifyExportPermission as verifyExport,
} from './response.ts';
