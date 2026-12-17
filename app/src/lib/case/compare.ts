/**
 * Owly V3 pure comparison engine (`plainpaper.case/v1`).
 *
 * Strictly pure TypeScript:
 * - Zero network calls, zero model confidence thresholds, zero filename checks,
 *   and zero demo-specific or fixture-specific values.
 * - Recomputes every finding fresh from active `CaseState['slots']`.
 * - Enforces Decision Table priority order:
 *   1. Blocked (pending, failed, hostile, wrong_role, duplicate_bytes, internal_contradiction)
 *   2. Missing documents (needs_documents when no Priority 1 blocker is active)
 *   3. Conflict (two clear anchored values disagree on reference, currency, amount, or party)
 *   4. Insufficient (missing, ambiguous, unresolved, competing, invalid format, or non-completed transfer)
 *   5. Chronology blocked (receipt dated on the same day or after the bill issue date)
 *   6. Match ready (all 5 required field checks pass)
 */
import type {
  CaseComparisonResult,
  CaseDocument,
  CaseDocumentRole,
  CaseFact,
  CaseFactField,
  CaseFactTypedValue,
  CaseFinding,
  CaseFindingRuleId,
  CaseReceiptCandidate,
  CaseSlot,
  CaseState,
  CaseValueDiff,
  CompareCaseFn,
  RankReceiptCandidatesFn,
} from './types.ts';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_CURRENCY_RE = /^[A-Z]{3}$/;

const REQUIRED_MATCH_RULES: readonly CaseFindingRuleId[] = [
  'field.reference_match',
  'field.amount_match',
  'field.party_match',
  'field.status_completed',
  'field.chronology_ok',
];

/**
 * Compute character-level differences between two printed values.
 * Uses Unicode code points so surrogate pairs are never split, while BMP strings
 * (digits, Latin characters, symbols) match UTF-16 indices 1:1.
 */
export function computeValueDiff(billValue: string, receiptValue: string): CaseValueDiff {
  const billChars = Array.from(billValue);
  const receiptChars = Array.from(receiptValue);
  const maxLen = Math.max(billChars.length, receiptChars.length);
  const diffIndices: number[] = [];

  for (let i = 0; i < maxLen; i++) {
    if (billChars[i] !== receiptChars[i]) {
      diffIndices.push(i);
    }
  }

  return {
    billValue,
    receiptValue,
    diffIndices,
    firstDiffIndex: diffIndices.length > 0 ? diffIndices[0] : null,
  };
}

/** Conservative whitespace and case normalization only (never fuzzy or alias-based). */
function normalizePartyName(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').toLowerCase();
}

/** Validate an unambiguous YYYY-MM-DD ISO calendar date (rejects e.g. 2026-02-30). */
function isValidIsoCalendarDate(iso: string): boolean {
  if (!ISO_DATE_RE.test(iso)) {
    return false;
  }
  const year = Number(iso.slice(0, 4));
  const month = Number(iso.slice(5, 7));
  const day = Number(iso.slice(8, 10));
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const check = new Date(Date.UTC(year, month - 1, day));
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day
  );
}

function roleLabel(role: CaseDocumentRole): string {
  return role === 'bill' ? 'bill' : 'receipt';
}

function formatRoleList(roles: readonly CaseDocumentRole[]): string {
  if (roles.length === 2) {
    return 'both the bill and the receipt';
  }
  return roles[0] === 'bill' ? 'the bill' : 'the receipt';
}

function isHostileSlot(slot: CaseSlot): boolean {
  if (slot.error?.code === 'hostile_document') {
    return true;
  }
  const doc = slot.document;
  if (!doc) {
    return false;
  }
  return (
    doc.injectionSpans.length > 0 ||
    doc.issues.some((issue) => issue.code === 'hostile_instruction')
  );
}

function isWrongRoleSlot(slot: CaseSlot): boolean {
  if (slot.error?.code === 'wrong_role') {
    return true;
  }
  const doc = slot.document;
  if (!doc) {
    return false;
  }
  if (doc.issues.some((issue) => issue.code === 'wrong_role')) {
    return true;
  }
  // When a read was blocked pre-extraction (hostile) or failed closed on skeptic,
  // `detectedRole: 'unknown'` means role detection did not complete — not wrong_role.
  if (isHostileSlot(slot) || slot.error?.code === 'skeptic_required_failed') {
    return false;
  }
  return (
    doc.role !== slot.role ||
    doc.detectedRole !== doc.role ||
    doc.detectedRole !== slot.role
  );
}

function hasInternalContradiction(doc: CaseDocument): boolean {
  return (
    doc.issues.some((issue) => issue.code === 'contradictory_within_page') ||
    doc.facts.some((fact) => fact.status === 'conflicting')
  );
}

