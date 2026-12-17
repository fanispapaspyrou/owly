/**
 * Owly V3 Case Investigation contract (`plainpaper.case/v1`).
 *
 * Frozen in M0 for parallel implementation across:
 *   - M1: runtime OCR + extraction + local span/box anchoring (`read.ts`, `scripts/lib/case-*.ts`)
 *   - M2: pure comparison rules + synchronous invalidation state machine (`compare.ts`, `state.ts`)
 *   - M3: allowlisted response clauses + approval-bound export (`response.ts`, `ResponseReview.tsx`)
 *   - M4: UI integration (`Case*.tsx`, `App.tsx`)
 *   - M5: Paper Lab image generator (`PaperLab.tsx`) — uses the same raw-image intake path
 *   - M6: offline/live evaluation harness (`scripts/case-benchmark.ts`)
 *
 * Rules:
 *   - `unknown` / `ambiguous` / `unresolved` are always representable; never invent values.
 *   - Model outputs never supply coordinates; `bounds` come only from local `PhotoLine` geometry.
 *   - Approval binds to an exact `(caseId, revision, draftDigest, selectedClauseIds, documentIds)`
 *     tuple — never a bare boolean.
 *   - Fixtures carry `origin.mode = 'fixture'` and must never masquerade as live results.
 */
import type { PhotoLine, PhotoRect } from '../photo-geometry.ts';
import type { AnchoredSpan, InjectionSpan, SkepticResult } from '../types.ts';

export const CASE_CONTRACT_VERSION = 'plainpaper.case/v1' as const;
export type CaseContractVersion = typeof CASE_CONTRACT_VERSION;

export const CASE_READ_ENDPOINT = '/api/case/read' as const;
export const CASE_ROLE_HEADER = 'x-plainpaper-case-role' as const;
export const CASE_BOTTOM_LINE = 'Only the issuer can confirm your balance.' as const;

/* ------------------------------------------------------------------------- */
/* Roles, failures, and read provenance                                      */
/* ------------------------------------------------------------------------- */

export const CASE_DOCUMENT_ROLES = ['bill', 'receipt'] as const;
export type CaseDocumentRole = (typeof CASE_DOCUMENT_ROLES)[number];

export const CASE_DETECTED_ROLES = ['bill', 'receipt', 'other', 'unknown'] as const;
export type CaseDetectedRole = (typeof CASE_DETECTED_ROLES)[number];

export const CASE_READ_STATUSES = ['ready', 'refused', 'failed'] as const;
export type CaseReadStatus = (typeof CASE_READ_STATUSES)[number];

export const CASE_SLOT_STATUSES = ['empty', 'reading', 'ready', 'failed'] as const;
export type CaseSlotStatus = (typeof CASE_SLOT_STATUSES)[number];

export const CASE_READ_FAILURE_CODES = [
  // Photo / OCR intake codes (shared with scripts/lib/photo-ocr.ts)
  'unsupported_type',
  'too_large',
  'image_too_large',
  'empty_file',
  'image_unreadable',
  'ocr_empty',
  'garbled_text',
  'ocr_timeout',
  'ocr_failed',
  'text_too_long',
  'tool_unavailable',
  // Case proxy / live model / client codes
  'live_disabled',
  'invalid_role',
  'rate_limited',
  'extractor_timeout',
  'extractor_failed',
  'extractor_invalid',
  'skeptic_required_failed',
  'hostile_document',
  'wrong_role',
  'network_error',
  'cancelled',
  'malformed_response',
] as const;
export type CaseReadFailureCode = (typeof CASE_READ_FAILURE_CODES)[number];

export interface CaseReadError {
  code: CaseReadFailureCode;
  message: string;
  recovery: string[];
  retryable: boolean;
  /** HTTP status when originating from the local proxy, if applicable. */
  httpStatus?: number;
}

export type CaseLiveIntake = 'photo' | 'paper_lab';

export interface CaseReadOrigin {
  mode: 'live' | 'fixture';
  intake: CaseLiveIntake | 'fixture';
}

export const CASE_EXTRACTOR_STATUSES = [
  'completed',
  'timeout',
  'error',
  'invalid',
  'skipped',
] as const;
export type CaseExtractorStatus = (typeof CASE_EXTRACTOR_STATUSES)[number];

/**
 * Sanitized runtime receipt for one document read.
 * Must never contain raw image bytes, OCR text, secrets, or private prompts.
 */
