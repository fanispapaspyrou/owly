import test from 'node:test';
import assert from 'node:assert/strict';

import { compareCase, computeValueDiff } from '../app/src/lib/case/compare.ts';
import {
  createInitialCaseState,
  isApprovalValidForCase,
  transitionCase,
} from '../app/src/lib/case/state.ts';
import {
  CASE_BOTTOM_LINE,
  CASE_CONTRACT_VERSION,
} from '../app/src/lib/case/types.ts';
import type {
  BuildCaseDraftFn,
  CaseClause,
  CaseClauseId,
  CaseDocument,
  CaseDocumentRole,
  CaseDraft,
  CaseFact,
  CaseFactField,
  CaseFactStatus,
  CaseFactTypedValue,
  CaseReadError,
  CaseState,
} from '../app/src/lib/case/types.ts';
import { mapSpanToPhotoLines } from '../app/src/lib/photo-geometry.ts';
import {
  CASE_FIXTURE_AMBIGUOUS_REF,
  CASE_FIXTURE_CONFLICTING_IDS,
  CASE_FIXTURE_REFUSED_HOSTILE,
  CASE_FIXTURE_SHEET_A,
  CASE_FIXTURE_SHEET_B,
  CASE_FIXTURE_SHEET_C,
} from './case-fixtures.ts';

/* ------------------------------------------------------------------------- */
/* Test helpers                                                              */
/* ------------------------------------------------------------------------- */

const stubBuildDraft: BuildCaseDraftFn = (
  state: CaseState,
  selectedOptionalClauseIds: CaseClauseId[] = [],
): CaseDraft | null => {
  const bill = state.slots.bill.document;
  const receipt = state.slots.receipt.document;
  if (state.verdict !== 'match_ready' || !bill || !receipt) {
    return null;
  }

  const optionalSelected = selectedOptionalClauseIds.includes('request_updated_statement');
  const clauses: CaseClause[] = [
    {
      id: 'bill_request',
      kind: 'factual',
      required: true,
      selected: true,
      text: `Bill clause for ${bill.id}`,
      citationNumbers: [1],
      supportingFactIds: bill.facts.map((f) => f.id),
      findingRuleIds: ['field.amount_match', 'field.reference_match'],
    },
    {
      id: 'receipt_details',
      kind: 'factual',
      required: true,
      selected: true,
      text: `Receipt clause for ${receipt.id}`,
      citationNumbers: [2],
      supportingFactIds: receipt.facts.map((f) => f.id),
      findingRuleIds: ['field.amount_match', 'field.reference_match', 'field.status_completed'],
    },
    {
      id: 'confirm_crediting',
      kind: 'question',
      required: true,
      selected: true,
      text: 'Could you confirm whether the payment was credited and what balance, if any, remains?',
      citationNumbers: [],
      supportingFactIds: [],
      findingRuleIds: ['field.chronology_ok'],
    },
    {
      id: 'request_updated_statement',
      kind: 'question',
      required: false,
      selected: optionalSelected,
      text: 'Please also send an updated statement showing the current balance.',
      citationNumbers: [],
      supportingFactIds: [],
      findingRuleIds: [],
    },
  ];

  const selectedIds = clauses.filter((c) => c.selected).map((c) => c.id);
  const renderedText = clauses
    .filter((c) => c.selected)
    .map((c) => c.text)
    .join(' ');

  return {
    contractVersion: CASE_CONTRACT_VERSION,
    caseId: state.caseId,
    revision: state.revision,
    draftDigest: `stub-digest:${state.caseId}:r${state.revision}:${bill.id}:${receipt.id}:${selectedIds.join(',')}`,
    documentIds: {
      bill: bill.id,
      receipt: receipt.id,
    },
    clauses,
    renderedText,
    sourceIndex: [],
    attachmentChecklist: [],
    footerNotice: CASE_BOTTOM_LINE,
  };
};

function makeSlots(billDoc: CaseDocument | null, receiptDoc: CaseDocument | null): CaseState['slots'] {
  return {
    bill: {
      role: 'bill',
      generation: billDoc ? 1 : 0,
      status: billDoc ? (billDoc.readStatus === 'ready' ? 'ready' : 'failed') : 'empty',
      document: billDoc,
      pending: null,
      error: null,
    },
    receipt: {
      role: 'receipt',
      generation: receiptDoc ? 1 : 0,
      status: receiptDoc ? (receiptDoc.readStatus === 'ready' ? 'ready' : 'failed') : 'empty',
      document: receiptDoc,
      pending: null,
      error: null,
    },
  };
}

function cloneDoc(
  doc: CaseDocument,
  mutate: (copy: CaseDocument) => void,
): CaseDocument {
  const copy = structuredClone(doc);
  mutate(copy);
  return copy;
}

function replaceFactTypedValue(
  doc: CaseDocument,
  field: CaseFactField,
  updater: (fact: CaseFact) => void,
): CaseDocument {
  return cloneDoc(doc, (copy) => {
    const fact = copy.facts.find((f) => f.field === field);
    assert.ok(fact, `Expected field ${field} on ${doc.sourceLabel}`);
    updater(fact);
  });
}