function isFailedSlotUnexplained(slot: CaseSlot, hostile: boolean, wrongRole: boolean): boolean {
  const doc = slot.document;
  const hasExplicitOtherError =
    slot.error !== null &&
    slot.error.code !== 'hostile_document' &&
    slot.error.code !== 'wrong_role';

  if (hasExplicitOtherError) {
    return true;
  }
  if (slot.status === 'ready' && doc === null) {
    return true;
  }
  if (doc !== null && doc.issues.some(issue =>
    issue.severity === 'error' && ['skeptic_failed', 'skeptic_warning'].includes(issue.code),
  )) {
    return true;
  }
  if (hostile || wrongRole) {
    return false;
  }
  if (slot.status === 'failed') {
    return true;
  }
  if (doc !== null && doc.readStatus !== 'ready') {
    return true;
  }
  return false;
}

type UniqueFactExtraction<T extends CaseFactTypedValue> =
  | {
      ok: true;
      fact: CaseFact;
      value: T;
    }
  | {
      ok: false;
      reason: 'missing' | 'ambiguous' | 'unresolved' | 'conflicting' | 'competing' | 'invalid';
      factIds: string[];
    };

function extractUniqueAnchoredFact<K extends CaseFactTypedValue['kind']>(
  doc: CaseDocument,
  field: CaseFactField,
  expectedKind: K,
  isValidValue: (value: Extract<CaseFactTypedValue, { kind: K }>) => boolean,
): UniqueFactExtraction<Extract<CaseFactTypedValue, { kind: K }>> {
  const matchingFacts = doc.facts.filter((fact) => fact.field === field);
  const allIds = matchingFacts.map((fact) => fact.id);
  if (doc.issues.some(issue => issue.code === 'low_ocr_confidence')) {
    return { ok: false, reason: 'ambiguous', factIds: allIds };
  }

  const hasFieldIssue = (code: 'contradictory_within_page' | 'competing_candidates' | 'ambiguous_anchor') =>
    doc.issues.some((issue) => issue.code === code && issue.field === field);

  if (matchingFacts.some((f) => f.status === 'conflicting') || hasFieldIssue('contradictory_within_page')) {
    return { ok: false, reason: 'conflicting', factIds: allIds };
  }
  if (hasFieldIssue('competing_candidates')) {
    return { ok: false, reason: 'competing', factIds: allIds };
  }
  if (matchingFacts.some((f) => f.status === 'ambiguous') || hasFieldIssue('ambiguous_anchor')) {
    return { ok: false, reason: 'ambiguous', factIds: allIds };
  }
  if (matchingFacts.some((f) => f.status === 'unresolved')) {
    return { ok: false, reason: 'unresolved', factIds: allIds };
  }
  if (matchingFacts.length === 0) {
    return { ok: false, reason: 'missing', factIds: [] };
  }
  if (matchingFacts.length > 1) {
    return { ok: false, reason: 'competing', factIds: allIds };
  }

  const fact = matchingFacts[0];
  if (fact.status !== 'anchored' || fact.anchor === null) {
    return { ok: false, reason: 'unresolved', factIds: [fact.id] };
  }
  if (fact.typedValue === null || fact.typedValue.kind !== expectedKind) {
    return { ok: false, reason: 'invalid', factIds: [fact.id] };
  }

  const typed = fact.typedValue as Extract<CaseFactTypedValue, { kind: K }>;
  if (!isValidValue(typed)) {
    return { ok: false, reason: 'invalid', factIds: [fact.id] };
  }

  return { ok: true, fact, value: typed };
}

function describeFactGap(
  docLabel: string,
  fieldLabel: string,
  reason: 'missing' | 'ambiguous' | 'unresolved' | 'conflicting' | 'competing' | 'invalid',
): string {
  switch (reason) {
    case 'missing':
      return `${docLabel} does not show a readable ${fieldLabel}`;
    case 'ambiguous':
      return `${docLabel} has an unclear ${fieldLabel}`;
    case 'unresolved':
      return `${docLabel} has an unanchored ${fieldLabel}`;
    case 'conflicting':
      return `${docLabel} prints conflicting values for ${fieldLabel}`;
    case 'competing':
      return `${docLabel} shows multiple competing values for ${fieldLabel}`;
    case 'invalid':
      return `${docLabel} has an unrecognized ${fieldLabel} format`;
  }
}