export interface CaseExtractionReceipt {
  ocr_ms: number | null;
  extract_ms: number | null;
  skeptic_ms: number | null;
  verify_ms: number | null;
  total_ms: number;
  extract_model: string | null;
  skeptic_model: string | null;
  /** Sum of provider-reported costs; null when any answered call omitted cost. */
  cost_usd: number | null;
  retries: number;
  extractorStatus: CaseExtractorStatus;
  skeptic: SkepticResult;
}

/* ------------------------------------------------------------------------- */
/* Document & Fact primitives                                                */
/* ------------------------------------------------------------------------- */

export const CASE_DOCUMENT_ISSUE_CODES = [
  'hostile_instruction',
  'wrong_role',
  'contradictory_within_page',
  'competing_candidates',
  'ambiguous_anchor',
  'missing_ocr_boxes',
  'unverified_due_date',
  'skeptic_warning',
  'skeptic_failed',
  'low_ocr_confidence',
] as const;
export type CaseDocumentIssueCode = (typeof CASE_DOCUMENT_ISSUE_CODES)[number];

export interface CaseDocumentIssue {
  code: CaseDocumentIssueCode;
  severity: 'error' | 'warning';
  field?: CaseFactField;
  message: string;
  span?: AnchoredSpan | null;
}

export interface CaseOcrPayload {
  text: string;
  lines: PhotoLine[];
  language: 'en' | 'es' | 'el' | 'other';
  averageConfidence?: number;
}

/** Browser-side image handle; caller owns `imageUrl` and revokes it on replace/reset. */
export interface CaseDocumentImage {
  imageUrl: string;
  mimeType: 'image/png' | 'image/jpeg';
  width: number;
  height: number;
  alt?: string;
}

/** Wire image returned by `POST /api/case/read` before browser Blob URL creation. */
export interface CaseDocumentWireImage {
  image_base64: string;
  mime_type: 'image/png' | 'image/jpeg';
  width: number;
  height: number;
}

export const CASE_FACT_FIELDS = [
  'issuer',
  'recipient',
  'amount',
  'payment_reference',
  'transaction_id',
  'issue_date',
  'due_date',
  'completed_date',
  'payment_status',
] as const;
export type CaseFactField = (typeof CASE_FACT_FIELDS)[number];

export const CASE_FACT_STATUSES = [
  'anchored',
  'ambiguous',
  'unresolved',
  'conflicting',
] as const;
export type CaseFactStatus = (typeof CASE_FACT_STATUSES)[number];

export const CASE_PAYMENT_STATUS_VALUES = [
  'completed',
  'pending',
  'reversed',
  'failed',
  'unknown',
] as const;
export type CasePaymentStatusValue = (typeof CASE_PAYMENT_STATUS_VALUES)[number];

export type CaseFactTypedValue =
  | {
      kind: 'party';
      display: string;
      /** Conservative whitespace/case normalization only. */
      normalized: string;
    }
  | {
      kind: 'money';
      /** Integer minor units (e.g. 124000 for EUR 1,240.00). */
      minorUnits: number;
      /** Explicit ISO 4217 currency code (e.g. 'EUR', 'USD'). */
      currency: string;
      formatted: string;
    }
  | {
      kind: 'reference';
      /** Exact printed token; leading zeros preserved, no fuzzy O/0 correction. */
      verbatim: string;
    }
  | {
      kind: 'date';
      /** Unambiguous ISO calendar date YYYY-MM-DD. */
      iso: string;
    }
  | {
      kind: 'payment_status';
      state: CasePaymentStatusValue;
    };

/**
 * Local span anchoring for a fact.
 * `valueSpan` locates the printed value; `contextSpan` includes its printed label.
 * `bounds` and `lines` come strictly from deterministic OCR line geometry.
 */
export interface CaseFactAnchor {
  valueSpan: AnchoredSpan;
  contextSpan: AnchoredSpan;
  bounds: PhotoRect | null;
  lines: PhotoLine[];
}

export interface CaseFact {
  id: string;
  documentId: string;
  field: CaseFactField;
  status: CaseFactStatus;
  rawValue: string;
  labelQuote: string | null;
  typedValue: CaseFactTypedValue | null;
  /** Present only when uniquely grounded in OCR text; ambiguous anchors stay null. */
  anchor: CaseFactAnchor | null;
  note?: string;
}