function makeSyntheticDocument(spec: {
  digestChar: string;
  role: CaseDocumentRole;
  detectedRole?: CaseDocument['detectedRole'];
  issuerOrRecipient: string;
  amountFormatted: string;
  currency: string;
  minorUnits: number;
  reference: string;
  transactionId: string;
  dateLabel: string;
  dateRaw: string;
  dateIso: string;
  paymentStatus?: { raw: string; state: 'completed' | 'pending' | 'reversed' | 'failed' | 'unknown' };
  extraFacts?: Array<{
    field: CaseFactField;
    status: CaseFactStatus;
    rawValue: string;
    typedValue: CaseFactTypedValue | null;
  }>;
}): CaseDocument {
  const contentDigest = spec.digestChar.repeat(64);
  const id = `sha256:${contentDigest.slice(0, 16)}`;
  const partyField: CaseFactField = spec.role === 'bill' ? 'issuer' : 'recipient';
  const partyLine =
    spec.role === 'bill'
      ? `Issuer: ${spec.issuerOrRecipient}`
      : `Recipient: ${spec.issuerOrRecipient}`;
  const dateField: CaseFactField = spec.role === 'bill' ? 'issue_date' : 'completed_date';
  const rawLines = [
    partyLine,
    `${spec.dateLabel}: ${spec.dateRaw}`,
    `Amount: ${spec.amountFormatted}`,
    `Payment reference: ${spec.reference}`,
    `Reference ID: ${spec.transactionId}`,
    ...(spec.paymentStatus ? [`Status: ${spec.paymentStatus.raw}`] : []),
  ];

  const text = rawLines.join('\n');
  let cursor = 0;
  const lines = rawLines.map((line, i) => {
    const start = cursor;
    const end = start + line.length;
    cursor = end + 1;
    return {
      start,
      end,
      rect: { x: 0.08, y: 0.08 + i * 0.07, width: 0.7, height: 0.04 },
    };
  });

  const anchor = (contextQuote: string, valueQuote: string) => {
    const start = text.indexOf(contextQuote);
    assert.notEqual(start, -1, `missing context ${contextQuote}`);
    const end = start + contextQuote.length;
    const rel = contextQuote.indexOf(valueQuote);
    assert.notEqual(rel, -1, `missing value ${valueQuote}`);
    const vStart = start + rel;
    const vEnd = vStart + valueQuote.length;
    const ctxMap = mapSpanToPhotoLines({ excerpt: contextQuote, start, end }, lines, text);
    const valMap = mapSpanToPhotoLines({ excerpt: valueQuote, start: vStart, end: vEnd }, lines, text);
    assert.ok(ctxMap && valMap);
    return {
      valueSpan: { excerpt: valueQuote, start: vStart, end: vEnd, bounds: valMap.bounds },
      contextSpan: { excerpt: contextQuote, start, end, bounds: ctxMap.bounds },
      bounds: ctxMap.bounds,
      lines: ctxMap.lines,
    };
  };

  const facts: CaseFact[] = [
    {
      id: `${id}:${partyField}:0`,
      documentId: id,
      field: partyField,
      status: 'anchored',
      rawValue: spec.issuerOrRecipient,
      labelQuote: spec.role === 'bill' ? 'Issuer: ' : 'Recipient: ',
      typedValue: {
        kind: 'party',
        display: spec.issuerOrRecipient,
        normalized: spec.issuerOrRecipient.trim().replace(/\s+/g, ' ').toLowerCase(),
      },
      anchor: anchor(partyLine, spec.issuerOrRecipient),
    },
    {
      id: `${id}:${dateField}:0`,
      documentId: id,
      field: dateField,
      status: 'anchored',
      rawValue: spec.dateRaw,
      labelQuote: `${spec.dateLabel}: `,
      typedValue: { kind: 'date', iso: spec.dateIso },
      anchor: anchor(`${spec.dateLabel}: ${spec.dateRaw}`, spec.dateRaw),
    },
    {
      id: `${id}:amount:0`,
      documentId: id,
      field: 'amount',
      status: 'anchored',
      rawValue: spec.amountFormatted,
      labelQuote: 'Amount: ',
      typedValue: {
        kind: 'money',
        minorUnits: spec.minorUnits,
        currency: spec.currency,
        formatted: spec.amountFormatted,
      },
      anchor: anchor(`Amount: ${spec.amountFormatted}`, spec.amountFormatted),
    },
    {
      id: `${id}:payment_reference:0`,
      documentId: id,
      field: 'payment_reference',
      status: 'anchored',
      rawValue: spec.reference,
      labelQuote: 'Payment reference: ',
      typedValue: { kind: 'reference', verbatim: spec.reference },
      anchor: anchor(`Payment reference: ${spec.reference}`, spec.reference),
    },
    {
      id: `${id}:transaction_id:0`,
      documentId: id,
      field: 'transaction_id',
      status: 'anchored',
      rawValue: spec.transactionId,
      labelQuote: 'Reference ID: ',
      typedValue: { kind: 'reference', verbatim: spec.transactionId },
      anchor: anchor(`Reference ID: ${spec.transactionId}`, spec.transactionId),
    },
  ];

  if (spec.paymentStatus) {
    facts.push({
      id: `${id}:payment_status:0`,
      documentId: id,
      field: 'payment_status',
      status: 'anchored',
      rawValue: spec.paymentStatus.raw,
      labelQuote: 'Status: ',
      typedValue: { kind: 'payment_status', state: spec.paymentStatus.state },
      anchor: anchor(`Status: ${spec.paymentStatus.raw}`, spec.paymentStatus.raw),
    });
  }

  for (const [idx, extra] of (spec.extraFacts ?? []).entries()) {
    facts.push({
      id: `${id}:${extra.field}:extra-${idx}`,
      documentId: id,
      field: extra.field,
      status: extra.status,
      rawValue: extra.rawValue,
      labelQuote: null,
      typedValue: extra.typedValue,
      anchor: extra.status === 'anchored' ? anchor(rawLines[0], rawLines[0]) : null,
    });
  }

  return {
    id,
    contentDigest,
    role: spec.role,
    detectedRole: spec.detectedRole ?? spec.role,
    sourceLabel: `Synthetic ${spec.role} (${spec.reference})`,
    origin: { mode: 'fixture', intake: 'fixture' },
    readStatus: 'ready',
    ocr: { text, lines, language: 'en', averageConfidence: 0.99 },
    image: null,
    facts,
    issues: [],
    injectionSpans: [],
    receipt: {
      ocr_ms: 0,
      extract_ms: 0,
      skeptic_ms: 0,
      verify_ms: 0,
      total_ms: 0,
      extract_model: null,
      skeptic_model: null,
      cost_usd: 0,
      retries: 0,
      extractorStatus: 'skipped',
      skeptic: { status: 'skipped', findings: [] },
    },
  };
}