function comparePaymentReference(bill: CaseDocument, receipt: CaseDocument): CaseFinding {
  // Strictly compare `payment_reference` only — NEVER fall back to `transaction_id`.
  const billRef = extractUniqueAnchoredFact(
    bill,
    'payment_reference',
    'reference',
    (v) => v.verbatim.trim().length > 0,
  );
  const receiptRef = extractUniqueAnchoredFact(
    receipt,
    'payment_reference',
    'reference',
    (v) => v.verbatim.trim().length > 0,
  );

  if (!billRef.ok || !receiptRef.ok) {
    const gaps: string[] = [];
    const ids: string[] = [];
    if (billRef.ok) {
      ids.push(billRef.fact.id);
    } else {
      gaps.push(describeFactGap('The bill', 'payment reference', billRef.reason));
      ids.push(...billRef.factIds);
    }
    if (receiptRef.ok) {
      ids.push(receiptRef.fact.id);
    } else {
      gaps.push(describeFactGap('The receipt', 'payment reference', receiptRef.reason));
      ids.push(...receiptRef.factIds);
    }

    return {
      ruleId: 'field.reference_insufficient',
      outcome: 'insufficient',
      priority: 3,
      field: 'payment_reference',
      headline: `Retake ${!billRef.ok && !receiptRef.ok ? 'both photos' : !billRef.ok ? 'the bill' : 'the receipt'} with the reference visible.`,
      reason: `${gaps.join('; ')}. Owly treats an unclear reference as insufficient evidence, not a mismatch.`,
      supportingFactIds: ids,
      conflictingFactIds: [],
      diff: null,
    };
  }

  const billVerbatim = billRef.value.verbatim;
  const receiptVerbatim = receiptRef.value.verbatim;

  if (billVerbatim === receiptVerbatim) {
    return {
      ruleId: 'field.reference_match',
      outcome: 'match',
      priority: 5,
      field: 'payment_reference',
      headline: 'Payment references match.',
      reason: `Both documents print the exact payment reference ${billVerbatim}.`,
      supportingFactIds: [billRef.fact.id, receiptRef.fact.id],
      conflictingFactIds: [],
      diff: null,
    };
  }

  const diff = computeValueDiff(billVerbatim, receiptVerbatim);
  const matchingId = receipt.facts.find(fact =>
    fact.field === 'transaction_id' && fact.status === 'anchored' && fact.anchor &&
    fact.typedValue?.kind === 'reference' && fact.typedValue.verbatim === billVerbatim,
  );
  const explanation = matchingId
    ? ' The matching number on the receipt is a transaction ID, not its payment reference.'
    : '';
  const posText =
    diff.firstDiffIndex !== null
      ? ` They first differ at character ${diff.firstDiffIndex + 1}.`
      : '';

  return {
    ruleId: 'field.reference_mismatch',
    outcome: 'conflict',
    priority: 2,
    field: 'payment_reference',
    headline: 'Different payment reference.',
    reason: `The bill prints payment reference ${billVerbatim}, while the receipt prints ${receiptVerbatim}.${posText}${explanation}`,
    supportingFactIds: matchingId ? [matchingId.id] : [],
    conflictingFactIds: [billRef.fact.id, receiptRef.fact.id],
    diff,
  };
}

function compareAmount(bill: CaseDocument, receipt: CaseDocument): CaseFinding {
  const isValidMoney = (v: Extract<CaseFactTypedValue, { kind: 'money' }>) =>
    Number.isSafeInteger(v.minorUnits) &&
    v.minorUnits > 0 &&
    ISO_CURRENCY_RE.test(v.currency.trim().toUpperCase());

  const billAmt = extractUniqueAnchoredFact(bill, 'amount', 'money', isValidMoney);
  const receiptAmt = extractUniqueAnchoredFact(receipt, 'amount', 'money', isValidMoney);

  if (!billAmt.ok || !receiptAmt.ok) {
    const gaps: string[] = [];
    const ids: string[] = [];
    if (billAmt.ok) {
      ids.push(billAmt.fact.id);
    } else {
      gaps.push(describeFactGap('The bill', 'amount and currency', billAmt.reason));
      ids.push(...billAmt.factIds);
    }
    if (receiptAmt.ok) {
      ids.push(receiptAmt.fact.id);
    } else {
      gaps.push(describeFactGap('The receipt', 'amount and currency', receiptAmt.reason));
      ids.push(...receiptAmt.factIds);
    }

    return {
      ruleId: 'field.amount_insufficient',
      outcome: 'insufficient',
      priority: 3,
      field: 'amount',
      headline: 'Amount or currency is unclear.',
      reason: `${gaps.join('; ')}. Both documents need a clear amount with an explicit currency.`,
      supportingFactIds: ids,
      conflictingFactIds: [],
      diff: null,
    };
  }

  const billCurrency = billAmt.value.currency.trim().toUpperCase();
  const receiptCurrency = receiptAmt.value.currency.trim().toUpperCase();
  const billDisplay = billAmt.value.formatted || billAmt.fact.rawValue;
  const receiptDisplay = receiptAmt.value.formatted || receiptAmt.fact.rawValue;

  if (billCurrency !== receiptCurrency) {
    return {
      ruleId: 'field.currency_mismatch',
      outcome: 'conflict',
      priority: 2,
      field: 'amount',
      headline: 'Different currency.',
      reason: `The bill is in ${billCurrency} (${billDisplay}), while the receipt is in ${receiptCurrency} (${receiptDisplay}).`,
      supportingFactIds: [],
      conflictingFactIds: [billAmt.fact.id, receiptAmt.fact.id],
      diff: computeValueDiff(billDisplay, receiptDisplay),
    };
  }

  if (billAmt.value.minorUnits !== receiptAmt.value.minorUnits) {
    return {
      ruleId: 'field.amount_mismatch',
      outcome: 'conflict',
      priority: 2,
      field: 'amount',
      headline: 'Different amount.',
      reason: `The bill requests ${billDisplay}, while the receipt shows ${receiptDisplay}.`,
      supportingFactIds: [],
      conflictingFactIds: [billAmt.fact.id, receiptAmt.fact.id],
      diff: computeValueDiff(billDisplay, receiptDisplay),
    };
  }

  return {
    ruleId: 'field.amount_match',
    outcome: 'match',
    priority: 5,
    field: 'amount',
    headline: 'Amounts match.',
    reason: `Both documents show ${billDisplay} (${billCurrency}).`,
    supportingFactIds: [billAmt.fact.id, receiptAmt.fact.id],
    conflictingFactIds: [],
    diff: null,
  };
}