export interface CaseDocument {
  /** Immutable ID bound to raw image bytes (e.g. `sha256:<hex>`). */
  id: string;
  /** Hex SHA-256 of the raw submitted image bytes; identical bytes cannot count twice. */
  contentDigest: string;
  /** Slot role requested for this read. */
  role: CaseDocumentRole;
  /** Role inferred from printed content; mismatches are blocked deterministically. */
  detectedRole: CaseDetectedRole;
  sourceLabel: string;
  origin: CaseReadOrigin;
  readStatus: CaseReadStatus;
  ocr: CaseOcrPayload;
  image: CaseDocumentImage | null;
  facts: CaseFact[];
  issues: CaseDocumentIssue[];
  injectionSpans: InjectionSpan[];
  receipt: CaseExtractionReceipt;
}

export type CaseDocumentWire = Omit<CaseDocument, 'image'> & {
  image: CaseDocumentWireImage | null;
};

/* ------------------------------------------------------------------------- */
/* Comparison findings & decision table                                      */
/* ------------------------------------------------------------------------- */

export const CASE_FINDING_OUTCOMES = [
  'blocked',
  'conflict',
  'insufficient',
  'chronology_blocked',
  'match',
] as const;
export type CaseFindingOutcome = (typeof CASE_FINDING_OUTCOMES)[number];

export const CASE_VERDICTS = [
  'needs_documents',
  'blocked',
  'conflict',
  'insufficient',
  'chronology_blocked',
  'match_ready',
] as const;
export type CaseVerdict = (typeof CASE_VERDICTS)[number];

export const CASE_COMPARISON_FIELDS = [
  'document',
  'payment_reference',
  'amount',
  'party',
  'payment_status',
  'chronology',
] as const;
export type CaseComparisonField = (typeof CASE_COMPARISON_FIELDS)[number];

export const CASE_FINDING_RULE_IDS = [
  'documents.missing',
  'document.pending',
  'document.failed',
  'document.hostile',
  'document.wrong_role',
  'document.duplicate_bytes',
  'document.internal_contradiction',
  'field.reference_match',
  'field.reference_mismatch',
  'field.reference_insufficient',
  'field.amount_match',
  'field.amount_mismatch',
  'field.currency_mismatch',
  'field.amount_insufficient',
  'field.party_match',
  'field.party_mismatch',
  'field.party_insufficient',
  'field.status_completed',
  'field.status_not_completed',
  'field.status_insufficient',
  'field.chronology_ok',
  'field.chronology_same_or_later',
  'field.chronology_insufficient',
] as const;
export type CaseFindingRuleId = (typeof CASE_FINDING_RULE_IDS)[number];

/** Character-level difference for two comparable printed strings (e.g. 842719 vs 842718). */
export interface CaseValueDiff {
  billValue: string;
  receiptValue: string;
  /** Zero-based character indices where billValue and receiptValue differ. */
  diffIndices: number[];
  /** First differing character index, or null when lengths/values match. */
  firstDiffIndex: number | null;
}

export interface CaseFinding {
  ruleId: CaseFindingRuleId;
  outcome: CaseFindingOutcome;
  /** Decision table priority: 1=blocked, 2=conflict, 3=insufficient, 4=chronology, 5=match. */
  priority: 1 | 2 | 3 | 4 | 5;
  field: CaseComparisonField;
  headline: string;
  reason: string;
  supportingFactIds: string[];
  conflictingFactIds: string[];
  diff: CaseValueDiff | null;
}

export interface CaseComparisonResult {
  verdict: CaseVerdict;
  headline: string;
  nextAction: string;
  findings: CaseFinding[];
  canDraft: boolean;
}

/* ------------------------------------------------------------------------- */
/* Draft, allowlisted clauses, and version-bound approval                    */
/* ------------------------------------------------------------------------- */

export const CASE_CLAUSE_IDS = [
  'bill_request',
  'receipt_details',
  'confirm_crediting',
  'request_updated_statement',
] as const;
export type CaseClauseId = (typeof CASE_CLAUSE_IDS)[number];

export interface CaseClause {
  id: CaseClauseId;
  kind: 'factual' | 'question';
  required: boolean;
  selected: boolean;
  text: string;
  citationNumbers: number[];
  supportingFactIds: string[];
  findingRuleIds: CaseFindingRuleId[];
}

export interface CaseSourceIndexEntry {
  index: number;
  documentId: string;
  role: CaseDocumentRole;
  label: string;
  factIds: string[];
  excerpt: string;
}