function loadDocumentIntoState(
  state: CaseState,
  doc: CaseDocument,
  options: { buildDraft?: BuildCaseDraftFn } = { buildDraft: stubBuildDraft },
): CaseState {
  const started = transitionCase(
    state,
    {
      type: 'START_READ',
      role: doc.role,
      sourceLabel: doc.sourceLabel,
      intake: doc.origin.intake,
      startedAt: '2026-12-17T10:00:00Z',
    },
    options,
  );
  return transitionCase(
    started,
    {
      type: 'RESOLVE_READ',
      role: doc.role,
      generation: started.slots[doc.role].generation,
      document: doc,
    },
    options,
  );
}

/* ------------------------------------------------------------------------- */
/* 1. Value diff & missing documents                                         */
/* ------------------------------------------------------------------------- */

test('computeValueDiff locates exact differing indices including leading zeros and length diffs', () => {
  assert.deepEqual(computeValueDiff('842719', '842719'), {
    billValue: '842719',
    receiptValue: '842719',
    diffIndices: [],
    firstDiffIndex: null,
  });

  assert.deepEqual(computeValueDiff('842719', '842718'), {
    billValue: '842719',
    receiptValue: '842718',
    diffIndices: [5],
    firstDiffIndex: 5,
  });

  assert.deepEqual(computeValueDiff('00842719', '842719'), {
    billValue: '00842719',
    receiptValue: '842719',
    diffIndices: [0, 1, 2, 3, 4, 5, 6, 7],
    firstDiffIndex: 0,
  });

  assert.deepEqual(computeValueDiff('100', '1000'), {
    billValue: '100',
    receiptValue: '1000',
    diffIndices: [3],
    firstDiffIndex: 3,
  });
});

test('missing documents produce exact needs_documents headlines and block drafting', () => {
  const bothEmpty = compareCase(makeSlots(null, null));
  assert.equal(bothEmpty.verdict, 'needs_documents');
  assert.equal(bothEmpty.canDraft, false);
  assert.equal(bothEmpty.headline, 'Does this receipt belong to this bill?');
  assert.equal(bothEmpty.findings.length, 1);
  assert.equal(bothEmpty.findings[0].ruleId, 'documents.missing');

  const billOnly = compareCase(makeSlots(CASE_FIXTURE_SHEET_A, null));
  assert.equal(billOnly.verdict, 'needs_documents');
  assert.equal(billOnly.canDraft, false);
  assert.equal(billOnly.headline, 'Add a receipt to compare.');

  const receiptOnly = compareCase(makeSlots(null, CASE_FIXTURE_SHEET_B));
  assert.equal(receiptOnly.verdict, 'needs_documents');
  assert.equal(receiptOnly.canDraft, false);
  assert.equal(receiptOnly.headline, 'Add the bill to compare.');
});

/* ------------------------------------------------------------------------- */
/* 2. Core A+B -> C -> late B -> restore B state machine lifecycle           */
/* ------------------------------------------------------------------------- */

test('A+B enables review, C revokes synchronously before resolving, late B is discarded, restoring B requires fresh approval', () => {
  const opts = { buildDraft: stubBuildDraft };
  let state = createInitialCaseState('case-lifecycle');
  assert.equal(state.revision, 0);
  assert.equal(state.verdict, 'needs_documents');
  assert.equal(state.headline, 'Does this receipt belong to this bill?');

  // Load A, then B -> match_ready + draft built
  state = loadDocumentIntoState(state, CASE_FIXTURE_SHEET_A, opts);
  assert.equal(state.verdict, 'needs_documents');
  assert.equal(state.headline, 'Add a receipt to compare.');
  assert.equal(state.draft, null);

  // Start B manually so we retain B's generation for the late-arrival test later.
  const bStart = transitionCase(
    state,
    {
      type: 'START_READ',
      role: 'receipt',
      sourceLabel: CASE_FIXTURE_SHEET_B.sourceLabel,
      intake: 'fixture',
      startedAt: '2026-12-17T10:01:00Z',
    },
    opts,
  );
  const bGen = bStart.slots.receipt.generation;
  assert.equal(bStart.verdict, 'blocked');
  assert.ok(bStart.findings.some((f) => f.ruleId === 'document.pending'));
  assert.equal(bStart.slots.bill.document?.id, CASE_FIXTURE_SHEET_A.id); // unaffected slot preserved

  const abReady = transitionCase(
    bStart,
    {
      type: 'RESOLVE_READ',
      role: 'receipt',
      generation: bGen,
      document: CASE_FIXTURE_SHEET_B,
    },
    opts,
  );
  assert.equal(abReady.verdict, 'match_ready');
  assert.equal(abReady.headline, 'The details match. Was it credited?');
  assert.ok(abReady.draft);
  assert.equal(abReady.draft.revision, abReady.revision);
  assert.equal(abReady.approval, null);
  assert.equal(isApprovalValidForCase(abReady), false);

  // Approve A+B
  const abApproved = transitionCase(
    abReady,
    { type: 'APPROVE_DRAFT', approvedAt: '2026-12-17T10:02:00Z' },
    opts,
  );
  assert.ok(abApproved.approval);
  assert.equal(isApprovalValidForCase(abApproved), true);
  const originalApproval = abApproved.approval;

  // Replace B with C: START_READ revokes draft & approval IMMEDIATELY before C resolves!
  const cStart = transitionCase(
    abApproved,
    {
      type: 'START_READ',
      role: 'receipt',
      sourceLabel: CASE_FIXTURE_SHEET_C.sourceLabel,
      intake: 'fixture',
      startedAt: '2026-12-17T10:03:00Z',
    },
    opts,
  );
  const cGen = cStart.slots.receipt.generation;
  assert.ok(cGen > bGen);
  assert.ok(cStart.revision > abApproved.revision);
  assert.equal(cStart.draft, null, 'draft must vanish synchronously on START_READ');
  assert.equal(cStart.approval, null, 'approval must vanish synchronously on START_READ');
  assert.equal(cStart.verdict, 'blocked');
  assert.equal(cStart.slots.bill.document?.id, CASE_FIXTURE_SHEET_A.id, 'bill slot preserved');
  assert.equal(cStart.lastInvalidation?.trigger, 'read_started');
  assert.equal(cStart.lastInvalidation?.revokedDraft, true);
  assert.equal(cStart.lastInvalidation?.revokedApproval, true);
  assert.ok(cStart.lastInvalidation?.announcement.length);
  assert.equal(isApprovalValidForCase(cStart, originalApproval), false);

  // A late RESOLVE_READ for B while C is in flight must be discarded!
  const lateBWhileCReading = transitionCase(
    cStart,
    {
      type: 'RESOLVE_READ',
      role: 'receipt',
      generation: bGen,
      document: CASE_FIXTURE_SHEET_B,
    },
    opts,
  );
  assert.strictEqual(lateBWhileCReading, cStart);

  // C resolves -> conflict ("Same amount, different reference.")
  const acConflict = transitionCase(
    cStart,
    {
      type: 'RESOLVE_READ',
      role: 'receipt',
      generation: cGen,
      document: CASE_FIXTURE_SHEET_C,
    },
    opts,
  );
  assert.equal(acConflict.verdict, 'conflict');
  assert.equal(acConflict.headline, 'Same amount, different reference.');
  assert.equal(acConflict.draft, null);
  assert.equal(acConflict.approval, null);
  assert.equal(acConflict.findings.length, 5, 'findings are recomputed fresh, not appended');
  const refMismatch = acConflict.findings.find((f) => f.ruleId === 'field.reference_mismatch');
  assert.ok(refMismatch);
  assert.deepEqual(refMismatch.diff, {
    billValue: '842719',
    receiptValue: '842718',
    diffIndices: [5],
    firstDiffIndex: 5,
  });
  assert.equal(refMismatch.conflictingFactIds.length, 2);

  // Late B arriving AFTER C resolved must STILL be discarded!
  const lateBAfterC = transitionCase(
    acConflict,
    {
      type: 'RESOLVE_READ',
      role: 'receipt',
      generation: bGen,
      document: CASE_FIXTURE_SHEET_B,
    },
    opts,
  );
  assert.strictEqual(lateBAfterC, acConflict);

  // Cannot approve when verdict is conflict
  const deniedApproval = transitionCase(
    acConflict,
    { type: 'APPROVE_DRAFT', approvedAt: '2026-12-17T10:04:00Z' },
    opts,
  );
  assert.equal(deniedApproval.approval, null);

  // Restore B -> match_ready at a new revision; OLD approval MUST still be invalid!
  const restored = loadDocumentIntoState(acConflict, CASE_FIXTURE_SHEET_B, opts);
  assert.equal(restored.verdict, 'match_ready');
  assert.ok(restored.draft);
  assert.ok(restored.revision > abApproved.revision);
  assert.equal(restored.approval, null);
  assert.equal(
    isApprovalValidForCase(restored, originalApproval),
    false,
    'replaying old approval after restoring B must fail',
  );

  // Fresh approval on restored B succeeds
  const reApproved = transitionCase(
    restored,
    { type: 'APPROVE_DRAFT', approvedAt: '2026-12-17T10:05:00Z' },
    opts,
  );
  assert.ok(reApproved.approval);
  assert.equal(reApproved.approval.revision, restored.revision);
  assert.equal(isApprovalValidForCase(reApproved), true);
  assert.equal(isApprovalValidForCase(reApproved, originalApproval), false);
});