function compareParty(bill: CaseDocument, receipt: CaseDocument): CaseFinding {
  const isValidParty = (v: Extract<CaseFactTypedValue, { kind: 'party' }>) =>
    normalizePartyName(v.normalized || v.display).length > 0;

  const billIssuer = extractUniqueAnchoredFact(bill, 'issuer', 'party', isValidParty);
  const receiptRecipient = extractUniqueAnchoredFact(receipt, 'recipient', 'party', isValidParty);

  if (!billIssuer.ok || !receiptRecipient.ok) {
    const gaps: string[] = [];
    const ids: string[] = [];
    if (billIssuer.ok) {
      ids.push(billIssuer.fact.id);
    } else {
      gaps.push(describeFactGap('The bill', 'issuer name', billIssuer.reason));
      ids.push(...billIssuer.factIds);
    }
    if (receiptRecipient.ok) {
      ids.push(receiptRecipient.fact.id);
    } else {
      gaps.push(describeFactGap('The receipt', 'recipient name', receiptRecipient.reason));
      ids.push(...receiptRecipient.factIds);
    }

    return {
      ruleId: 'field.party_insufficient',
      outcome: 'insufficient',
      priority: 3,
      field: 'party',
      headline: 'Issuer or recipient is unclear.',
      reason: `${gaps.join('; ')}. Both names must be printed clearly to compare them.`,
      supportingFactIds: ids,
      conflictingFactIds: [],
      diff: null,
    };
  }

  const billNorm = normalizePartyName(billIssuer.value.normalized || billIssuer.value.display);
  const receiptNorm = normalizePartyName(
    receiptRecipient.value.normalized || receiptRecipient.value.display,
  );
  const billDisplay = billIssuer.value.display || billIssuer.fact.rawValue;
  const receiptDisplay = receiptRecipient.value.display || receiptRecipient.fact.rawValue;

  if (billNorm === receiptNorm) {
    return {
      ruleId: 'field.party_match',
      outcome: 'match',
      priority: 5,
      field: 'party',
      headline: 'Issuer and recipient match.',
      reason: `The bill issuer (${billDisplay}) matches the receipt recipient (${receiptDisplay}).`,
      supportingFactIds: [billIssuer.fact.id, receiptRecipient.fact.id],
      conflictingFactIds: [],
      diff: null,
    };
  }

  return {
    ruleId: 'field.party_mismatch',
    outcome: 'conflict',
    priority: 2,
    field: 'party',
    headline: 'Different recipient.',
    reason: `The bill names issuer "${billDisplay}", while the receipt names recipient "${receiptDisplay}".`,
    supportingFactIds: [],
    conflictingFactIds: [billIssuer.fact.id, receiptRecipient.fact.id],
    diff: computeValueDiff(billDisplay, receiptDisplay),
  };
}

