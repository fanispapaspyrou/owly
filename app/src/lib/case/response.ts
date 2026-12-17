/**
 * Owly V3 — Allowlisted Response Drafting & Export Gate (M3).
 *
 * Browser-safe pure TypeScript (zero Node built-ins) so Vite bundles cleanly
 * and Node tests execute the exact same verification logic.
 *
 * Core safety guarantees:
 * - Only typed, allowlisted sentence templates are ever rendered — never freeform model prose.
 * - Every factual clause traces to uniquely anchored facts on the current active bill and receipt.
 * - Neutral questions carry no citations and never assert payment settlement.
 * - Due dates and unverified contact channels never enter the draft or print sheet.
 * - Export permission re-derives the canonical draft from current evidence and rejects any
 *   stale revision, document swap, clause mismatch, unsupported factual claim, or text tampering.
 */
import {
  CASE_BOTTOM_LINE,
  CASE_CLAUSE_IDS,
  CASE_CONTRACT_VERSION,
} from './types.ts';
import type {
  BuildCaseDraftFn,
  CaseApprovalBinding,
  CaseAttachmentChecklistItem,
  CaseClause,
  CaseClauseId,
  CaseDocument,
  CaseDocumentIssueCode,
  CaseDraft,
  CaseExportCheck,
  CaseFact,
  CaseFactField,
  CaseFactTypedValue,
  CasePrintModel,
  CaseSourceIndexEntry,
  CaseState,
  RenderCaseDraftTextFn,
  RenderCasePrintDocumentFn,
  VerifyExportPermissionFn,
} from './types.ts';

const REQUIRED_CLAUSE_IDS: readonly CaseClauseId[] = [
  'bill_request',
  'receipt_details',
  'confirm_crediting',
] as const;

const OPTIONAL_CLAUSE_IDS: readonly CaseClauseId[] = [
  'request_updated_statement',
] as const;

const BLOCKING_ISSUE_CODES: ReadonlySet<CaseDocumentIssueCode> = new Set([
  'hostile_instruction',
  'wrong_role',
  'contradictory_within_page',
  'skeptic_failed',
  'low_ocr_confidence',
]);

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

/* ------------------------------------------------------------------------- */
/* Pure-TS deterministic SHA-256 (FIPS 180-4, zero Node imports)             */
/* ------------------------------------------------------------------------- */

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(value: number, bits: number): number {
  return ((value >>> bits) | (value << (32 - bits))) >>> 0;
}

function encodeUtf8(input: string): Uint8Array {
  return new TextEncoder().encode(input);
}

/** Deterministic pure-TS SHA-256 returning a 64-character lowercase hex digest. */
export function sha256Hex(input: string): string {
  const bytes = encodeUtf8(input);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;

  const view = new DataView(padded.buffer);
  const highBits = Math.floor(bitLen / 0x100000000);
  const lowBits = bitLen >>> 0;
  view.setUint32(paddedLen - 8, highBits, false);
  view.setUint32(paddedLen - 4, lowBits, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = (rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3)) >>> 0;
      const s1 = (rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10)) >>> 0;
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) >>> 0;
      const ch = ((e & f) ^ (~e & g)) >>> 0;
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) >>> 0;
      const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((word) => word.toString(16).padStart(8, '0'))
    .join('');
}

/* ------------------------------------------------------------------------- */
/* Escaping, formatting, and fact validation helpers                         */
/* ------------------------------------------------------------------------- */

/**
 * Sanitize any string interpolated into prose, source labels, or excerpts.
 * Strips control characters, line breaks, bidi/zero-width spoofing marks,
 * and raw angle brackets so printed content cannot smuggle markup or lines.
 */
export function sanitizeInlineText(raw: string): string {
  return raw
    .replace(/[\r\n\t\u2028\u2029]+/g, ' ')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001F\u007F-\u009F]/g, '')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, '')
    .replace(/[<>]/g, '')
    .replace(/ {2,}/g, ' ')
    .trim();
}