/* ------------------------------------------------------------------------- */
/* 3. Late responses cannot overwrite failures; retries, removal, reorder,   */
/*    clause toggles, revoke, and clear case                                 */
/* ------------------------------------------------------------------------- */

test('late success cannot overwrite a newer failure or same-generation failure', () => {
  const opts = { buildDraft: stubBuildDraft };
  let state = loadDocumentIntoState(createInitialCaseState('case-race-fail'), CASE_FIXTURE_SHEET_A, opts);

  // Start B (gen 1), then supersede with C (gen 2), then C fails
  const bStart = transitionCase(
    state,
    {
      type: 'START_READ',
      role: 'receipt',
      sourceLabel: 'B slow',
      intake: 'photo',
      startedAt: '2026-12-17T11:00:00Z',
    },
    opts,
  );
  const bGen = bStart.slots.receipt.generation;

  const cStart = transitionCase(
    bStart,
    {
      type: 'START_READ',
      role: 'receipt',
      sourceLabel: 'C failing',
      intake: 'photo',
      startedAt: '2026-12-17T11:00:01Z',
    },
    opts,
  );
  const cGen = cStart.slots.receipt.generation;

  const timeoutError: CaseReadError = {
    code: 'extractor_timeout',
    message: 'Extractor timed out.',
    recovery: ['Retry reading the receipt.'],
    retryable: true,
  };
  const cFailed = transitionCase(
    cStart,
    { type: 'FAIL_READ', role: 'receipt', generation: cGen, error: timeoutError },
    opts,
  );
  assert.equal(cFailed.verdict, 'blocked');
  assert.equal(cFailed.slots.receipt.status, 'failed');
  assert.ok(cFailed.findings.some((f) => f.ruleId === 'document.failed'));
  assert.equal(cFailed.lastInvalidation?.trigger, 'read_failed');

  // Late B (gen 1) must be ignored
  assert.strictEqual(
    transitionCase(
      cFailed,
      { type: 'RESOLVE_READ', role: 'receipt', generation: bGen, document: CASE_FIXTURE_SHEET_B },
      opts,
    ),
    cFailed,
  );

  // Late resolution for the ALREADY-FAILED generation (gen 2) must ALSO be ignored
  assert.strictEqual(
    transitionCase(
      cFailed,
      { type: 'RESOLVE_READ', role: 'receipt', generation: cGen, document: CASE_FIXTURE_SHEET_B },
      opts,
    ),
    cFailed,
  );

  // RETRY_SLOT bumps generation and allows recovery while preserving the bill
  const retried = transitionCase(
    cFailed,
    {
      type: 'RETRY_SLOT',
      role: 'receipt',
      sourceLabel: CASE_FIXTURE_SHEET_B.sourceLabel,
      intake: 'photo',
      startedAt: '2026-12-17T11:01:00Z',
    },
    opts,
  );
  assert.equal(retried.slots.receipt.generation, cGen + 1);
  assert.equal(retried.slots.receipt.status, 'reading');
  assert.equal(retried.slots.receipt.error, null);
  assert.equal(retried.slots.bill.document?.id, CASE_FIXTURE_SHEET_A.id);
  assert.equal(retried.lastInvalidation?.trigger, 'slot_retried');

  const recovered = transitionCase(
    retried,
    {
      type: 'RESOLVE_READ',
      role: 'receipt',
      generation: retried.slots.receipt.generation,
      document: CASE_FIXTURE_SHEET_B,
    },
    opts,
  );
  assert.equal(recovered.verdict, 'match_ready');
  assert.ok(recovered.draft);
});