export interface CaseAttachmentChecklistItem {
  id: string;
  label: string;
  documentId: string | null;
  note: string;
}

export interface CaseDraft {
  contractVersion: CaseContractVersion;
  caseId: string;
  revision: number;
  /** Deterministic digest binding the exact rendered text, clauses, and document IDs. */
  draftDigest: string;
  documentIds: {
    bill: string;
    receipt: string;
  };
  clauses: CaseClause[];
  renderedText: string;
  sourceIndex: CaseSourceIndexEntry[];
  attachmentChecklist: CaseAttachmentChecklistItem[];
  footerNotice: typeof CASE_BOTTOM_LINE;
}

/**
 * Human review approval bound to one exact case revision and draft digest.
 * Any slot change, selection toggle, or clear revokes this binding synchronously.
 */
export interface CaseApprovalBinding {
  caseId: string;
  revision: number;
  draftDigest: string;
  selectedClauseIds: CaseClauseId[];
  documentIds: {
    bill: string;
    receipt: string;
  };
  approvedAt: string;
}

export const CASE_EXPORT_BLOCK_REASONS = [
  'verdict_not_ready',
  'draft_missing',
  'approval_missing',
  'case_id_mismatch',
  'revision_stale',
  'draft_digest_mismatch',
  'documents_changed',
  'clauses_changed',
  'unsupported_factual_clause',
] as const;
export type CaseExportBlockReason = (typeof CASE_EXPORT_BLOCK_REASONS)[number];

export type CaseExportCheck =
  | { allowed: true; draft: CaseDraft; approval: CaseApprovalBinding }
  | { allowed: false; reason: CaseExportBlockReason; message: string };

export interface CasePrintModel {
  title: string;
  bodyText: string;
  sourceIndex: CaseSourceIndexEntry[];
  attachmentChecklist: CaseAttachmentChecklistItem[];
  footerNotice: typeof CASE_BOTTOM_LINE;
  revision: number;
  draftDigest: string;
}

/* ------------------------------------------------------------------------- */
/* Case state machine & synchronous invalidation                             */
/* ------------------------------------------------------------------------- */

export interface CasePendingRead {
  generation: number;
  startedAt: string;
  sourceLabel: string;
  intake: CaseReadOrigin['intake'];
}

export interface CaseSlot {
  role: CaseDocumentRole;
  /** Monotonic per-slot generation; late results for earlier generations are discarded. */
  generation: number;
  status: CaseSlotStatus;
  document: CaseDocument | null;
  pending: CasePendingRead | null;
  error: CaseReadError | null;
}

export type CaseInvalidationTrigger =
  | 'read_started'
  | 'slot_removed'
  | 'slot_retried'
  | 'case_cleared'
  | 'read_failed'
  | 'evidence_changed'
  | 'clause_selection_changed'
  | 'candidate_selected'
  | 'candidate_removed'
  | 'candidate_replaced'
  | 'triage_cleared';

export interface CaseInvalidationEvent {
  trigger: CaseInvalidationTrigger;
  role: CaseDocumentRole | null;
  previousRevision: number;
  newRevision: number;
  revokedDraft: boolean;
  revokedApproval: boolean;
  announcement: string;
}

export interface CaseState {
  contractVersion: CaseContractVersion;
  caseId: string;
  /** Monotonically incremented on every state change affecting evidence or approval. */
  revision: number;
  slots: {
    bill: CaseSlot;
    receipt: CaseSlot;
  };
  verdict: CaseVerdict;
  headline: string;
  nextAction: string;
  findings: CaseFinding[];
  selectedOptionalClauseIds: CaseClauseId[];
  draft: CaseDraft | null;
  approval: CaseApprovalBinding | null;
  lastInvalidation: CaseInvalidationEvent | null;
}

export type CaseAction =
  | {
      type: 'START_READ';
      role: CaseDocumentRole;
      sourceLabel: string;
      intake: CaseReadOrigin['intake'];
      startedAt: string;
    }
  | {
      type: 'RESOLVE_READ';
      role: CaseDocumentRole;
      generation: number;
      document: CaseDocument;
    }
  | {
      type: 'FAIL_READ';
      role: CaseDocumentRole;
      generation: number;
      error: CaseReadError;
      /** Optional refused document preserved so the user can inspect why it was blocked. */
      document?: CaseDocument | null;
    }
  | {
      type: 'REMOVE_SLOT';
      role: CaseDocumentRole;
    }
  | {
      type: 'RETRY_SLOT';
      role: CaseDocumentRole;
      sourceLabel: string;
      intake: CaseReadOrigin['intake'];
      startedAt: string;
    }
  | {
      type: 'SET_OPTIONAL_CLAUSES';
      selectedOptionalClauseIds: CaseClauseId[];
    }
  | {
      type: 'APPROVE_DRAFT';
      approvedAt: string;
    }
  | {
      type: 'REVOKE_APPROVAL';
    }
  | {
      type: 'CLEAR_CASE';
      newCaseId?: string;
    };