interface ParsedIsoDate {
  iso: string;
  year: number;
  month: number;
  day: number;
}

function parseIsoDate(iso: string): ParsedIsoDate | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1900 || year > 9999 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return null;
  }
  return { iso, year, month, day };
}

function formatReplyDate(date: ParsedIsoDate, includeYear: boolean): string {
  const monthName = MONTH_NAMES[date.month - 1];
  return includeYear ? `${date.day} ${monthName} ${date.year}` : `${date.day} ${monthName}`;
}

function formatReplyAmount(minorUnits: number, currency: string): string | null {
  if (!Number.isSafeInteger(minorUnits) || minorUnits <= 0) return null;
  if (!/^[A-Z]{3}$/.test(currency)) return null;

  const whole = Math.floor(minorUnits / 100);
  const cents = minorUnits % 100;
  const wholeFormatted = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

  if (currency === 'EUR') {
    return cents === 0
      ? `€${wholeFormatted}`
      : `€${wholeFormatted}.${String(cents).padStart(2, '0')}`;
  }
  return `${currency} ${wholeFormatted}.${String(cents).padStart(2, '0')}`;
}

function normalizeParty(raw: string): string {
  return sanitizeInlineText(raw).toLowerCase();
}

function isAnchorConsistent(doc: CaseDocument, fact: CaseFact): boolean {
  if (!fact.anchor) return false;
  const { valueSpan, contextSpan } = fact.anchor;
  const text = doc.ocr.text;
  if (
    valueSpan.start < 0 ||
    valueSpan.end <= valueSpan.start ||
    valueSpan.end > text.length ||
    contextSpan.start < 0 ||
    contextSpan.end <= contextSpan.start ||
    contextSpan.end > text.length
  ) {
    return false;
  }
  if (valueSpan.start < contextSpan.start || valueSpan.end > contextSpan.end) {
    return false;
  }
  if (text.slice(valueSpan.start, valueSpan.end) !== valueSpan.excerpt) {
    return false;
  }
  if (text.slice(contextSpan.start, contextSpan.end) !== contextSpan.excerpt) {
    return false;
  }
  return true;
}

type FactWithKind<K extends CaseFactTypedValue['kind']> = CaseFact & {
  typedValue: Extract<CaseFactTypedValue, { kind: K }>;
  anchor: NonNullable<CaseFact['anchor']>;
};

function getUniqueAnchoredFact<K extends CaseFactTypedValue['kind']>(
  doc: CaseDocument,
  field: CaseFactField,
  expectedKind: K,
): FactWithKind<K> | null {
  const candidates = doc.facts.filter((f) => f.field === field);
  if (candidates.length !== 1) return null;
  const fact = candidates[0];
  if (fact.documentId !== doc.id) return null;
  if (fact.status !== 'anchored') return null;
  if (!fact.typedValue || fact.typedValue.kind !== expectedKind) return null;
  if (!isAnchorConsistent(doc, fact)) return null;
  return fact as FactWithKind<K>;
}

function isDocumentEligible(doc: CaseDocument, expectedRole: 'bill' | 'receipt'): boolean {
  if (doc.role !== expectedRole || doc.detectedRole !== expectedRole) return false;
  if (doc.readStatus !== 'ready') return false;
  if (!doc.id || !doc.contentDigest) return false;
  if (doc.injectionSpans.length > 0) return false;
  for (const issue of doc.issues) {
    if (issue.severity === 'error' || BLOCKING_ISSUE_CODES.has(issue.code)) {
      return false;
    }
  }
  return true;
}

function normalizeOptionalSelection(selectedOptionalClauseIds?: readonly CaseClauseId[]): CaseClauseId[] {
  if (!selectedOptionalClauseIds || selectedOptionalClauseIds.length === 0) return [];
  const selected = new Set(selectedOptionalClauseIds);
  return OPTIONAL_CLAUSE_IDS.filter((id) => selected.has(id));
}