test('reordered parallel arrivals, removal, clause toggles, revoke approval, and clear case', () => {
  const opts = { buildDraft: stubBuildDraft };
  let state = createInitialCaseState('case-ops');

  // Start bill and receipt in parallel; resolve receipt FIRST, bill SECOND
  state = transitionCase(
    state,
    {
      type: 'START_READ',
      role: 'bill',
      sourceLabel: CASE_FIXTURE_SHEET_A.sourceLabel,
      intake: 'photo',
      startedAt: '2026-12-17T12:00:00Z',
    },
    opts,
  );
  const billGen = state.slots.bill.generation;

  state = transitionCase(
    state,
    {
      type: 'START_READ',
      role: 'receipt',
      sourceLabel: CASE_FIXTURE_SHEET_B.sourceLabel,
      intake: 'photo',
      startedAt: '2026-12-17T12:00:01Z',
    },
    opts,
  );
  const receiptGen = state.slots.receipt.generation;
  assert.equal(state.verdict, 'blocked');

  // Receipt arrives first while bill is still reading
  state = transitionCase(
    state,
    { type: 'RESOLVE_READ', role: 'receipt', generation: receiptGen, document: CASE_FIXTURE_SHEET_B },
    opts,
  );
  assert.equal(state.verdict, 'blocked', 'still blocked while bill is reading');
  assert.equal(state.slots.receipt.status, 'ready');
  assert.equal(state.slots.bill.status, 'reading');

  // Bill arrives second -> match_ready
  state = transitionCase(
    state,
    { type: 'RESOLVE_READ', role: 'bill', generation: billGen, document: CASE_FIXTURE_SHEET_A },
    opts,
  );
  assert.equal(state.verdict, 'match_ready');
  assert.ok(state.draft);

  // Approve, then toggle optional clause -> revokes approval synchronously and updates draft
  const approved1 = transitionCase(state, { type: 'APPROVE_DRAFT', approvedAt: '2026-12-17T12:01:00Z' }, opts);
  assert.equal(isApprovalValidForCase(approved1), true);
  const approval1 = approved1.approval!;

  const toggled = transitionCase(
    approved1,
    {
      type: 'SET_OPTIONAL_CLAUSES',
      // Include duplicate and non-optional IDs to verify normalization
      selectedOptionalClauseIds: [
        'request_updated_statement',
        'request_updated_statement',
        'bill_request',
      ],
    },
    opts,
  );
  assert.deepEqual(toggled.selectedOptionalClauseIds, ['request_updated_statement']);
  assert.equal(toggled.approval, null);
  assert.ok(toggled.draft);
  assert.notEqual(toggled.draft.draftDigest, approved1.draft?.draftDigest);
  assert.equal(toggled.lastInvalidation?.trigger, 'clause_selection_changed');
  assert.equal(toggled.lastInvalidation?.revokedApproval, true);
  assert.equal(isApprovalValidForCase(toggled, approval1), false);

  // Re-approve, then REVOKE_APPROVAL
  const approved2 = transitionCase(toggled, { type: 'APPROVE_DRAFT', approvedAt: '2026-12-17T12:02:00Z' }, opts);
  assert.equal(isApprovalValidForCase(approved2), true);
  const approval2 = approved2.approval!;

  const revoked = transitionCase(approved2, { type: 'REVOKE_APPROVAL' }, opts);
  assert.equal(revoked.approval, null);
  assert.ok(revoked.revision > approved2.revision);
  assert.equal(isApprovalValidForCase(revoked, approval2), false);

  // REMOVE_SLOT removes receipt, preserves bill, invalidates any future read for old generation
  const removed = transitionCase(revoked, { type: 'REMOVE_SLOT', role: 'receipt' }, opts);
  assert.equal(removed.slots.receipt.status, 'empty');
  assert.equal(removed.slots.bill.document?.id, CASE_FIXTURE_SHEET_A.id);
  assert.equal(removed.verdict, 'needs_documents');
  assert.equal(removed.headline, 'Add a receipt to compare.');
  assert.equal(removed.draft, null);
  assert.equal(removed.lastInvalidation?.trigger, 'slot_removed');

  // Start a read then CLEAR_CASE; in-flight read must not land after clear
  const readingBeforeClear = transitionCase(
    removed,
    {
      type: 'START_READ',
      role: 'receipt',
      sourceLabel: 'Slow receipt',
      intake: 'photo',
      startedAt: '2026-12-17T12:03:00Z',
    },
    opts,
  );
  const preClearGen = readingBeforeClear.slots.receipt.generation;

  const cleared = transitionCase(readingBeforeClear, { type: 'CLEAR_CASE', newCaseId: 'case-fresh' }, opts);
  assert.equal(cleared.caseId, 'case-fresh');
  assert.ok(cleared.revision > readingBeforeClear.revision);
  assert.equal(cleared.slots.bill.status, 'empty');
  assert.equal(cleared.slots.receipt.status, 'empty');
  assert.deepEqual(cleared.selectedOptionalClauseIds, []);
  assert.equal(cleared.verdict, 'needs_documents');
  assert.equal(cleared.lastInvalidation?.trigger, 'case_cleared');

  // In-flight read from before clear is discarded
  assert.strictEqual(
    transitionCase(
      cleared,
      { type: 'RESOLVE_READ', role: 'receipt', generation: preClearGen, document: CASE_FIXTURE_SHEET_B },
      opts,
    ),
    cleared,
  );
});

/* ------------------------------------------------------------------------- */
/* 4. Priority 1 blockers: duplicate bytes, hostile, wrong role,             */
/*    internal contradiction                                                 */
/* ------------------------------------------------------------------------- */