/* ------------------------------------------------------------------------- */
/* API wire contract & module callback signatures                            */
/* ------------------------------------------------------------------------- */

export type CaseReadApiResponse =
  | {
      contract_version: CaseContractVersion;
      ok: true;
      document: CaseDocumentWire;
    }
  | {
      contract_version: CaseContractVersion;
      ok: false;
      error: CaseReadError;
      /** Optional refused document (e.g. hostile page or wrong role) for honest inspection. */
      document?: CaseDocumentWire | null;
    };

export interface CaseReadClientOptions {
  signal?: AbortSignal;
  intake?: CaseLiveIntake;
  fetchImpl?: typeof fetch;
  createObjectURL?: (blob: Blob) => string;
}

export type CaseReadClientResult =
  | { ok: true; document: CaseDocument }
  | { ok: false; error: CaseReadError; document?: CaseDocument | null };

/** Agreed M1 browser client function signatures (`app/src/lib/case/read.ts`). */
export type ReadCaseDocumentFn = (
  file: Blob | File,
  role: CaseDocumentRole,
  options?: CaseReadClientOptions,
) => Promise<CaseReadClientResult>;

export type ReleaseCaseDocumentMediaFn = (doc: CaseDocument | null | undefined) => void;

/** Agreed M2 pure comparison function signature (`app/src/lib/case/compare.ts`). */
export type CompareCaseFn = (slots: CaseState['slots']) => CaseComparisonResult;

/** Optional seams injected into `transitionCase` so M2 and M3 remain decoupled. */
export interface CaseTransitionOptions {
  compare?: CompareCaseFn;
  buildDraft?: BuildCaseDraftFn;
}

/** Agreed M2 state machine signatures (`app/src/lib/case/state.ts`). */
export type CreateInitialCaseStateFn = (caseId?: string) => CaseState;

export type TransitionCaseFn = (
  state: CaseState,
  action: CaseAction,
  options?: CaseTransitionOptions,
) => CaseState;

export type IsApprovalValidForCaseFn = (
  state: CaseState,
  approval?: CaseApprovalBinding | null,
) => boolean;

/** Agreed M3 draft builder, export gate & renderer signatures (`app/src/lib/case/response.ts`). */
export type BuildCaseDraftFn = (
  state: CaseState,
  selectedOptionalClauseIds?: CaseClauseId[],
) => CaseDraft | null;

export type VerifyExportPermissionFn = (
  state: CaseState,
  draft?: CaseDraft | null,
  approval?: CaseApprovalBinding | null,
) => CaseExportCheck;

export type RenderCaseDraftTextFn = (draft: CaseDraft) => string;
export type RenderCasePrintDocumentFn = (draft: CaseDraft) => CasePrintModel;

/** Agreed M3/M4 UI callback surface (`Case*.tsx` & `ResponseReview.tsx`). */
export interface CaseUiCallbacks {
  onSubmitPhoto: (role: CaseDocumentRole, file: Blob | File, intake?: CaseLiveIntake) => void;
  onRetrySlot: (role: CaseDocumentRole) => void;
  onRemoveSlot: (role: CaseDocumentRole) => void;
  onClearCase: () => void;
  onSelectFact: (documentId: string, factId: string) => void;
  onToggleOptionalClause: (clauseId: CaseClauseId, selected: boolean) => void;
  onApproveDraft: () => void;
  onRevokeApproval: () => void;
  onCopyDraft: () => Promise<boolean>;
  onPrintDraft: () => boolean;
}

/* ------------------------------------------------------------------------- */
/* Issue #17 (Decision 0005): Multi-receipt triage, batch fan-out & copy     */
/* ------------------------------------------------------------------------- */

export const CASE_MAX_RECEIPT_CANDIDATES = 5 as const;
export const CASE_DEFAULT_BATCH_CONCURRENCY = 3 as const;
export const CASE_MAX_BATCH_CONCURRENCY = 4 as const;