function comparePaymentStatus(receipt: CaseDocument): CaseFinding {
  const statusFact = extractUniqueAnchoredFact(
    receipt,
    'payment_status',
    'payment_status',
    () => true,
  );

  if (!statusFact.ok) {
    return {
      ruleId: 'field.status_insufficient',
      outcome: 'insufficient',
      priority: 3,
      field: 'payment_status',
      headline: 'Receipt payment status is unclear.',
      reason: `${describeFactGap('The receipt', 'payment status', statusFact.reason)}. The receipt must explicitly show a completed transfer.`,
      supportingFactIds: statusFact.factIds,
      conflictingFactIds: [],
      diff: null,
    };
  }

  const state = statusFact.value.state;
  if (state === 'completed') {
    return {
      ruleId: 'field.status_completed',
      outcome: 'match',
      priority: 5,
      field: 'payment_status',
      headline: 'Receipt marks transfer completed.',
      reason: `The receipt prints payment status "${statusFact.fact.rawValue}".`,
      supportingFactIds: [statusFact.fact.id],
      conflictingFactIds: [],
      diff: null,
    };
  }

  if (state === 'unknown') {
    return {
      ruleId: 'field.status_insufficient',
      outcome: 'insufficient',
      priority: 3,
      field: 'payment_status',
      headline: 'Receipt payment status is unclear.',
      reason: `The receipt status ("${statusFact.fact.rawValue}") does not clearly state whether the transfer completed.`,
      supportingFactIds: [statusFact.fact.id],
      conflictingFactIds: [],
      diff: null,
    };
  }

  return {
    ruleId: 'field.status_not_completed',
    outcome: 'insufficient',
    priority: 3,
    field: 'payment_status',
    headline: `Transfer is marked ${state}, not completed.`,
    reason: `The receipt status is "${statusFact.fact.rawValue}" (${state}). Owly only supports a match when the transfer is explicitly marked completed.`,
    supportingFactIds: [statusFact.fact.id],
    conflictingFactIds: [],
    diff: null,
  };
}

function compareChronology(bill: CaseDocument, receipt: CaseDocument): CaseFinding {
  const billDate = extractUniqueAnchoredFact(bill, 'issue_date', 'date', (v) =>
    isValidIsoCalendarDate(v.iso),
  );
  const receiptDate = extractUniqueAnchoredFact(receipt, 'completed_date', 'date', (v) =>
    isValidIsoCalendarDate(v.iso),
  );

  if (!billDate.ok || !receiptDate.ok) {
    const gaps: string[] = [];
    const ids: string[] = [];
    if (billDate.ok) {
      ids.push(billDate.fact.id);
    } else {
      gaps.push(describeFactGap('The bill', 'issue date', billDate.reason));
      ids.push(...billDate.factIds);
    }
    if (receiptDate.ok) {
      ids.push(receiptDate.fact.id);
    } else {
      gaps.push(describeFactGap('The receipt', 'completion date', receiptDate.reason));
      ids.push(...receiptDate.factIds);
    }

    return {
      ruleId: 'field.chronology_insufficient',
      outcome: 'insufficient',
      priority: 3,
      field: 'chronology',
      headline: 'Document dates are missing or ambiguous.',
      reason: `${gaps.join('; ')}. Clear dates on both documents are needed to check their order.`,
      supportingFactIds: ids,
      conflictingFactIds: [],
      diff: null,
    };
  }

  const billIso = billDate.value.iso;
  const receiptIso = receiptDate.value.iso;

  if (receiptIso < billIso) {
    return {
      ruleId: 'field.chronology_ok',
      outcome: 'match',
      priority: 5,
      field: 'chronology',
      headline: 'Receipt predates the bill.',
      reason: `The receipt is dated ${receiptIso}, which is earlier than the bill issue date (${billIso}).`,
      supportingFactIds: [billDate.fact.id, receiptDate.fact.id],
      conflictingFactIds: [],
      diff: null,
    };
  }

  const timingPhrase =
    receiptIso === billIso
      ? `on the same day (${receiptIso}) as`
      : `after (${receiptIso})`;

  return {
    ruleId: 'field.chronology_same_or_later',
    outcome: 'chronology_blocked',
    priority: 4,
    field: 'chronology',
    headline:
      receiptIso === billIso
        ? 'Receipt is dated the same day as the bill.'
        : 'Receipt is dated after the bill.',
    reason: `The receipt completion date is ${timingPhrase} the bill issue date (${billIso}), so it does not show a prior payment before the notice was issued. No pre-notice reconciliation draft is available.`,
    supportingFactIds: [billDate.fact.id, receiptDate.fact.id],
    conflictingFactIds: [],
    diff: null,
  };
}