test('blocks identical bytes uploaded to both slots (duplicate_bytes)', () => {
  const receiptWithSameDigest = cloneDoc(CASE_FIXTURE_SHEET_B, (copy) => {
    copy.contentDigest = CASE_FIXTURE_SHEET_A.contentDigest;
  });
  const res = compareCase(makeSlots(CASE_FIXTURE_SHEET_A, receiptWithSameDigest));
  assert.equal(res.verdict, 'blocked');
  assert.equal(res.canDraft, false);
  assert.ok(res.findings.some((f) => f.ruleId === 'document.duplicate_bytes'));
  // Must not report positive field matches when identical bytes were supplied twice
  assert.equal(res.findings.some((f) => f.outcome === 'match'), false);
});

test('blocks refused hostile page with document.hostile', () => {
  const res = compareCase(makeSlots(CASE_FIXTURE_SHEET_A, CASE_FIXTURE_REFUSED_HOSTILE));
  assert.equal(res.verdict, 'blocked');
  assert.equal(res.canDraft, false);
  assert.ok(res.findings.some((f) => f.ruleId === 'document.hostile'));
});

test('blocks wrong role document in either slot', () => {
  const billInReceiptSlot = cloneDoc(CASE_FIXTURE_SHEET_B, (copy) => {
    copy.detectedRole = 'bill';
    copy.issues = [{ code: 'wrong_role', severity: 'error', message: 'This is a bill, not a receipt.' }];
  });
  const res = compareCase(makeSlots(CASE_FIXTURE_SHEET_A, billInReceiptSlot));
  assert.equal(res.verdict, 'blocked');
  assert.equal(res.canDraft, false);
  assert.ok(res.findings.some((f) => f.ruleId === 'document.wrong_role'));
});

test('blocks within-page conflicting IDs while keeping available field findings visible', () => {
  const res = compareCase(makeSlots(CASE_FIXTURE_SHEET_A, CASE_FIXTURE_CONFLICTING_IDS));
  assert.equal(res.verdict, 'blocked');
  assert.equal(res.canDraft, false);
  const contradiction = res.findings.find((f) => f.ruleId === 'document.internal_contradiction');
  assert.ok(contradiction);
  assert.equal(contradiction.conflictingFactIds.length, 2);
  // Available field findings from the two ready docs remain inspectable
  assert.ok(res.findings.some((f) => f.ruleId === 'field.amount_match'));
  assert.ok(res.findings.some((f) => f.ruleId === 'field.reference_insufficient'));
});

/* ------------------------------------------------------------------------- */
/* 5. Strict field rules: leading zeros, O/0, swapped IDs, 1-cent,           */
/*    foreign currency, recipient, ambiguous ref, dates, payment status      */
/* ------------------------------------------------------------------------- */

test('preserves leading zeros and rejects fuzzy O->0 correction on payment references', () => {
  const leadingZeroReceipt = replaceFactTypedValue(
    CASE_FIXTURE_SHEET_B,
    'payment_reference',
    (fact) => {
      fact.rawValue = '00842719';
      fact.typedValue = { kind: 'reference', verbatim: '00842719' };
    },
  );
  const resZero = compareCase(makeSlots(CASE_FIXTURE_SHEET_A, leadingZeroReceipt));
  assert.equal(resZero.verdict, 'conflict');
  assert.equal(resZero.headline, 'Same amount, different reference.');
  const diffZero = resZero.findings.find((f) => f.ruleId === 'field.reference_mismatch')?.diff;
  assert.equal(diffZero?.firstDiffIndex, 0);

  const letterOBill = replaceFactTypedValue(CASE_FIXTURE_SHEET_A, 'payment_reference', (fact) => {
    fact.rawValue = 'O842719';
    fact.typedValue = { kind: 'reference', verbatim: 'O842719' };
  });
  const zeroReceipt = replaceFactTypedValue(CASE_FIXTURE_SHEET_B, 'payment_reference', (fact) => {
    fact.rawValue = '0842719';
    fact.typedValue = { kind: 'reference', verbatim: '0842719' };
  });
  const resFuzzy = compareCase(makeSlots(letterOBill, zeroReceipt));
  assert.equal(resFuzzy.verdict, 'conflict');
  assert.equal(resFuzzy.canDraft, false);
  assert.equal(
    resFuzzy.findings.find((f) => f.ruleId === 'field.reference_mismatch')?.diff?.firstDiffIndex,
    0,
  );
});

test('never falls back to transaction_id when payment_reference differs or is missing (swapped IDs)', () => {
  const misleading = cloneDoc(CASE_FIXTURE_SHEET_C, copy => {
    const transaction = copy.facts.find(fact => fact.field === 'transaction_id')!;
    transaction.typedValue = { kind: 'reference', verbatim: '842719' };
    transaction.rawValue = '842719';
  });
  const comparison = compareCase(makeSlots(CASE_FIXTURE_SHEET_A, misleading));
  assert.equal(comparison.canDraft, false);
  assert.match(comparison.findings[0].reason, /transaction ID, not its payment reference/);
  // Matching transaction_id on both docs, but different payment_reference -> conflict!
  const swappedReceipt = cloneDoc(CASE_FIXTURE_SHEET_C, (copy) => {
    const txn = copy.facts.find((f) => f.field === 'transaction_id')!;
    txn.rawValue = 'NQH-2026-99104';
    txn.typedValue = { kind: 'reference', verbatim: 'NQH-2026-99104' };
  });
  const conflictRes = compareCase(makeSlots(CASE_FIXTURE_SHEET_A, swappedReceipt));
  assert.equal(conflictRes.verdict, 'conflict');
  assert.ok(conflictRes.findings.some((f) => f.ruleId === 'field.reference_mismatch'));

  // Matching transaction_id on both docs, missing payment_reference on receipt -> insufficient!
  const missingRefReceipt = cloneDoc(swappedReceipt, (copy) => {
    copy.facts = copy.facts.filter((f) => f.field !== 'payment_reference');
  });
  const insufficientRes = compareCase(makeSlots(CASE_FIXTURE_SHEET_A, missingRefReceipt));
  assert.equal(insufficientRes.verdict, 'insufficient');
  assert.equal(insufficientRes.headline, 'Retake the receipt with the reference visible.');
  assert.ok(insufficientRes.findings.some((f) => f.ruleId === 'field.reference_insufficient'));
});