export const CASE_COPY_LANGUAGES = ['en', 'es', 'el'] as const;
export type CaseCopyLanguage = (typeof CASE_COPY_LANGUAGES)[number];

export interface CaseReceiptCandidate {
  candidateId: string;
  label: string;
  slot: CaseSlot;
  comparison: CaseComparisonResult | null;
  /** Deterministic 1-based triage rank (1 = best / highest priority). */
  rank: number;
}

export interface CaseTriageBatchTelemetry {
  totalCandidates: number;
  completed: number;
  failed: number;
  concurrency: number;
  wallTimeMs: number | null;
  sumDocMs: number | null;
  /** Sum of provider-reported costs; null when any answered call omitted cost. */
  totalCostUsd: number | null;
  models: string[];
}

export const CASE_TRIAGE_ERROR_CODES = [
  'max_candidates_exceeded',
  'duplicate_document_bytes',
  'candidate_not_found',
] as const;
export type CaseTriageErrorCode = (typeof CASE_TRIAGE_ERROR_CODES)[number];

export interface CaseTriageError {
  code: CaseTriageErrorCode;
  message: string;
  candidateId?: string;
  duplicateOfId?: string;
}

export interface CaseTriageState {
  contractVersion: CaseContractVersion;
  caseId: string;
  /** Monotonically incremented on every state change affecting evidence, selection, or approval. */
  revision: number;
  bill: CaseSlot;
  candidates: CaseReceiptCandidate[];
  activeCandidateId: string | null;
  /** True when the user explicitly selected the active candidate. */
  manualSelection: boolean;
  /** True when 2+ candidates independently evaluate to `match_ready`; never combined. */
  hasMultipleMatches: boolean;
  batchTelemetry: CaseTriageBatchTelemetry | null;
  /**
   * Standard single-pair `CaseState` kept in sync with `(bill, activeCandidate)`
   * so `buildCaseDraft`, `isApprovalValidForCase`, and `verifyExportPermission`
   * work unchanged.
   */
  activeCase: CaseState;
  lastError: CaseTriageError | null;
  lastInvalidation: CaseInvalidationEvent | null;
}

export interface CaseTriageCandidateInput {
  candidateId: string;
  label: string;
  intake: CaseReadOrigin['intake'];
  startedAt: string;
  /** Optional already-read document (e.g. offline fixtures or pre-read candidate). */
  document?: CaseDocument | null;
}

export type CaseTriageAction =
  | {
      type: 'ADD_CANDIDATES';
      candidates: readonly CaseTriageCandidateInput[];
    }
  | {
      type: 'SELECT_CANDIDATE';
      candidateId: string | null;
    }
  | {
      type: 'REMOVE_CANDIDATE';
      candidateId: string;
    }
  | {
      type: 'REPLACE_CANDIDATE';
      candidateId: string;
      label: string;
      intake: CaseReadOrigin['intake'];
      startedAt: string;
      document?: CaseDocument | null;
    }
  | {
      type: 'RESOLVE_CANDIDATE_READ';
      candidateId: string;
      generation: number;
      document: CaseDocument;
    }
  | {
      type: 'FAIL_CANDIDATE_READ';
      candidateId: string;
      generation: number;
      error: CaseReadError;
      document?: CaseDocument | null;
    }
  | {
      type: 'SET_BILL_FROM_VETTED';
      sourceLabel: string;
      intake: CaseReadOrigin['intake'];
      startedAt: string;
      /** Provide a pre-read CaseDocument to set the bill ready immediately, or omit to start reading. */
      document?: CaseDocument | null;
    }
  | {
      type: 'START_BILL_READ';
      sourceLabel: string;
      intake: CaseReadOrigin['intake'];
      startedAt: string;
    }
  | {
      type: 'RESOLVE_BILL_READ';
      generation: number;
      document: CaseDocument;
    }
  | {
      type: 'FAIL_BILL_READ';
      generation: number;
      error: CaseReadError;
      document?: CaseDocument | null;
    }
  | {
      type: 'REMOVE_BILL';
    }
  | {
      type: 'SET_OPTIONAL_CLAUSES';
      selectedOptionalClauseIds: CaseClauseId[];
    }
  | {
      type: 'APPROVE_DRAFT';
      approvedAt: string;
    }
  | {
      type: 'REVOKE_APPROVAL';
    }
  | {
      type: 'RECORD_BATCH_TELEMETRY';
      telemetry: CaseTriageBatchTelemetry | null;
    }
  | {
      type: 'CLEAR_TRIAGE';
      newCaseId?: string;
    };