function buildMissingDocsResult(slots: CaseState['slots']): CaseComparisonResult {
  const billEmpty = slots.bill.status === 'empty';
  const receiptEmpty = slots.receipt.status === 'empty';

  let headline: string;
  let reason: string;
  let nextAction: string;

  if (!billEmpty && receiptEmpty) {
    headline = 'Add a receipt to compare.';
    reason = 'The bill has been read. Add a payment receipt to compare the printed details.';
    nextAction = 'Add a photo of the payment receipt to compare it with the bill.';
  } else if (billEmpty && !receiptEmpty) {
    headline = 'Add the bill to compare.';
    reason = 'The receipt has been read. Add the bill or payment notice to compare the printed details.';
    nextAction = 'Add a photo of the bill or notice to compare it with the receipt.';
  } else {
    headline = 'Does this receipt belong to this bill?';
    reason = 'Add both the bill and the receipt so Owly can compare their printed details side by side.';
    nextAction = 'Add a photo of the bill and a photo of the receipt.';
  }

  return {
    verdict: 'needs_documents',
    headline,
    nextAction,
    canDraft: false,
    findings: [
      {
        ruleId: 'documents.missing',
        outcome: 'insufficient',
        priority: 3,
        field: 'document',
        headline,
        reason,
        supportingFactIds: [],
        conflictingFactIds: [],
        diff: null,
      },
    ],
  };
}

function nextActionForBlocked(blockedFindings: readonly CaseFinding[]): string {
  const first = blockedFindings[0];
  switch (first.ruleId) {
    case 'document.pending':
      return 'Wait for the current document read to finish, or remove the pending slot.';
    case 'document.hostile':
      return 'Remove the blocked document and upload an ordinary photo of the paperwork.';
    case 'document.wrong_role':
      return 'Remove the misplaced document and add the matching bill or receipt in the right slot.';
    case 'document.duplicate_bytes':
      return 'Replace one of the slots so you are comparing two separate documents.';
    case 'document.internal_contradiction':
      return 'Replace the page with conflicting values, or check the original paperwork with the issuer.';
    case 'document.failed':
    default:
      return 'Retry reading the failed document or replace it with a clearer photo.';
  }
}

function nextActionForInsufficient(findings: readonly CaseFinding[]): string {
  if (findings.some((f) => f.ruleId === 'field.reference_insufficient')) {
    return 'Retake the receipt or bill with the payment reference clearly visible.';
  }
  if (findings.some((f) => f.ruleId === 'field.status_not_completed')) {
    return 'Wait until the transfer is completed and upload a receipt showing a completed status.';
  }
  if (findings.some((f) => f.ruleId === 'field.status_insufficient')) {
    return 'Upload a receipt where the completed payment status is clearly visible.';
  }
  if (findings.some((f) => f.ruleId === 'field.amount_insufficient')) {
    return 'Retake the photo with the full amount and currency clearly visible.';
  }
  if (findings.some((f) => f.ruleId === 'field.party_insufficient')) {
    return 'Retake the photo with the issuer and recipient names clearly visible.';
  }
  if (findings.some((f) => f.ruleId === 'field.chronology_insufficient')) {
    return 'Retake the photo with unambiguous dates clearly visible on both documents.';
  }
  return 'Retake or replace the unclear document so every required line is readable.';
}

/**
 * Compare active bill and receipt slots using the V3 Decision Table.
 * Always recomputes findings from scratch from `slots`.
 */