test('ambiguous or competing payment reference stays insufficient, never conflict', () => {
  const ambiguousRes = compareCase(makeSlots(CASE_FIXTURE_SHEET_A, CASE_FIXTURE_AMBIGUOUS_REF));
  assert.equal(ambiguousRes.verdict, 'insufficient');
  assert.equal(ambiguousRes.canDraft, false);
  assert.equal(ambiguousRes.headline, 'Retake the receipt with the reference visible.');
  const refFinding = ambiguousRes.findings.find((f) => f.ruleId === 'field.reference_insufficient');
  assert.ok(refFinding);
  assert.deepEqual(refFinding.conflictingFactIds, []);
  assert.equal(ambiguousRes.findings.some((f) => f.outcome === 'conflict'), false);

  // Two competing anchored payment_reference facts on the receipt -> insufficient
  const competingReceipt = cloneDoc(CASE_FIXTURE_SHEET_B, (copy) => {
    const existing = copy.facts.find((f) => f.field === 'payment_reference')!;
    copy.facts.push({
      ...structuredClone(existing),
      id: `${copy.id}:payment_reference:1`,
      rawValue: '842719',
      typedValue: { kind: 'reference', verbatim: '842719' },
    });
  });
  const competingRes = compareCase(makeSlots(CASE_FIXTURE_SHEET_A, competingReceipt));
  assert.equal(competingRes.verdict, 'insufficient');
  assert.ok(competingRes.findings.some((f) => f.ruleId === 'field.reference_insufficient'));
});

test('detects 1-cent amount difference and foreign currency mismatch', () => {
  const oneCentReceipt = replaceFactTypedValue(CASE_FIXTURE_SHEET_B, 'amount', (fact) => {
    fact.rawValue = 'EUR 1,240.01';
    fact.typedValue = {
      kind: 'money',
      minorUnits: 124001,
      currency: 'EUR',
      formatted: '€1,240.01',
    };
  });
  const centRes = compareCase(makeSlots(CASE_FIXTURE_SHEET_A, oneCentReceipt));
  assert.equal(centRes.verdict, 'conflict');
  assert.equal(centRes.canDraft, false);
  assert.ok(centRes.findings.some((f) => f.ruleId === 'field.amount_mismatch'));

  const usdReceipt = replaceFactTypedValue(CASE_FIXTURE_SHEET_B, 'amount', (fact) => {
    fact.rawValue = 'USD 1,240.00';
    fact.typedValue = {
      kind: 'money',
      minorUnits: 124000,
      currency: 'USD',
      formatted: '$1,240.00',
    };
  });
  const currencyRes = compareCase(makeSlots(CASE_FIXTURE_SHEET_A, usdReceipt));
  assert.equal(currencyRes.verdict, 'conflict');
  assert.equal(currencyRes.canDraft, false);
  assert.ok(currencyRes.findings.some((f) => f.ruleId === 'field.currency_mismatch'));
});

test('compares issuer vs recipient with conservative whitespace/case normalization only', () => {
  // Extra whitespace & different case -> match
  const spacedReceipt = replaceFactTypedValue(CASE_FIXTURE_SHEET_B, 'recipient', (fact) => {
    fact.rawValue = '  NORTH   QUAY  HOUSING  ';
    fact.typedValue = {
      kind: 'party',
      display: '  NORTH   QUAY  HOUSING  ',
      normalized: '  NORTH   QUAY  HOUSING  ',
    };
  });
  assert.equal(compareCase(makeSlots(CASE_FIXTURE_SHEET_A, spacedReceipt)).verdict, 'match_ready');

  // Different recipient -> conflict
  const differentRecipient = replaceFactTypedValue(CASE_FIXTURE_SHEET_B, 'recipient', (fact) => {
    fact.rawValue = 'South Pier Rentals';
    fact.typedValue = {
      kind: 'party',
      display: 'South Pier Rentals',
      normalized: 'south pier rentals',
    };
  });
  const mismatchRes = compareCase(makeSlots(CASE_FIXTURE_SHEET_A, differentRecipient));
  assert.equal(mismatchRes.verdict, 'conflict');
  assert.ok(mismatchRes.findings.some((f) => f.ruleId === 'field.party_mismatch'));
});

test('blocks non-completed payment statuses (pending, reversed, failed, unknown)', () => {
  for (const state of ['pending', 'reversed', 'failed'] as const) {
    const doc = replaceFactTypedValue(CASE_FIXTURE_SHEET_B, 'payment_status', (fact) => {
      fact.rawValue = state;
      fact.typedValue = { kind: 'payment_status', state };
    });
    const res = compareCase(makeSlots(CASE_FIXTURE_SHEET_A, doc));
    assert.equal(res.verdict, 'insufficient', `status=${state} must be insufficient`);
    assert.equal(res.canDraft, false);
    assert.ok(res.findings.some((f) => f.ruleId === 'field.status_not_completed'));
  }

  const unknownStatus = replaceFactTypedValue(CASE_FIXTURE_SHEET_B, 'payment_status', (fact) => {
    fact.rawValue = 'Submitted';
    fact.typedValue = { kind: 'payment_status', state: 'unknown' };
  });
  const unknownRes = compareCase(makeSlots(CASE_FIXTURE_SHEET_A, unknownStatus));
  assert.equal(unknownRes.verdict, 'insufficient');
  assert.ok(unknownRes.findings.some((f) => f.ruleId === 'field.status_insufficient'));
});