export type CreateInitialTriageStateFn = (caseId?: string) => CaseTriageState;

export type TransitionTriageStateFn = (
  state: CaseTriageState,
  action: CaseTriageAction,
  options?: CaseTransitionOptions,
) => CaseTriageState;

export type RankReceiptCandidatesFn = (
  candidates: readonly CaseReceiptCandidate[],
) => CaseReceiptCandidate[];

/* Parallel batch fan-out & V2 -> V3 notice handoff (M17-2) */

export interface CaseBatchReadItem {
  candidateId: string;
  generation: number;
  file: Blob | File;
  intake?: CaseLiveIntake;
  /** Optional per-candidate abort signal so replacing/removing one receipt cancels only it. */
  signal?: AbortSignal;
}

export interface CaseBatchCandidateOutcome {
  candidateId: string;
  generation: number;
  result: CaseReadClientResult;
  elapsedMs: number;
}

export interface CaseBatchReadOptions {
  /** Bounded concurrency (default 3, clamped to [1, 4]). */
  concurrency?: number;
  /** Batch-wide abort signal (cancels all queued and in-flight reads). */
  signal?: AbortSignal;
  /** Fired progressively as each candidate finishes. */
  onCandidateResult?: (
    candidateId: string,
    generation: number,
    result: CaseReadClientResult,
  ) => void;
  /** Optional override for `readCaseDocument` (primarily for deterministic tests). */
  readDocument?: ReadCaseDocumentFn;
  fetchImpl?: typeof fetch;
  createObjectURL?: (blob: Blob) => string;
  /** Monotonic clock for deterministic timing in tests; defaults to performance.now / Date.now. */
  now?: () => number;
}

export interface CaseBatchReadResult {
  outcomes: CaseBatchCandidateOutcome[];
  telemetry: CaseTriageBatchTelemetry;
}

export type ReadReceiptsInParallelFn = (
  items: readonly CaseBatchReadItem[],
  options?: CaseBatchReadOptions,
) => Promise<CaseBatchReadResult>;

export const CASE_NOTICE_HANDOFF_BLOCK_REASONS = [
  'hostile_document',
  'unreadable_or_cropped',
  'v2_failure',
  'missing_file',
] as const;
export type CaseNoticeHandoffBlockReason = (typeof CASE_NOTICE_HANDOFF_BLOCK_REASONS)[number];

export interface CaseNoticeHandoffPayload {
  file: Blob | File;
  sourceLabel: string;
  intake: CaseLiveIntake;
  vettedAt: string;
  v2TrapsCount: number;
}

export type CaseNoticeHandoffResult =
  | { ok: true; payload: CaseNoticeHandoffPayload }
  | { ok: false; reason: CaseNoticeHandoffBlockReason; message: string };

/* Deterministic EN / ES / EL comparison copy (M17-3) */

export type CaseCandidateStatusKey =
  | 'match_ready'
  | 'conflict'
  | 'insufficient'
  | 'chronology_blocked'
  | 'blocked'
  | 'reading'
  | 'failed'
  | 'needs_documents';

export interface CaseLocalizedFindingCopy {
  ruleId: CaseFindingRuleId;
  outcome: CaseFindingOutcome;
  field: CaseComparisonField;
  headline: string;
  explanation: string;
  /** True when bill reference digits appeared in receipt's bank transaction ID instead of payment reference. */
  isWrongFieldCollision: boolean;
}

export interface CaseLocalizedChecklistItem {
  id: string;
  label: string;
  note: string;
}

export interface CaseLocalizedVerdictCopy {
  language: CaseCopyLanguage;
  locale: string;
  verdict: CaseVerdict;
  statusPill: string;
  headline: string;
  nextAction: string;
  findings: CaseLocalizedFindingCopy[];
  checklistTitle: string;
  checklist: CaseLocalizedChecklistItem[];
  revocationAnnouncement: string;
  bottomLine: string;
  /** Explicit reminder that the drafted reply for the issuer stays in English. */
  draftLanguageNote: string;
}

export type FormatCaseVerdictCopyFn = (
  comparison: CaseComparisonResult,
  language: CaseCopyLanguage,
) => CaseLocalizedVerdictCopy;