export const compareCase: CompareCaseFn = (slots: CaseState['slots']): CaseComparisonResult => {
  const slotList: readonly CaseSlot[] = [slots.bill, slots.receipt];
  const blockedFindings: CaseFinding[] = [];

  // --- Priority 1: Document-level blockers ---
  const pendingRoles = slotList.filter((s) => s.status === 'reading').map((s) => s.role);
  if (pendingRoles.length > 0) {
    const label = formatRoleList(pendingRoles);
    blockedFindings.push({
      ruleId: 'document.pending',
      outcome: 'blocked',
      priority: 1,
      field: 'document',
      headline: pendingRoles.length === 2 ? 'Reading both documents.' : `Reading ${label}.`,
      reason: `Owly is still reading ${label}. Comparison and drafting stay disabled until reading finishes.`,
      supportingFactIds: [],
      conflictingFactIds: [],
      diff: null,
    });
  }

  const hostileByRole: Record<CaseDocumentRole, boolean> = {
    bill: isHostileSlot(slots.bill),
    receipt: isHostileSlot(slots.receipt),
  };
  const hostileRoles = slotList.filter((s) => hostileByRole[s.role]).map((s) => s.role);
  if (hostileRoles.length > 0) {
    const label = formatRoleList(hostileRoles);
    blockedFindings.push({
      ruleId: 'document.hostile',
      outcome: 'blocked',
      priority: 1,
      field: 'document',
      headline: 'Document blocked due to embedded instructions.',
      reason: `Owly detected text addressed to an AI system in ${label} and refused to trust its fields.`,
      supportingFactIds: [],
      conflictingFactIds: [],
      diff: null,
    });
  }

  const wrongRoleByRole: Record<CaseDocumentRole, boolean> = {
    bill: isWrongRoleSlot(slots.bill),
    receipt: isWrongRoleSlot(slots.receipt),
  };
  const wrongRoles = slotList.filter((s) => wrongRoleByRole[s.role]).map((s) => s.role);
  if (wrongRoles.length > 0) {
    const details = wrongRoles.map((role) => {
      const doc = slots[role].document;
      if (doc && doc.detectedRole !== role) {
        return `the ${roleLabel(role)} slot contains a document detected as "${doc.detectedRole}"`;
      }
      return `the ${roleLabel(role)} slot does not match the expected document type`;
    });
    blockedFindings.push({
      ruleId: 'document.wrong_role',
      outcome: 'blocked',
      priority: 1,
      field: 'document',
      headline: 'Document is in the wrong slot.',
      reason: `${details.join('; ')}. Place the bill and the receipt in their matching slots.`,
      supportingFactIds: [],
      conflictingFactIds: [],
      diff: null,
    });
  }

  const billDoc = slots.bill.document;
  const receiptDoc = slots.receipt.document;
  const isDuplicateBytes =
    billDoc !== null &&
    receiptDoc !== null &&
    billDoc.contentDigest.trim().length > 0 &&
    billDoc.contentDigest === receiptDoc.contentDigest;

  if (isDuplicateBytes) {
    blockedFindings.push({
      ruleId: 'document.duplicate_bytes',
      outcome: 'blocked',
      priority: 1,
      field: 'document',
      headline: 'The exact same image is in both slots.',
      reason:
        'Both slots contain identical image bytes. One document cannot serve as both the bill and the receipt.',
      supportingFactIds: [],
      conflictingFactIds: [],
      diff: null,
    });
  }

  const contradictionRoles: CaseDocumentRole[] = [];
  const contradictionFactIds: string[] = [];
  for (const slot of slotList) {
    if (slot.document && hasInternalContradiction(slot.document)) {
      contradictionRoles.push(slot.role);
      for (const fact of slot.document.facts) {
        if (fact.status === 'conflicting') {
          contradictionFactIds.push(fact.id);
        }
      }
    }
  }
  if (contradictionRoles.length > 0) {
    const label = formatRoleList(contradictionRoles);
    blockedFindings.push({
      ruleId: 'document.internal_contradiction',
      outcome: 'blocked',
      priority: 1,
      field: 'document',
      headline: 'Conflicting details on the same page.',
      reason: `Owly found contradictory values printed within ${label} and blocked drafting.`,
      supportingFactIds: [],
      conflictingFactIds: contradictionFactIds,
      diff: null,
    });
  }

  const failedSlots = slotList.filter((s) =>
    isFailedSlotUnexplained(s, hostileByRole[s.role], wrongRoleByRole[s.role]),
  );
  if (failedSlots.length > 0) {
    const details = failedSlots.map((slot) => {
      if (slot.error?.message) {
        return `${roleLabel(slot.role)}: ${slot.error.message}`;
      }
      const issue = slot.document?.issues.find(issue => issue.severity === 'error');
      return `${roleLabel(slot.role)}: ${issue?.message ?? 'could not be read reliably'}`;
    });
    blockedFindings.push({
      ruleId: 'document.failed',
      outcome: 'blocked',
      priority: 1,
      field: 'document',
      headline:
        failedSlots.length === 2
          ? 'Both documents could not be read.'
          : `Could not read the ${roleLabel(failedSlots[0].role)}.`,
      reason: `${details.join('; ')}. Retry or replace the failed image.`,
      supportingFactIds: [],
      conflictingFactIds: [],
      diff: null,
    });
  }

  // --- Missing documents check (only when no Priority 1 blocker is active) ---
  const eitherEmpty = slots.bill.status === 'empty' || slots.receipt.status === 'empty';
  if (eitherEmpty && blockedFindings.length === 0) {
    return buildMissingDocsResult(slots);
  }

  // --- Field comparisons (when two ready, non-hostile, right-role, distinct docs exist) ---
  const canCompareFields =
    slots.bill.status === 'ready' &&
    slots.receipt.status === 'ready' &&
    billDoc !== null &&
    receiptDoc !== null &&
    billDoc.readStatus === 'ready' &&
    receiptDoc.readStatus === 'ready' &&
    hostileRoles.length === 0 &&
    wrongRoles.length === 0 &&
    !isDuplicateBytes;

  const fieldFindings: CaseFinding[] = canCompareFields
    ? [
        comparePaymentReference(billDoc, receiptDoc),
        compareAmount(billDoc, receiptDoc),
        compareParty(billDoc, receiptDoc),
        comparePaymentStatus(receiptDoc),
        compareChronology(billDoc, receiptDoc),
      ]
    : [];

  const allFindings = [...blockedFindings, ...fieldFindings].sort(
    (a, b) => a.priority - b.priority,
  );

  // --- Verdict synthesis in strict Decision Table priority order ---
  if (blockedFindings.length > 0) {
    return {
      verdict: 'blocked',
      headline: blockedFindings[0].headline,
      nextAction: nextActionForBlocked(blockedFindings),
      findings: allFindings,
      canDraft: false,
    };
  }

  const hasRule = (ruleId: CaseFindingRuleId) => allFindings.some((f) => f.ruleId === ruleId);

  const conflictFindings = allFindings.filter((f) => f.outcome === 'conflict');
  if (conflictFindings.length > 0) {
    const headline =
      hasRule('field.amount_match') && hasRule('field.reference_mismatch')
        ? 'Same amount, different reference.'
        : conflictFindings[0].headline;

    return {
      verdict: 'conflict',
      headline,
      nextAction: 'Check whether another receipt matches this bill, or replace one of the documents.',
      findings: allFindings,
      canDraft: false,
    };
  }

  const insufficientFindings = allFindings.filter((f) => f.outcome === 'insufficient');
  if (insufficientFindings.length > 0) {
    const unclear = slotList.filter(slot => slot.document?.issues.some(issue => issue.code === 'low_ocr_confidence'));
    const referenceGap = insufficientFindings.find(finding => finding.ruleId === 'field.reference_insufficient');
    const headline = unclear.length
      ? `Retake ${formatRoleList(unclear.map(slot => slot.role))} in better light.`
      : (referenceGap ?? insufficientFindings[0]).headline;

    return {
      verdict: 'insufficient',
      headline,
      nextAction: nextActionForInsufficient(insufficientFindings),
      findings: allFindings,
      canDraft: false,
    };
  }

  const chronologyBlocked = allFindings.filter((f) => f.outcome === 'chronology_blocked');
  if (chronologyBlocked.length > 0) {
    return {
      verdict: 'chronology_blocked',
      headline: chronologyBlocked[0].headline,
      nextAction:
        'Check whether an earlier receipt applies, or wait for the issuer to confirm on a later statement.',
      findings: allFindings,
      canDraft: false,
    };
  }

  // Fail closed unless all 5 required comparisons explicitly matched.
  const allRequiredMatched = REQUIRED_MATCH_RULES.every((ruleId) => hasRule(ruleId));
  if (!allRequiredMatched) {
    return {
      verdict: 'insufficient',
      headline: 'Not enough verified evidence to match.',
      nextAction: 'Replace the unclear document so all required fields can be compared.',
      findings: allFindings,
      canDraft: false,
    };
  }

  return {
    verdict: 'match_ready',
    headline: 'The details match. Was it credited?',
    nextAction: 'Review the cautious reply draft before copying or printing.',
    findings: allFindings,
    canDraft: true,
  };
};