function computeDraftDigest(payload: {
  contractVersion: typeof CASE_CONTRACT_VERSION;
  caseId: string;
  revision: number;
  documentIds: { bill: string; receipt: string };
  documentDigests: { bill: string; receipt: string };
  clauses: CaseClause[];
  renderedText: string;
  sourceIndex: CaseSourceIndexEntry[];
  attachmentChecklist: CaseAttachmentChecklistItem[];
  footerNotice: typeof CASE_BOTTOM_LINE;
}): string {
  return sha256Hex(JSON.stringify(payload));
}

function arraysEqual<T>(a: readonly T[], b: readonly T[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function clausesMatchCanonical(candidate: readonly CaseClause[], canonical: readonly CaseClause[]): boolean {
  if (candidate.length !== canonical.length) return false;
  for (let i = 0; i < canonical.length; i++) {
    const a = candidate[i];
    const b = canonical[i];
    if (
      a.id !== b.id ||
      a.kind !== b.kind ||
      a.required !== b.required ||
      a.selected !== b.selected ||
      a.text !== b.text ||
      !arraysEqual(a.citationNumbers, b.citationNumbers) ||
      !arraysEqual(a.supportingFactIds, b.supportingFactIds) ||
      !arraysEqual(a.findingRuleIds, b.findingRuleIds)
    ) {
      return false;
    }
  }
  return true;
}

/* ------------------------------------------------------------------------- */
/* Public M3 exports                                                         */
/* ------------------------------------------------------------------------- */

/**
 * Build an allowlisted, citation-bound reply draft from current verified case evidence.
 * Returns `null` if any eligibility, integrity, anchor, or cross-document check fails.
 */
export const buildCaseDraft: BuildCaseDraftFn = (
  state: CaseState,
  selectedOptionalClauseIds?: CaseClauseId[],
): CaseDraft | null => {
  if (state.verdict !== 'match_ready') return null;

  const billSlot = state.slots.bill;
  const receiptSlot = state.slots.receipt;
  if (
    billSlot.status !== 'ready' ||
    receiptSlot.status !== 'ready' ||
    billSlot.pending !== null ||
    receiptSlot.pending !== null ||
    billSlot.error !== null ||
    receiptSlot.error !== null ||
    !billSlot.document ||
    !receiptSlot.document
  ) {
    return null;
  }

  const billDoc = billSlot.document;
  const receiptDoc = receiptSlot.document;
  if (!isDocumentEligible(billDoc, 'bill') || !isDocumentEligible(receiptDoc, 'receipt')) {
    return null;
  }
  if (billDoc.id === receiptDoc.id || billDoc.contentDigest === receiptDoc.contentDigest) {
    return null;
  }

  for (const finding of state.findings) {
    if (
      finding.outcome === 'blocked' ||
      finding.outcome === 'conflict' ||
      finding.outcome === 'insufficient' ||
      finding.outcome === 'chronology_blocked'
    ) {
      return null;
    }
  }

  // Extract uniquely anchored required facts (never due_date or unverified contact channels).
  const billIssuer = getUniqueAnchoredFact(billDoc, 'issuer', 'party');
  const billIssueDate = getUniqueAnchoredFact(billDoc, 'issue_date', 'date');
  const billAmount = getUniqueAnchoredFact(billDoc, 'amount', 'money');
  const billRef = getUniqueAnchoredFact(billDoc, 'payment_reference', 'reference');

  const receiptRecipient = getUniqueAnchoredFact(receiptDoc, 'recipient', 'party');
  const receiptCompletedDate = getUniqueAnchoredFact(receiptDoc, 'completed_date', 'date');
  const receiptAmount = getUniqueAnchoredFact(receiptDoc, 'amount', 'money');
  const receiptRef = getUniqueAnchoredFact(receiptDoc, 'payment_reference', 'reference');
  const receiptStatus = getUniqueAnchoredFact(receiptDoc, 'payment_status', 'payment_status');

  if (
    !billIssuer ||
    !billIssueDate ||
    !billAmount ||
    !billRef ||
    !receiptRecipient ||
    !receiptCompletedDate ||
    !receiptAmount ||
    !receiptRef ||
    !receiptStatus
  ) {
    return null;
  }

  // Re-verify all match invariants directly from active typed values.
  if (receiptStatus.typedValue.state !== 'completed') return null;

  // Verbatim payment reference comparison (leading zeros preserved, no fuzzy substitution).
  if (billRef.typedValue.verbatim.length === 0 || billRef.typedValue.verbatim !== receiptRef.typedValue.verbatim) {
    return null;
  }
  const safeReference = sanitizeInlineText(billRef.typedValue.verbatim);
  if (safeReference.length === 0) return null;

  // Exact integer minor units & explicit currency match.
  if (
    billAmount.typedValue.currency !== receiptAmount.typedValue.currency ||
    billAmount.typedValue.minorUnits !== receiptAmount.typedValue.minorUnits
  ) {
    return null;
  }
  const formattedAmount = formatReplyAmount(
    billAmount.typedValue.minorUnits,
    billAmount.typedValue.currency,
  );
  if (!formattedAmount) return null;

  // Conservative whitespace/case party normalization match.
  const normIssuer = normalizeParty(billIssuer.typedValue.normalized);
  const normRecipient = normalizeParty(receiptRecipient.typedValue.normalized);
  if (!normIssuer || normIssuer !== normRecipient) return null;

  // Unambiguous calendar dates and strict pre-notice chronology (completed_date < issue_date).
  const parsedBillDate = parseIsoDate(billIssueDate.typedValue.iso);
  const parsedReceiptDate = parseIsoDate(receiptCompletedDate.typedValue.iso);
  if (!parsedBillDate || !parsedReceiptDate) return null;
  if (!(parsedReceiptDate.iso < parsedBillDate.iso)) return null;

  const includeYear = parsedBillDate.year !== parsedReceiptDate.year;
  const formattedBillDate = formatReplyDate(parsedBillDate, includeYear);
  const formattedReceiptDate = formatReplyDate(parsedReceiptDate, includeYear);

  const effectiveOptional = normalizeOptionalSelection(
    selectedOptionalClauseIds !== undefined
      ? selectedOptionalClauseIds
      : state.selectedOptionalClauseIds,
  );
  const includeUpdatedStatement = effectiveOptional.includes('request_updated_statement');

  const billSupportingIds = [billIssueDate.id, billAmount.id, billRef.id];
  const receiptSupportingIds = [
    receiptCompletedDate.id,
    receiptAmount.id,
    receiptRef.id,
    receiptStatus.id,
  ];

  const clauses: CaseClause[] = [
    {
      id: 'bill_request',
      kind: 'factual',
      required: true,
      selected: true,
      text: `Your notice dated ${formattedBillDate} requests ${formattedAmount} under reference ${safeReference}. [1]`,
      citationNumbers: [1],
      supportingFactIds: billSupportingIds,
      findingRuleIds: [
        'field.reference_match',
        'field.amount_match',
        'field.party_match',
        'field.chronology_ok',
      ],
    },
    {
      id: 'receipt_details',
      kind: 'factual',
      required: true,
      selected: true,
      text: `My receipt dated ${formattedReceiptDate} shows the same amount and payment reference. [2]`,
      citationNumbers: [2],
      supportingFactIds: receiptSupportingIds,
      findingRuleIds: [
        'field.reference_match',
        'field.amount_match',
        'field.party_match',
        'field.status_completed',
        'field.chronology_ok',
      ],
    },
    {
      id: 'confirm_crediting',
      kind: 'question',
      required: true,
      selected: true,
      text: 'Could you confirm whether the payment was credited and what balance, if any, remains?',
      citationNumbers: [],
      supportingFactIds: [],
      findingRuleIds: [],
    },
    {
      id: 'request_updated_statement',
      kind: 'question',
      required: false,
      selected: includeUpdatedStatement,
      text: 'Could you also send an updated statement confirming the current account balance?',
      citationNumbers: [],
      supportingFactIds: [],
      findingRuleIds: [],
    },
  ];

  const renderedText = clauses
    .filter((clause) => clause.selected)
    .map((clause) => clause.text)
    .join(' ');

  const safeBillLabel = sanitizeInlineText(billDoc.sourceLabel) || 'Bill notice';
  const safeReceiptLabel = sanitizeInlineText(receiptDoc.sourceLabel) || 'Payment receipt';
  const safeIssuerDisplay = sanitizeInlineText(billIssuer.typedValue.display);
  const safeRecipientDisplay = sanitizeInlineText(receiptRecipient.typedValue.display);

  const billExcerptParts = [billIssuer, billIssueDate, billAmount, billRef]
    .map((fact) => sanitizeInlineText(fact.anchor.contextSpan.excerpt))
    .filter((part) => part.length > 0);
  const receiptExcerptParts = [
    receiptStatus,
    receiptCompletedDate,
    receiptRecipient,
    receiptAmount,
    receiptRef,
  ]
    .map((fact) => sanitizeInlineText(fact.anchor.contextSpan.excerpt))
    .filter((part) => part.length > 0);

  const sourceIndex: CaseSourceIndexEntry[] = [
    {
      index: 1,
      documentId: billDoc.id,
      role: 'bill',
      label: safeIssuerDisplay ? `Bill — ${safeIssuerDisplay} (${safeBillLabel})` : `Bill — ${safeBillLabel}`,
      factIds: [...billSupportingIds, billIssuer.id],
      excerpt: billExcerptParts.join(' · '),
    },
    {
      index: 2,
      documentId: receiptDoc.id,
      role: 'receipt',
      label: safeRecipientDisplay
        ? `Receipt — ${safeRecipientDisplay} (${safeReceiptLabel})`
        : `Receipt — ${safeReceiptLabel}`,
      factIds: [...receiptSupportingIds, receiptRecipient.id],
      excerpt: receiptExcerptParts.join(' · '),
    },
  ];

  const attachmentChecklist: CaseAttachmentChecklistItem[] = [
    {
      id: 'attach_bill_notice',
      label: 'Copy of the bill or final notice',
      documentId: billDoc.id,
      note: `Attach separately if helpful (showing notice date ${formattedBillDate}, ${formattedAmount}, and reference ${safeReference}). Owly never attaches or sends files automatically.`,
    },
    {
      id: 'attach_payment_receipt',
      label: 'Copy of the payment receipt',
      documentId: receiptDoc.id,
      note: `Attach separately showing completed date ${formattedReceiptDate}, ${formattedAmount}, and payment reference ${safeReference}. Hide or omit bank account and card numbers you do not need to share.`,
    },
  ];

  const documentIds = { bill: billDoc.id, receipt: receiptDoc.id };
  const draftDigest = computeDraftDigest({
    contractVersion: CASE_CONTRACT_VERSION,
    caseId: state.caseId,
    revision: state.revision,
    documentIds,
    documentDigests: { bill: billDoc.contentDigest, receipt: receiptDoc.contentDigest },
    clauses,
    renderedText,
    sourceIndex,
    attachmentChecklist,
    footerNotice: CASE_BOTTOM_LINE,
  });

  return {
    contractVersion: CASE_CONTRACT_VERSION,
    caseId: state.caseId,
    revision: state.revision,
    draftDigest,
    documentIds,
    clauses,
    renderedText,
    sourceIndex,
    attachmentChecklist,
    footerNotice: CASE_BOTTOM_LINE,
  };
};

/**
 * Re-verify export permission against active evidence, revision, clause selection,
 * anchored factual support, and recomputed canonical digest.
 */
export const verifyExportPermission: VerifyExportPermissionFn = (
  state: CaseState,
  draftOverride?: CaseDraft | null,
  approvalOverride?: CaseApprovalBinding | null,
): CaseExportCheck => {
  // 1. Verdict must be match_ready.
  if (state.verdict !== 'match_ready') {
    return {
      allowed: false,
      reason: 'verdict_not_ready',
      message: 'Export is blocked because the current documents do not establish a verified match.',
    };
  }

  // 2. Candidate draft must exist.
  const draft = draftOverride !== undefined ? draftOverride : state.draft;
  if (!draft) {
    return {
      allowed: false,
      reason: 'draft_missing',
      message: 'Export is blocked because no active reply draft is available.',
    };
  }

  // 3. Candidate approval must exist.
  const approval = approvalOverride !== undefined ? approvalOverride : state.approval;
  if (!approval || !approval.approvedAt || approval.approvedAt.trim().length === 0) {
    return {
      allowed: false,
      reason: 'approval_missing',
      message: 'Review and approve the current draft before copying or printing.',
    };
  }

  // 4. Case ID must match.
  if (draft.caseId !== state.caseId || approval.caseId !== state.caseId) {
    return {
      allowed: false,
      reason: 'case_id_mismatch',
      message: 'Export is blocked because the draft or approval belongs to a different case.',
    };
  }

  // 5. Revision must match.
  if (draft.revision !== state.revision || approval.revision !== state.revision) {
    return {
      allowed: false,
      reason: 'revision_stale',
      message: 'Export is blocked because the case changed after this draft was reviewed. Review the current version again.',
    };
  }

  // 6. Active bill & receipt documents must exist and match draft & approval document IDs.
  const billDoc = state.slots.bill.status === 'ready' ? state.slots.bill.document : null;
  const receiptDoc = state.slots.receipt.status === 'ready' ? state.slots.receipt.document : null;
  if (
    !billDoc ||
    !receiptDoc ||
    draft.documentIds.bill !== billDoc.id ||
    draft.documentIds.receipt !== receiptDoc.id ||
    approval.documentIds.bill !== billDoc.id ||
    approval.documentIds.receipt !== receiptDoc.id
  ) {
    return {
      allowed: false,
      reason: 'documents_changed',
      message: 'Export is blocked because the active bill or receipt changed.',
    };
  }

  // 7. Selected clause IDs must be allowlisted and match across state, draft, and approval.
  const optionalAllowlist = new Set<CaseClauseId>(OPTIONAL_CLAUSE_IDS);
  for (const id of state.selectedOptionalClauseIds) {
    if (!optionalAllowlist.has(id)) {
      return {
        allowed: false,
        reason: 'clauses_changed',
        message: 'Export is blocked because an unsupported optional clause was selected.',
      };
    }
  }
  const allAllowlisted = new Set<CaseClauseId>(CASE_CLAUSE_IDS);
  for (const clause of draft.clauses) {
    if (!allAllowlisted.has(clause.id)) {
      return {
        allowed: false,
        reason: 'clauses_changed',
        message: 'Export is blocked because the draft contains an unallowlisted clause.',
      };
    }
  }
  const expectedSelectedClauseIds: CaseClauseId[] = [
    ...REQUIRED_CLAUSE_IDS,
    ...normalizeOptionalSelection(state.selectedOptionalClauseIds),
  ];
  const draftSelectedClauseIds = draft.clauses.filter((c) => c.selected).map((c) => c.id);
  if (
    !arraysEqual(draftSelectedClauseIds, expectedSelectedClauseIds) ||
    !arraysEqual(approval.selectedClauseIds, expectedSelectedClauseIds)
  ) {
    return {
      allowed: false,
      reason: 'clauses_changed',
      message: 'Export is blocked because clause selection changed after review approval.',
    };
  }

  // 8. Every selected factual clause must trace to currently anchored facts on active documents.
  const anchoredFactIds = new Set<string>();
  for (const doc of [billDoc, receiptDoc]) {
    for (const fact of doc.facts) {
      if (fact.status === 'anchored' && fact.documentId === doc.id && isAnchorConsistent(doc, fact)) {
        anchoredFactIds.add(fact.id);
      }
    }
  }
  for (const clause of draft.clauses) {
    if (clause.selected && clause.kind === 'factual') {
      if (clause.supportingFactIds.length === 0) {
        return {
          allowed: false,
          reason: 'unsupported_factual_clause',
          message: 'Export is blocked because a factual sentence has no supporting evidence.',
        };
      }
      for (const factId of clause.supportingFactIds) {
        if (!anchoredFactIds.has(factId)) {
          return {
            allowed: false,
            reason: 'unsupported_factual_clause',
            message: 'Export is blocked because a cited fact is no longer anchored on the active documents.',
          };
        }
      }
    }
  }

  // 9. Recompute canonical draft from active evidence and verify exact text, clauses, and digest.
  const canonical = buildCaseDraft(state, state.selectedOptionalClauseIds);
  if (!canonical) {
    return {
      allowed: false,
      reason: 'verdict_not_ready',
      message: 'Export is blocked because active evidence no longer supports a verified draft.',
    };
  }

  if (
    draft.contractVersion !== CASE_CONTRACT_VERSION ||
    draft.footerNotice !== CASE_BOTTOM_LINE ||
    draft.renderedText !== canonical.renderedText ||
    draft.draftDigest !== canonical.draftDigest ||
    approval.draftDigest !== canonical.draftDigest ||
    !clausesMatchCanonical(draft.clauses, canonical.clauses) ||
    JSON.stringify(draft.sourceIndex) !== JSON.stringify(canonical.sourceIndex) ||
    JSON.stringify(draft.attachmentChecklist) !== JSON.stringify(canonical.attachmentChecklist)
  ) {
    return {
      allowed: false,
      reason: 'draft_digest_mismatch',
      message: 'Export is blocked because the draft text or approval does not match the verified evidence.',
    };
  }

  return {
    allowed: true,
    draft: canonical,
    approval,
  };
};

/**
 * Render a standalone plain-text copy readable without UI chrome.
 * Includes reply text, numbered source index, attachment checklist, and bottom line.
 * Never addresses the message using an unverified contact channel or includes due dates.
 */
export const renderCaseDraftText: RenderCaseDraftTextFn = (draft: CaseDraft): string => {
  const safeBody = sanitizeInlineText(draft.renderedText);
  const lines: string[] = [
    'Owly — Payment crediting inquiry (review copy)',
    '',
    safeBody,
    '',
    'Sources cited:',
    ...draft.sourceIndex.map(
      (entry) =>
        `[${entry.index}] ${sanitizeInlineText(entry.label)} — ${sanitizeInlineText(entry.excerpt)}`,
    ),
    '',
    'Optional attachments to include yourself (never attached automatically):',
    ...draft.attachmentChecklist.map(
      (item) => `- ${sanitizeInlineText(item.label)}: ${sanitizeInlineText(item.note)}`,
    ),
    '',
    CASE_BOTTOM_LINE,
    'Owly does not send messages, attach files, or verify contact details. Send this only through a contact channel you have verified yourself.',
  ];
  return lines.join('\n');
};

/**
 * Build a clean, UI-independent print model for browser print / Save PDF.
 */
export const renderCasePrintDocument: RenderCasePrintDocumentFn = (
  draft: CaseDraft,
): CasePrintModel => ({
  title: 'Payment crediting inquiry (review copy)',
  bodyText: sanitizeInlineText(draft.renderedText),
  sourceIndex: draft.sourceIndex.map((entry) => ({
    index: entry.index,
    documentId: entry.documentId,
    role: entry.role,
    label: sanitizeInlineText(entry.label),
    factIds: [...entry.factIds],
    excerpt: sanitizeInlineText(entry.excerpt),
  })),
  attachmentChecklist: draft.attachmentChecklist.map((item) => ({
    id: item.id,
    label: sanitizeInlineText(item.label),
    documentId: item.documentId,
    note: sanitizeInlineText(item.note),
  })),
  footerNotice: CASE_BOTTOM_LINE,
  revision: draft.revision,
  draftDigest: draft.draftDigest,
});