test('enforces unambiguous calendar dates and blocks same-day or later receipts', () => {
  // Same day (2026-12-14 == 2026-12-14) -> chronology_blocked
  const sameDay = replaceFactTypedValue(CASE_FIXTURE_SHEET_B, 'completed_date', (fact) => {
    fact.rawValue = '14 Dec 2026';
    fact.typedValue = { kind: 'date', iso: '2026-12-14' };
  });
  const sameDayRes = compareCase(makeSlots(CASE_FIXTURE_SHEET_A, sameDay));
  assert.equal(sameDayRes.verdict, 'chronology_blocked');
  assert.equal(sameDayRes.canDraft, false);
  assert.ok(sameDayRes.findings.some((f) => f.ruleId === 'field.chronology_same_or_later'));

  // Later receipt (2026-12-19 > 2026-12-14) -> chronology_blocked
  const later = replaceFactTypedValue(CASE_FIXTURE_SHEET_B, 'completed_date', (fact) => {
    fact.rawValue = '19 Dec 2026';
    fact.typedValue = { kind: 'date', iso: '2026-12-19' };
  });
  const laterRes = compareCase(makeSlots(CASE_FIXTURE_SHEET_A, later));
  assert.equal(laterRes.verdict, 'chronology_blocked');
  assert.equal(laterRes.canDraft, false);
  assert.ok(laterRes.findings.some((f) => f.ruleId === 'field.chronology_same_or_later'));

  // Ambiguous / non-ISO / invalid calendar date -> chronology_insufficient
  const invalidCalendarDate = replaceFactTypedValue(
    CASE_FIXTURE_SHEET_B,
    'completed_date',
    (fact) => {
      fact.rawValue = '30 Feb 2026';
      fact.typedValue = { kind: 'date', iso: '2026-02-30' };
    },
  );
  const invalidRes = compareCase(makeSlots(CASE_FIXTURE_SHEET_A, invalidCalendarDate));
  assert.equal(invalidRes.verdict, 'insufficient');
  assert.ok(invalidRes.findings.some((f) => f.ruleId === 'field.chronology_insufficient'));

  const ambiguousDate = replaceFactTypedValue(CASE_FIXTURE_SHEET_B, 'completed_date', (fact) => {
    fact.status = 'ambiguous';
    fact.rawValue = '08/09/2026';
    fact.typedValue = null;
    fact.anchor = null;
  });
  const ambigDateRes = compareCase(makeSlots(CASE_FIXTURE_SHEET_A, ambiguousDate));
  assert.equal(ambigDateRes.verdict, 'insufficient');
  assert.ok(ambigDateRes.findings.some((f) => f.ruleId === 'field.chronology_insufficient'));
});

/* ------------------------------------------------------------------------- */
/* 6. Unseen synthetic values (proves zero hardcoded demo values)            */
/* ------------------------------------------------------------------------- */

test('repeats core match, mismatch, invalidation, and late-response rejection with unseen synthetic values', () => {
  const opts = { buildDraft: stubBuildDraft };

  const unseenBill = makeSyntheticDocument({
    digestChar: '1',
    role: 'bill',
    issuerOrRecipient: 'Solstice Municipal Water',
    amountFormatted: '£385.50',
    currency: 'GBP',
    minorUnits: 38550,
    reference: 'SMW-004912',
    transactionId: 'BILL-77120',
    dateLabel: 'Issued',
    dateRaw: '10 Sep 2026',
    dateIso: '2026-09-10',
  });

  const unseenMatchingReceipt = makeSyntheticDocument({
    digestChar: '2',
    role: 'receipt',
    issuerOrRecipient: 'SOLSTICE MUNICIPAL WATER',
    amountFormatted: '£385.50',
    currency: 'GBP',
    minorUnits: 38550,
    reference: 'SMW-004912',
    transactionId: 'BANK-99812',
    dateLabel: 'Completed',
    dateRaw: '2 Sep 2026',
    dateIso: '2026-09-02',
    paymentStatus: { raw: 'Completed', state: 'completed' },
  });

  const unseenMismatchReceipt = makeSyntheticDocument({
    digestChar: '3',
    role: 'receipt',
    issuerOrRecipient: 'Solstice Municipal Water',
    amountFormatted: '£385.50',
    currency: 'GBP',
    minorUnits: 38550,
    reference: 'SMW-004913',
    transactionId: 'BANK-99813',
    dateLabel: 'Completed',
    dateRaw: '2 Sep 2026',
    dateIso: '2026-09-02',
    paymentStatus: { raw: 'Completed', state: 'completed' },
  });

  let state = createInitialCaseState('case-unseen');
  state = loadDocumentIntoState(state, unseenBill, opts);
  state = loadDocumentIntoState(state, unseenMatchingReceipt, opts);
  assert.equal(state.verdict, 'match_ready');
  assert.equal(state.headline, 'The details match. Was it credited?');
  assert.ok(state.draft);

  state = transitionCase(state, { type: 'APPROVE_DRAFT', approvedAt: '2026-12-17T14:00:00Z' }, opts);
  assert.equal(isApprovalValidForCase(state), true);
  const oldApproval = state.approval!;
  const matchingGen = state.slots.receipt.generation;

  // Replace with one-digit-different unseen receipt
  const replaceStart = transitionCase(
    state,
    {
      type: 'START_READ',
      role: 'receipt',
      sourceLabel: unseenMismatchReceipt.sourceLabel,
      intake: 'paper_lab',
      startedAt: '2026-12-17T14:01:00Z',
    },
    opts,
  );
  assert.equal(replaceStart.draft, null);
  assert.equal(replaceStart.approval, null);
  assert.equal(isApprovalValidForCase(replaceStart, oldApproval), false);

  const conflictState = transitionCase(
    replaceStart,
    {
      type: 'RESOLVE_READ',
      role: 'receipt',
      generation: replaceStart.slots.receipt.generation,
      document: unseenMismatchReceipt,
    },
    opts,
  );
  assert.equal(conflictState.verdict, 'conflict');
  assert.equal(conflictState.headline, 'Same amount, different reference.');
  const diff = conflictState.findings.find((f) => f.ruleId === 'field.reference_mismatch')?.diff;
  assert.deepEqual(diff, {
    billValue: 'SMW-004912',
    receiptValue: 'SMW-004913',
    diffIndices: [9],
    firstDiffIndex: 9,
  });

  // Late arrival of earlier matching receipt cannot overwrite conflict
  const ignoredLate = transitionCase(
    conflictState,
    {
      type: 'RESOLVE_READ',
      role: 'receipt',
      generation: matchingGen,
      document: unseenMatchingReceipt,
    },
    opts,
  );
  assert.strictEqual(ignoredLate, conflictState);
});