function candidateRankPriority(candidate: CaseReceiptCandidate): 1 | 2 | 3 | 4 | 5 | 6 {
  if (candidate.slot.status === 'reading' || candidate.slot.status === 'empty') {
    return 6;
  }

  const comparison = candidate.comparison;
  if (!comparison) {
    return 6;
  }

  switch (comparison.verdict) {
    case 'match_ready':
      return 1;
    case 'conflict':
      return 2;
    case 'chronology_blocked':
      return 3;
    case 'insufficient':
      return 4;
    case 'blocked': {
      const onlyPendingOrFailed =
        comparison.findings.length > 0 &&
        comparison.findings.every(
          (finding) =>
            finding.ruleId === 'document.pending' || finding.ruleId === 'document.failed',
        );
      if (candidate.slot.status === 'failed' && onlyPendingOrFailed) {
        return 6;
      }
      return 5;
    }
    case 'needs_documents':
      return 6;
  }
}

/**
 * Deterministically rank receipt candidates for triage display without mutating inputs.
 *
 * Priority order:
 *   1. match_ready
 *   2. conflict
 *   3. chronology_blocked
 *   4. insufficient
 *   5. blocked (hostile, wrong_role, duplicate_bytes, internal_contradiction)
 *   6. reading / failed / needs_documents
 *
 * Ties preserve original input order (stable sort) and receive 1-based `rank`.
 */
export const rankReceiptCandidates: RankReceiptCandidatesFn = (
  candidates: readonly CaseReceiptCandidate[],
): CaseReceiptCandidate[] => {
  return candidates
    .map((candidate, originalIndex) => ({
      candidate,
      originalIndex,
      priority: candidateRankPriority(candidate),
    }))
    .sort((a, b) => a.priority - b.priority || a.originalIndex - b.originalIndex)
    .map((entry, index) => ({
      ...entry.candidate,
      rank: index + 1,
    }));
};
