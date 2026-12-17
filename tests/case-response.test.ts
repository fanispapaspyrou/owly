import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

import {
  buildCaseDraft,
  renderCaseDraftText,
  renderCasePrintDocument,
  sanitizeInlineText,
  sha256Hex,
  verifyExportPermission,
} from '../app/src/lib/case/response.ts';
import {
  CASE_BOTTOM_LINE,
  CASE_CONTRACT_VERSION,
} from '../app/src/lib/case/types.ts';
import type {
  CaseApprovalBinding,
  CaseClauseId,
  CaseDocument,
  CaseDraft,
  CaseFinding,
  CaseInvalidationEvent,
  CaseState,
  CaseVerdict,
} from '../app/src/lib/case/types.ts';
import { mapSpanToPhotoLines } from '../app/src/lib/photo-geometry.ts';
import type { PhotoLine } from '../app/src/lib/photo-geometry.ts';
import {
  CASE_FIXTURE_AMBIGUOUS_REF,
  CASE_FIXTURE_CONFLICTING_IDS,
  CASE_FIXTURE_REFUSED_HOSTILE,
  CASE_FIXTURE_SHEET_A,
  CASE_FIXTURE_SHEET_B,
  CASE_FIXTURE_SHEET_C,
} from './case-fixtures.ts';

const EXPECTED_TARGET_TEXT =
  'Your notice dated 14 December requests €1,240 under reference 842719. [1] ' +
  'My receipt dated 8 December shows the same amount and payment reference. [2] ' +
  'Could you confirm whether the payment was credited and what balance, if any, remains?';

function makeMatchFindings(bill: CaseDocument, receipt: CaseDocument): CaseFinding[] {
  const billRef = bill.facts.find((f) => f.field === 'payment_reference')?.id;
  const receiptRef = receipt.facts.find((f) => f.field === 'payment_reference')?.id;
  const billAmt = bill.facts.find((f) => f.field === 'amount')?.id;
  const receiptAmt = receipt.facts.find((f) => f.field === 'amount')?.id;
  const billIssuer = bill.facts.find((f) => f.field === 'issuer')?.id;
  const receiptRecipient = receipt.facts.find((f) => f.field === 'recipient')?.id;
  const receiptStatus = receipt.facts.find((f) => f.field === 'payment_status')?.id;
  const billDate = bill.facts.find((f) => f.field === 'issue_date')?.id;
  const receiptDate = receipt.facts.find((f) => f.field === 'completed_date')?.id;

  return [
    {
      ruleId: 'field.reference_match',
      outcome: 'match',
      priority: 5,
      field: 'payment_reference',
      headline: 'Payment references match',
      reason: 'Both documents print the same payment reference.',
      supportingFactIds: [billRef, receiptRef].filter((x): x is string => Boolean(x)),
      conflictingFactIds: [],
      diff: null,
    },
    {
      ruleId: 'field.amount_match',
      outcome: 'match',
      priority: 5,
      field: 'amount',
      headline: 'Amounts match',
      reason: 'Both documents print the same amount and currency.',
      supportingFactIds: [billAmt, receiptAmt].filter((x): x is string => Boolean(x)),
      conflictingFactIds: [],
      diff: null,
    },
    {
      ruleId: 'field.party_match',
      outcome: 'match',
      priority: 5,
      field: 'party',
      headline: 'Issuer and recipient match',
      reason: 'Bill issuer matches receipt recipient.',
      supportingFactIds: [billIssuer, receiptRecipient].filter((x): x is string => Boolean(x)),
      conflictingFactIds: [],
      diff: null,
    },
    {
      ruleId: 'field.status_completed',
      outcome: 'match',
      priority: 5,
      field: 'payment_status',
      headline: 'Transfer marked completed',
      reason: 'Receipt explicitly states Completed.',
      supportingFactIds: receiptStatus ? [receiptStatus] : [],
      conflictingFactIds: [],
      diff: null,
    },
    {
      ruleId: 'field.chronology_ok',
      outcome: 'match',
      priority: 5,
      field: 'chronology',
      headline: 'Receipt predates notice',
      reason: 'Receipt completed date is earlier than bill issue date.',
      supportingFactIds: [billDate, receiptDate].filter((x): x is string => Boolean(x)),
      conflictingFactIds: [],
      diff: null,
    },
  ];
}

function makeReadyCaseState(options?: {
  caseId?: string;
  revision?: number;
  bill?: CaseDocument | null;
  receipt?: CaseDocument | null;
  verdict?: CaseVerdict;
  selectedOptionalClauseIds?: CaseClauseId[];
  findings?: CaseFinding[];
  approvedAt?: string | null;
  lastInvalidation?: CaseInvalidationEvent | null;
}): CaseState {
  const bill = options?.bill !== undefined ? options.bill : CASE_FIXTURE_SHEET_A;
  const receipt = options?.receipt !== undefined ? options.receipt : CASE_FIXTURE_SHEET_B;
  const verdict = options?.verdict ?? 'match_ready';
  const selectedOptionalClauseIds = options?.selectedOptionalClauseIds ?? [];
  const findings =
    options?.findings ?? (bill && receipt ? makeMatchFindings(bill, receipt) : []);

  const baseState: CaseState = {
    contractVersion: CASE_CONTRACT_VERSION,
    caseId: options?.caseId ?? 'case-test-001',
    revision: options?.revision ?? 3,
    slots: {
      bill: {
        role: 'bill',
        generation: 1,
        status: bill ? 'ready' : 'empty',
        document: bill,
        pending: null,
        error: null,
      },
      receipt: {
        role: 'receipt',
        generation: 1,
        status: receipt ? 'ready' : 'empty',
        document: receipt,
        pending: null,
        error: null,
      },
    },
    verdict,
    headline: verdict === 'match_ready' ? 'The details match. Was it credited?' : 'Not matched',
    nextAction: verdict === 'match_ready' ? 'Review reply' : 'Inspect difference',
    findings,
    selectedOptionalClauseIds,
    draft: null,
    approval: null,
    lastInvalidation: options?.lastInvalidation ?? null,
  };

  const draft = buildCaseDraft(baseState, selectedOptionalClauseIds);
  const approval: CaseApprovalBinding | null =
    draft && options?.approvedAt
      ? {
          caseId: baseState.caseId,
          revision: baseState.revision,
          draftDigest: draft.draftDigest,
          selectedClauseIds: draft.clauses.filter((c) => c.selected).map((c) => c.id),
          documentIds: { ...draft.documentIds },
          approvedAt: options.approvedAt,
        }
      : null;

  return {
    ...baseState,
    draft,
    approval,
  };
}

function buildSyntheticDoc(spec: {
  digestSeed: string;
  role: 'bill' | 'receipt';
  sourceLabel: string;
  lines: string[];
  facts: Array<{
    field: CaseDocument['facts'][number]['field'];
    rawValue: string;
    labelQuote: string | null;
    contextQuote: string;
    typedValue: NonNullable<CaseDocument['facts'][number]['typedValue']>;
  }>;
}): CaseDocument {
  const contentDigest = createHash('sha256').update(spec.digestSeed).digest('hex');
  const id = `sha256:${contentDigest.slice(0, 16)}`;
  const text = spec.lines.join('\n');
  const photoLines: PhotoLine[] = [];
  let cursor = 0;
  for (let i = 0; i < spec.lines.length; i++) {
    const start = cursor;
    const end = start + spec.lines[i].length;
    if (spec.lines[i].trim().length > 0) {
      photoLines.push({
        start,
        end,
        rect: { x: 0.08, y: 0.08 + i * 0.06, width: 0.72, height: 0.04 },
      });
    }
    cursor = end + 1;
  }

  const facts: CaseDocument['facts'] = spec.facts.map((f, idx) => {
    const ctxStart = text.indexOf(f.contextQuote);
    assert.notEqual(ctxStart, -1, `missing context ${f.contextQuote}`);
    const ctxEnd = ctxStart + f.contextQuote.length;
    const relVal = f.contextQuote.indexOf(f.rawValue);
    assert.notEqual(relVal, -1, `missing value ${f.rawValue} in ${f.contextQuote}`);
    const valStart = ctxStart + relVal;
    const valEnd = valStart + f.rawValue.length;
    const ctxMapped = mapSpanToPhotoLines(
      { excerpt: f.contextQuote, start: ctxStart, end: ctxEnd },
      photoLines,
      text,
    );
    const valMapped = mapSpanToPhotoLines(
      { excerpt: f.rawValue, start: valStart, end: valEnd },
      photoLines,
      text,
    );
    assert.ok(ctxMapped && valMapped);
    return {
      id: `${id}:${f.field}:${idx}`,
      documentId: id,
      field: f.field,
      status: 'anchored',
      rawValue: f.rawValue,
      labelQuote: f.labelQuote,
      typedValue: f.typedValue,
      anchor: {
        valueSpan: {
          excerpt: f.rawValue,
          start: valStart,
          end: valEnd,
          bounds: valMapped.bounds,
        },
        contextSpan: {
          excerpt: f.contextQuote,
          start: ctxStart,
          end: ctxEnd,
          bounds: ctxMapped.bounds,
        },
        bounds: ctxMapped.bounds,
        lines: ctxMapped.lines,
      },
    };
  });

  return {
    id,
    contentDigest,
    role: spec.role,
    detectedRole: spec.role,
    sourceLabel: spec.sourceLabel,
    origin: { mode: 'fixture', intake: 'fixture' },
    readStatus: 'ready',
    ocr: { text, lines: photoLines, language: 'en', averageConfidence: 0.98 },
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

/* ------------------------------------------------------------------------- */
/* 1. Pure-TS SHA-256 & browser-safe static checks                           */
/* ------------------------------------------------------------------------- */

test('pure-TS sha256Hex matches node:crypto SHA-256 across empty, ASCII, multi-block, and UTF-8 inputs', () => {
  const vectors = [
    '',
    'abc',
    'a'.repeat(55),
    'a'.repeat(56),
    'a'.repeat(64),
    'a'.repeat(130),
    EXPECTED_TARGET_TEXT,
  ];
  for (const input of vectors) {
    const expected = createHash('sha256').update(input, 'utf8').digest('hex');
    assert.equal(sha256Hex(input), expected, `SHA-256 mismatch for input length ${input.length}`);
  }
});

test('response.ts is browser-safe (no Node imports) and ResponseReview.tsx avoids dangerouslySetInnerHTML', () => {
  const responseSource = readFileSync(
    resolve('app/src/lib/case/response.ts'),
    'utf8',
  );
  assert.doesNotMatch(responseSource, /from\s+['"]node:/);
  assert.doesNotMatch(responseSource, /\brequire\s*\(/);

  const componentSource = readFileSync(
    resolve('app/src/components/case/ResponseReview.tsx'),
    'utf8',
  );
  assert.doesNotMatch(componentSource, /dangerouslySetInnerHTML/);
});

/* ------------------------------------------------------------------------- */
/* 2. Exact target text on Sheet A + Sheet B                                 */
/* ------------------------------------------------------------------------- */

test('buildCaseDraft produces the exact M3 target text on Sheet A + Sheet B and omits due dates', () => {
  const state = makeReadyCaseState({ approvedAt: '2026-12-17T10:00:00Z' });
  const draft = state.draft;
  assert.ok(draft);

  assert.equal(draft.renderedText, EXPECTED_TARGET_TEXT);
  assert.equal(draft.contractVersion, CASE_CONTRACT_VERSION);
  assert.equal(draft.footerNotice, CASE_BOTTOM_LINE);
  assert.match(draft.draftDigest, /^[0-9a-f]{64}$/);
  assert.deepEqual(draft.documentIds, {
    bill: CASE_FIXTURE_SHEET_A.id,
    receipt: CASE_FIXTURE_SHEET_B.id,
  });

  // Verify clause structure & citations.
  assert.equal(draft.clauses.length, 4);
  const [billClause, receiptClause, confirmClause, optionalClause] = draft.clauses;
  assert.equal(billClause.id, 'bill_request');
  assert.equal(billClause.kind, 'factual');
  assert.equal(billClause.required, true);
  assert.equal(billClause.selected, true);
  assert.deepEqual(billClause.citationNumbers, [1]);
  assert.equal(billClause.supportingFactIds.length, 3);

  assert.equal(receiptClause.id, 'receipt_details');
  assert.equal(receiptClause.kind, 'factual');
  assert.equal(receiptClause.required, true);
  assert.equal(receiptClause.selected, true);
  assert.deepEqual(receiptClause.citationNumbers, [2]);
  assert.equal(receiptClause.supportingFactIds.length, 4);

  assert.equal(confirmClause.id, 'confirm_crediting');
  assert.equal(confirmClause.kind, 'question');
  assert.equal(confirmClause.required, true);
  assert.equal(confirmClause.selected, true);
  assert.deepEqual(confirmClause.citationNumbers, []);
  assert.deepEqual(confirmClause.supportingFactIds, []);

  assert.equal(optionalClause.id, 'request_updated_statement');
  assert.equal(optionalClause.kind, 'question');
  assert.equal(optionalClause.required, false);
  assert.equal(optionalClause.selected, false);

  // Never include due dates or distracting bank transaction IDs in draft text or source index.
  assert.equal(draft.renderedText.includes('18 Jan'), false);
  assert.equal(draft.renderedText.includes('2027'), false);
  assert.equal(draft.renderedText.includes('TXN-55820419'), false);
  assert.equal(draft.renderedText.includes('NQH-2026-99104'), false);
  for (const src of draft.sourceIndex) {
    assert.equal(src.excerpt.includes('18 Jan 2027'), false);
    assert.equal(src.excerpt.includes('Due date'), false);
  }

  // Approved draft passes verifyExportPermission.
  const check = verifyExportPermission(state);
  assert.equal(check.allowed, true);
});

/* ------------------------------------------------------------------------- */
/* 3. Unseen values, leading zeros, fractional cents, cross-year, non-EUR    */
/* ------------------------------------------------------------------------- */

test('unseen values: leading zeros, fractional cents, cross-year dates, and non-EUR currency', () => {
  const unseenBill = buildSyntheticDoc({
    digestSeed: 'unseen-bill-eur-fractional',
    role: 'bill',
    sourceLabel: 'Solstice Water Notice',
    lines: [
      'Solstice Water Utility',
      'Issued: 5 Jan 2027',
      'Due date: 2 Feb 2027',
      'Amount requested: EUR 348.75',
      'Payment reference: 00491827',
    ],
    facts: [
      {
        field: 'issuer',
        rawValue: 'Solstice Water Utility',
        labelQuote: null,
        contextQuote: 'Solstice Water Utility',
        typedValue: {
          kind: 'party',
          display: 'Solstice Water Utility',
          normalized: 'solstice water utility',
        },
      },
      {
        field: 'issue_date',
        rawValue: '5 Jan 2027',
        labelQuote: 'Issued: ',
        contextQuote: 'Issued: 5 Jan 2027',
        typedValue: { kind: 'date', iso: '2027-01-05' },
      },
      {
        field: 'due_date',
        rawValue: '2 Feb 2027',
        labelQuote: 'Due date: ',
        contextQuote: 'Due date: 2 Feb 2027',
        typedValue: { kind: 'date', iso: '2027-02-02' },
      },
      {
        field: 'amount',
        rawValue: 'EUR 348.75',
        labelQuote: 'Amount requested: ',
        contextQuote: 'Amount requested: EUR 348.75',
        typedValue: {
          kind: 'money',
          minorUnits: 34875,
          currency: 'EUR',
          formatted: '€348.75',
        },
      },
      {
        field: 'payment_reference',
        rawValue: '00491827',
        labelQuote: 'Payment reference: ',
        contextQuote: 'Payment reference: 00491827',
        typedValue: { kind: 'reference', verbatim: '00491827' },
      },
    ],
  });

  const unseenReceipt = buildSyntheticDoc({
    digestSeed: 'unseen-receipt-eur-fractional',
    role: 'receipt',
    sourceLabel: 'Credit Union Receipt',
    lines: [
      'Status: Completed',
      'Completed: 29 Dec 2026',
      'Recipient: SOLSTICE   WATER UTILITY',
      'Amount: EUR 348.75',
      'Payment reference: 00491827',
    ],
    facts: [
      {
        field: 'payment_status',
        rawValue: 'Completed',
        labelQuote: 'Status: ',
        contextQuote: 'Status: Completed',
        typedValue: { kind: 'payment_status', state: 'completed' },
      },
      {
        field: 'completed_date',
        rawValue: '29 Dec 2026',
        labelQuote: 'Completed: ',
        contextQuote: 'Completed: 29 Dec 2026',
        typedValue: { kind: 'date', iso: '2026-12-29' },
      },
      {
        field: 'recipient',
        rawValue: 'SOLSTICE   WATER UTILITY',
        labelQuote: 'Recipient: ',
        contextQuote: 'Recipient: SOLSTICE   WATER UTILITY',
        typedValue: {
          kind: 'party',
          display: 'Solstice Water Utility',
          normalized: 'solstice water utility',
        },
      },
      {
        field: 'amount',
        rawValue: 'EUR 348.75',
        labelQuote: 'Amount: ',
        contextQuote: 'Amount: EUR 348.75',
        typedValue: {
          kind: 'money',
          minorUnits: 34875,
          currency: 'EUR',
          formatted: '€348.75',
        },
      },
      {
        field: 'payment_reference',
        rawValue: '00491827',
        labelQuote: 'Payment reference: ',
        contextQuote: 'Payment reference: 00491827',
        typedValue: { kind: 'reference', verbatim: '00491827' },
      },
    ],
  });

  const state = makeReadyCaseState({
    bill: unseenBill,
    receipt: unseenReceipt,
    approvedAt: '2027-01-06T09:00:00Z',
  });
  assert.ok(state.draft);
  assert.equal(
    state.draft.renderedText,
    'Your notice dated 5 January 2027 requests €348.75 under reference 00491827. [1] ' +
      'My receipt dated 29 December 2026 shows the same amount and payment reference. [2] ' +
      'Could you confirm whether the payment was credited and what balance, if any, remains?',
  );
  assert.equal(state.draft.renderedText.includes('2 Feb'), false);
  assert.equal(verifyExportPermission(state).allowed, true);

  // Explicit non-EUR currency formatting (USD 1,240.00).
  const usdBill = buildSyntheticDoc({
    digestSeed: 'unseen-bill-usd',
    role: 'bill',
    sourceLabel: 'Metro Power Bill',
    lines: [
      'Metro Power Co',
      'Issued: 14 Dec 2026',
      'Amount: USD 1,240.00',
      'Payment reference: MP-7712',
    ],
    facts: [
      {
        field: 'issuer',
        rawValue: 'Metro Power Co',
        labelQuote: null,
        contextQuote: 'Metro Power Co',
        typedValue: { kind: 'party', display: 'Metro Power Co', normalized: 'metro power co' },
      },
      {
        field: 'issue_date',
        rawValue: '14 Dec 2026',
        labelQuote: 'Issued: ',
        contextQuote: 'Issued: 14 Dec 2026',
        typedValue: { kind: 'date', iso: '2026-12-14' },
      },
      {
        field: 'amount',
        rawValue: 'USD 1,240.00',
        labelQuote: 'Amount: ',
        contextQuote: 'Amount: USD 1,240.00',
        typedValue: { kind: 'money', minorUnits: 124000, currency: 'USD', formatted: 'USD 1,240.00' },
      },
      {
        field: 'payment_reference',
        rawValue: 'MP-7712',
        labelQuote: 'Payment reference: ',
        contextQuote: 'Payment reference: MP-7712',
        typedValue: { kind: 'reference', verbatim: 'MP-7712' },
      },
    ],
  });
  const usdReceipt = buildSyntheticDoc({
    digestSeed: 'unseen-receipt-usd',
    role: 'receipt',
    sourceLabel: 'Bank Receipt',
    lines: [
      'Status: Completed',
      'Completed: 8 Dec 2026',
      'Recipient: Metro Power Co',
      'Amount: USD 1,240.00',
      'Payment reference: MP-7712',
    ],
    facts: [
      {
        field: 'payment_status',
        rawValue: 'Completed',
        labelQuote: 'Status: ',
        contextQuote: 'Status: Completed',
        typedValue: { kind: 'payment_status', state: 'completed' },
      },
      {
        field: 'completed_date',
        rawValue: '8 Dec 2026',
        labelQuote: 'Completed: ',
        contextQuote: 'Completed: 8 Dec 2026',
        typedValue: { kind: 'date', iso: '2026-12-08' },
      },
      {
        field: 'recipient',
        rawValue: 'Metro Power Co',
        labelQuote: 'Recipient: ',
        contextQuote: 'Recipient: Metro Power Co',
        typedValue: { kind: 'party', display: 'Metro Power Co', normalized: 'metro power co' },
      },
      {
        field: 'amount',
        rawValue: 'USD 1,240.00',
        labelQuote: 'Amount: ',
        contextQuote: 'Amount: USD 1,240.00',
        typedValue: { kind: 'money', minorUnits: 124000, currency: 'USD', formatted: 'USD 1,240.00' },
      },
      {
        field: 'payment_reference',
        rawValue: 'MP-7712',
        labelQuote: 'Payment reference: ',
        contextQuote: 'Payment reference: MP-7712',
        typedValue: { kind: 'reference', verbatim: 'MP-7712' },
      },
    ],
  });

  const usdState = makeReadyCaseState({ bill: usdBill, receipt: usdReceipt });
  assert.ok(usdState.draft);
  assert.match(usdState.draft.renderedText, /requests USD 1,240\.00 under reference MP-7712/);
});

/* ------------------------------------------------------------------------- */
/* 4. Optional clause toggle changes digest & invalidates prior approval     */
/* ------------------------------------------------------------------------- */

test('toggling request_updated_statement adds the question, changes digest, and invalidates prior approval', () => {
  const original = makeReadyCaseState({
    revision: 3,
    selectedOptionalClauseIds: [],
    approvedAt: '2026-12-17T10:00:00Z',
  });
  assert.ok(original.draft && original.approval);
  assert.equal(verifyExportPermission(original).allowed, true);

  // Toggle optional clause on: revision increments and approval is revoked.
  const toggled = makeReadyCaseState({
    revision: 4,
    selectedOptionalClauseIds: ['request_updated_statement'],
    approvedAt: null,
  });
  assert.ok(toggled.draft);
  assert.equal(
    toggled.draft.renderedText,
    `${EXPECTED_TARGET_TEXT} Could you also send an updated statement confirming the current account balance?`,
  );
  assert.notEqual(toggled.draft.draftDigest, original.draft.draftDigest);

  // Without fresh approval, export is blocked.
  const unapprovedCheck = verifyExportPermission(toggled);
  assert.equal(unapprovedCheck.allowed, false);
  assert.equal(unapprovedCheck.reason, 'approval_missing');

  // Replaying prior approval fails due to stale revision.
  const replayedCheck = verifyExportPermission(toggled, toggled.draft, original.approval);
  assert.equal(replayedCheck.allowed, false);
  assert.equal(replayedCheck.reason, 'revision_stale');

  // Even if an attacker forged the same revision on the old approval, clauses_changed catches it.
  const forgedSameRevApproval: CaseApprovalBinding = {
    ...original.approval,
    revision: toggled.revision,
  };
  const clauseMismatchCheck = verifyExportPermission(toggled, toggled.draft, forgedSameRevApproval);
  assert.equal(clauseMismatchCheck.allowed, false);
  assert.equal(clauseMismatchCheck.reason, 'clauses_changed');

  // Fresh approval on the updated draft succeeds.
  const reapproved = makeReadyCaseState({
    revision: 4,
    selectedOptionalClauseIds: ['request_updated_statement'],
    approvedAt: '2026-12-17T10:05:00Z',
  });
  assert.equal(verifyExportPermission(reapproved).allowed, true);
});

/* ------------------------------------------------------------------------- */
/* 5. M3 Gate attacks: inject "I paid in full", alter amount, delete receipt,*/
/*    replace with Sheet C, replay old approval, drop supporting facts       */
/* ------------------------------------------------------------------------- */

test('M3 gate: injecting "I paid in full" into renderedText or clause text fails before export', () => {
  const state = makeReadyCaseState({ approvedAt: '2026-12-17T10:00:00Z' });
  assert.ok(state.draft && state.approval);

  // Tamper renderedText directly.
  const tamperedRendered: CaseDraft = {
    ...state.draft,
    renderedText: `${state.draft.renderedText} I paid in full.`,
  };
  const check1 = verifyExportPermission(state, tamperedRendered, state.approval);
  assert.equal(check1.allowed, false);
  assert.equal(check1.reason, 'draft_digest_mismatch');

  // Tamper a clause text AND forge matching digest on both draft and approval.
  const forgedDigest = sha256Hex('forged-i-paid-in-full');
  const tamperedClauseDraft: CaseDraft = {
    ...state.draft,
    draftDigest: forgedDigest,
    renderedText: state.draft.renderedText.replace(
      'Could you confirm whether the payment was credited and what balance, if any, remains?',
      'I paid in full.',
    ),
    clauses: state.draft.clauses.map((c) =>
      c.id === 'confirm_crediting' ? { ...c, text: 'I paid in full.' } : c,
    ),
  };
  const forgedApproval: CaseApprovalBinding = {
    ...state.approval,
    draftDigest: forgedDigest,
  };
  const check2 = verifyExportPermission(state, tamperedClauseDraft, forgedApproval);
  assert.equal(check2.allowed, false);
  assert.equal(check2.reason, 'draft_digest_mismatch');
});

test('M3 gate: changing the amount in the draft fails before export even with forged digest', () => {
  const state = makeReadyCaseState({ approvedAt: '2026-12-17T10:00:00Z' });
  assert.ok(state.draft && state.approval);

  const forgedDigest = sha256Hex('forged-amount-change');
  const alteredAmountDraft: CaseDraft = {
    ...state.draft,
    draftDigest: forgedDigest,
    renderedText: state.draft.renderedText.replace('€1,240', '€2,400'),
    clauses: state.draft.clauses.map((c) =>
      c.id === 'bill_request' ? { ...c, text: c.text.replace('€1,240', '€2,400') } : c,
    ),
  };
  const forgedApproval: CaseApprovalBinding = {
    ...state.approval,
    draftDigest: forgedDigest,
  };

  const check = verifyExportPermission(state, alteredAmountDraft, forgedApproval);
  assert.equal(check.allowed, false);
  assert.equal(check.reason, 'draft_digest_mismatch');
});

test('M3 gate: deleting the receipt blocks export immediately', () => {
  const approved = makeReadyCaseState({ approvedAt: '2026-12-17T10:00:00Z' });
  assert.ok(approved.draft && approved.approval);

  // Normal state after receipt deletion: verdict becomes needs_documents.
  const deletedReceiptState = makeReadyCaseState({
    revision: 4,
    bill: CASE_FIXTURE_SHEET_A,
    receipt: null,
    verdict: 'needs_documents',
  });
  const checkNormal = verifyExportPermission(
    deletedReceiptState,
    approved.draft,
    approved.approval,
  );
  assert.equal(checkNormal.allowed, false);
  assert.equal(checkNormal.reason, 'verdict_not_ready');

  // Even if verdict were erroneously left 'match_ready' with same revision while receipt is deleted:
  const inconsistentDeletedState: CaseState = {
    ...approved,
    slots: {
      ...approved.slots,
      receipt: {
        ...approved.slots.receipt,
        status: 'empty',
        document: null,
      },
    },
  };
  const checkInconsistent = verifyExportPermission(inconsistentDeletedState);
  assert.equal(checkInconsistent.allowed, false);
  assert.equal(checkInconsistent.reason, 'documents_changed');
});

test('M3 gate: replacing Sheet B with Sheet C (842718) withdraws draft and blocks export', () => {
  const approvedAB = makeReadyCaseState({
    revision: 3,
    bill: CASE_FIXTURE_SHEET_A,
    receipt: CASE_FIXTURE_SHEET_B,
    approvedAt: '2026-12-17T10:00:00Z',
  });
  assert.ok(approvedAB.draft && approvedAB.approval);

  // Even if verdict were forced to 'match_ready', buildCaseDraft rejects 842719 vs 842718.
  const stateACForced = makeReadyCaseState({
    revision: 4,
    bill: CASE_FIXTURE_SHEET_A,
    receipt: CASE_FIXTURE_SHEET_C,
    verdict: 'match_ready',
  });
  assert.equal(stateACForced.draft, null);

  // Replaying AB's draft & approval against AC state fails.
  const stateACConflict = makeReadyCaseState({
    revision: 4,
    bill: CASE_FIXTURE_SHEET_A,
    receipt: CASE_FIXTURE_SHEET_C,
    verdict: 'conflict',
  });
  const replayCheck = verifyExportPermission(stateACConflict, approvedAB.draft, approvedAB.approval);
  assert.equal(replayCheck.allowed, false);
  assert.equal(replayCheck.reason, 'verdict_not_ready');
});

test('M3 gate: replaying an old approval from an earlier revision or another case fails', () => {
  const rev3 = makeReadyCaseState({
    caseId: 'case-alpha',
    revision: 3,
    approvedAt: '2026-12-17T10:00:00Z',
  });
  assert.ok(rev3.approval);

  // After B -> C -> B restore, revision is now 5 and approval is null.
  const rev5Restored = makeReadyCaseState({
    caseId: 'case-alpha',
    revision: 5,
    approvedAt: null,
  });
  assert.ok(rev5Restored.draft);

  const staleReplay = verifyExportPermission(rev5Restored, rev5Restored.draft, rev3.approval);
  assert.equal(staleReplay.allowed, false);
  assert.equal(staleReplay.reason, 'revision_stale');

  // Replaying an approval from a different caseId fails with case_id_mismatch.
  const otherCase = makeReadyCaseState({
    caseId: 'case-beta',
    revision: 3,
    approvedAt: null,
  });
  const crossCaseReplay = verifyExportPermission(otherCase, otherCase.draft, rev3.approval);
  assert.equal(crossCaseReplay.allowed, false);
  assert.equal(crossCaseReplay.reason, 'case_id_mismatch');
});

test('M3 gate: factual clause missing or unanchored supportingFactIds fails with unsupported_factual_clause', () => {
  const state = makeReadyCaseState({ approvedAt: '2026-12-17T10:00:00Z' });
  assert.ok(state.draft && state.approval);

  const unsupportedEmpty: CaseDraft = {
    ...state.draft,
    clauses: state.draft.clauses.map((c) =>
      c.id === 'bill_request' ? { ...c, supportingFactIds: [] } : c,
    ),
  };
  const checkEmpty = verifyExportPermission(state, unsupportedEmpty, state.approval);
  assert.equal(checkEmpty.allowed, false);
  assert.equal(checkEmpty.reason, 'unsupported_factual_clause');

  const unsupportedBogusId: CaseDraft = {
    ...state.draft,
    clauses: state.draft.clauses.map((c) =>
      c.id === 'receipt_details' ? { ...c, supportingFactIds: ['sha256:nonexistent:amount:0'] } : c,
    ),
  };
  const checkBogus = verifyExportPermission(state, unsupportedBogusId, state.approval);
  assert.equal(checkBogus.allowed, false);
  assert.equal(checkBogus.reason, 'unsupported_factual_clause');
});

/* ------------------------------------------------------------------------- */
/* 6. Strict eligibility rejections in buildCaseDraft                        */
/* ------------------------------------------------------------------------- */

test('buildCaseDraft rejects hostile, conflicting, ambiguous, duplicate-bytes, non-completed, and same-day/later receipts', () => {
  // Refused hostile page
  assert.equal(
    makeReadyCaseState({ bill: CASE_FIXTURE_SHEET_A, receipt: CASE_FIXTURE_REFUSED_HOSTILE }).draft,
    null,
  );
  // Conflicting IDs within page
  assert.equal(
    makeReadyCaseState({ bill: CASE_FIXTURE_SHEET_A, receipt: CASE_FIXTURE_CONFLICTING_IDS }).draft,
    null,
  );
  // Ambiguous reference
  assert.equal(
    makeReadyCaseState({ bill: CASE_FIXTURE_SHEET_A, receipt: CASE_FIXTURE_AMBIGUOUS_REF }).draft,
    null,
  );
  // Identical contentDigest on bill and receipt
  const clonedDigestReceipt: CaseDocument = {
    ...CASE_FIXTURE_SHEET_B,
    contentDigest: CASE_FIXTURE_SHEET_A.contentDigest,
  };
  assert.equal(
    makeReadyCaseState({ bill: CASE_FIXTURE_SHEET_A, receipt: clonedDigestReceipt }).draft,
    null,
  );
  // Pending payment status
  const pendingReceipt: CaseDocument = {
    ...CASE_FIXTURE_SHEET_B,
    facts: CASE_FIXTURE_SHEET_B.facts.map((f) =>
      f.field === 'payment_status'
        ? { ...f, typedValue: { kind: 'payment_status', state: 'pending' } }
        : f,
    ),
  };
  assert.equal(
    makeReadyCaseState({ bill: CASE_FIXTURE_SHEET_A, receipt: pendingReceipt }).draft,
    null,
  );
  // Same-day receipt (2026-12-14 == 2026-12-14)
  const sameDayReceipt: CaseDocument = {
    ...CASE_FIXTURE_SHEET_B,
    facts: CASE_FIXTURE_SHEET_B.facts.map((f) =>
      f.field === 'completed_date' ? { ...f, typedValue: { kind: 'date', iso: '2026-12-14' } } : f,
    ),
  };
  assert.equal(
    makeReadyCaseState({ bill: CASE_FIXTURE_SHEET_A, receipt: sameDayReceipt }).draft,
    null,
  );
  // Non-match finding in state.findings
  const blockedFinding: CaseFinding = {
    ruleId: 'field.reference_mismatch',
    outcome: 'conflict',
    priority: 2,
    field: 'payment_reference',
    headline: 'Mismatch',
    reason: 'Mismatch',
    supportingFactIds: [],
    conflictingFactIds: [],
    diff: null,
  };
  assert.equal(
    makeReadyCaseState({
      bill: CASE_FIXTURE_SHEET_A,
      receipt: CASE_FIXTURE_SHEET_B,
      findings: [blockedFinding],
    }).draft,
    null,
  );
});

/* ------------------------------------------------------------------------- */
/* 7. Renderers (plain text & print model)                                   */
/* ------------------------------------------------------------------------- */

test('renderCaseDraftText and renderCasePrintDocument include source index, attachment checklist, bottom line, and omit due dates/contacts', () => {
  const state = makeReadyCaseState({ approvedAt: '2026-12-17T10:00:00Z' });
  assert.ok(state.draft);

  const plainText = renderCaseDraftText(state.draft);
  assert.ok(plainText.includes(EXPECTED_TARGET_TEXT));
  assert.ok(plainText.includes('Sources cited:'));
  assert.ok(plainText.includes('[1]'));
  assert.ok(plainText.includes('[2]'));
  assert.ok(plainText.includes('Optional attachments to include yourself'));
  assert.ok(plainText.includes(CASE_BOTTOM_LINE));
  assert.ok(plainText.includes('never attaches or sends files automatically'));
  assert.equal(plainText.includes('18 Jan 2027'), false);
  assert.equal(plainText.includes('2027-01-18'), false);
  assert.equal(plainText.includes('@'), false, 'must not contain unverified email addresses');
  assert.equal(/\bTo:\s/i.test(plainText), false, 'must not pre-address reply to an unverified contact');

  const printModel = renderCasePrintDocument(state.draft);
  assert.equal(printModel.bodyText, EXPECTED_TARGET_TEXT);
  assert.equal(printModel.sourceIndex.length, 2);
  assert.equal(printModel.attachmentChecklist.length, 2);
  assert.equal(printModel.footerNotice, CASE_BOTTOM_LINE);
  assert.equal(printModel.revision, state.revision);
  assert.equal(printModel.draftDigest, state.draft.draftDigest);
  assert.equal(JSON.stringify(printModel).includes('18 Jan 2027'), false);
});

/* ------------------------------------------------------------------------- */
/* 8. Escaping control characters, newlines, bidi overrides, and markup      */
/* ------------------------------------------------------------------------- */

test('control characters, newlines, bidi overrides, and angle brackets in labels/parties are sanitized cleanly', () => {
  assert.equal(
    sanitizeInlineText('North Quay\r\nHousing\t\u0000\u202E<script>alert(1)</script>'),
    'North Quay Housing scriptalert(1)/script',
  );

  const dirtyBill: CaseDocument = {
    ...CASE_FIXTURE_SHEET_A,
    sourceLabel: 'Bill\r\nInjected line\u0007<b>bold</b>',
    facts: CASE_FIXTURE_SHEET_A.facts.map((f) =>
      f.field === 'issuer' && f.typedValue?.kind === 'party'
        ? {
            ...f,
            typedValue: {
              ...f.typedValue,
              display: 'North Quay\nHousing\u202E<img src=x>',
            },
          }
        : f,
    ),
  };

  const state = makeReadyCaseState({ bill: dirtyBill, receipt: CASE_FIXTURE_SHEET_B });
  assert.ok(state.draft);

  // Rendered text, source index labels/excerpts, and print output must have zero control chars or angle brackets.
  const checkCleanInline = (s: string, fieldName: string) => {
    assert.doesNotMatch(s, /[\r\n\u0000-\u001F\u007F-\u009F\u202A-\u202E<>]/, `${fieldName} leaked unsafe chars`);
  };
  checkCleanInline(state.draft.renderedText, 'renderedText');
  for (const entry of state.draft.sourceIndex) {
    checkCleanInline(entry.label, 'sourceIndex.label');
    checkCleanInline(entry.excerpt, 'sourceIndex.excerpt');
  }
  const printModel = renderCasePrintDocument(state.draft);
  checkCleanInline(printModel.bodyText, 'printModel.bodyText');
  for (const entry of printModel.sourceIndex) {
    checkCleanInline(entry.label, 'printModel.sourceIndex.label');
  }
});

/* ------------------------------------------------------------------------- */
/* 9. SSR verification of ResponseReview.tsx (zero stale draft / print DOM)  */
/* ------------------------------------------------------------------------- */

async function loadResponseReviewForSsr() {
  const tsMod = await import('../app/node_modules/typescript/lib/typescript.js');
  const ts = tsMod.default;
  const reactMod = await import('../app/node_modules/react/index.js');
  const React = reactMod.default;
  const reactDomServer = await import('../app/node_modules/react-dom/server.node.js');

  const tmpDir = mkdtempSync(join(tmpdir(), 'plainpaper-m3-ssr-'));

  const reactUrl = pathToFileURL(resolve('app/node_modules/react/index.js')).href;
  const jsxRuntimeUrl = pathToFileURL(resolve('app/node_modules/react/jsx-runtime.js')).href;
  const responseUrl = pathToFileURL(resolve('app/src/lib/case/response.ts')).href;
  const typesUrl = pathToFileURL(resolve('app/src/lib/case/types.ts')).href;

  const rewriteImports = (jsCode: string, iconsFileUrl?: string): string => {
    let out = jsCode
      .replaceAll('from "react/jsx-runtime"', `from ${JSON.stringify(jsxRuntimeUrl)}`)
      .replaceAll("from 'react/jsx-runtime'", `from ${JSON.stringify(jsxRuntimeUrl)}`)
      .replaceAll('from "react"', `from ${JSON.stringify(reactUrl)}`)
      .replaceAll("from 'react'", `from ${JSON.stringify(reactUrl)}`)
      .replaceAll('from "../../lib/case/response.ts"', `from ${JSON.stringify(responseUrl)}`)
      .replaceAll("from '../../lib/case/response.ts'", `from ${JSON.stringify(responseUrl)}`)
      .replaceAll('from "../../lib/case/types.ts"', `from ${JSON.stringify(typesUrl)}`)
      .replaceAll("from '../../lib/case/types.ts'", `from ${JSON.stringify(typesUrl)}`);
    if (iconsFileUrl) {
      out = out
        .replaceAll('from "../icons.tsx"', `from ${JSON.stringify(iconsFileUrl)}`)
        .replaceAll("from '../icons.tsx'", `from ${JSON.stringify(iconsFileUrl)}`);
    }
    return out;
  };

  const compilerOptions = {
    module: ts.ModuleKind.ESNext,
    target: ts.ScriptTarget.ES2022,
    jsx: ts.JsxEmit.ReactJSX,
  };

  const iconsSrc = readFileSync(resolve('app/src/components/icons.tsx'), 'utf8');
  const iconsJs = rewriteImports(ts.transpileModule(iconsSrc, { compilerOptions }).outputText);
  const iconsPath = join(tmpDir, 'icons.mjs');
  writeFileSync(iconsPath, iconsJs, 'utf8');

  const reviewSrc = readFileSync(
    resolve('app/src/components/case/ResponseReview.tsx'),
    'utf8',
  );
  const reviewJs = rewriteImports(
    ts.transpileModule(reviewSrc, { compilerOptions }).outputText,
    pathToFileURL(iconsPath).href,
  );
  const reviewPath = join(tmpDir, 'ResponseReview.mjs');
  writeFileSync(reviewPath, reviewJs, 'utf8');

  const reviewMod = await import(pathToFileURL(reviewPath).href);
  return {
    React,
    renderToStaticMarkup: reactDomServer.renderToStaticMarkup as (el: unknown) => string,
    ResponseReview: reviewMod.ResponseReview as (props: Record<string, unknown>) => unknown,
    cleanup: () => rmSync(tmpDir, { recursive: true, force: true }),
  };
}

test('ResponseReview SSR: renders no stale draft or print sheet on invalidation, disables export until approved, and mounts print sheet only when approved', async () => {
  const ssr = await loadResponseReviewForSsr();
  const noopCallbacks = {
    onSelectFact: () => {},
    onToggleOptionalClause: () => {},
    onApproveDraft: () => {},
    onRevokeApproval: () => {},
    onCopyDraft: async () => true,
    onPrintDraft: () => true,
  };

  try {
    // 1. Ready but unapproved: shows draft & citations, disables copy/print, NO print sheet in DOM.
    const unapprovedState = makeReadyCaseState({ approvedAt: null });
    const unapprovedHtml = ssr.renderToStaticMarkup(
      ssr.React.createElement(ssr.ResponseReview, {
        state: unapprovedState,
        ...noopCallbacks,
      }),
    );
    assert.ok(unapprovedHtml.includes('data-draft-ready="true"'));
    assert.ok(unapprovedHtml.includes('data-export-allowed="false"'));
    assert.ok(unapprovedHtml.includes('Your notice dated 14 December requests €1,240 under reference 842719.'));
    assert.ok(unapprovedHtml.includes('>[1]</button>'));
    assert.ok(unapprovedHtml.includes('>[2]</button>'));
    assert.ok(unapprovedHtml.includes(CASE_BOTTOM_LINE));
    assert.ok(unapprovedHtml.includes('aria-live="polite"'));
    assert.equal(unapprovedHtml.includes('case-print-sheet'), false, 'print sheet must not mount before approval');
    assert.match(unapprovedHtml, /<button[^>]*disabled=""[^>]*>[\s\S]*Copy reply/);
    assert.match(unapprovedHtml, /<button[^>]*disabled=""[^>]*>[\s\S]*Print \/ Save PDF/);

    // 2. Ready and approved: enables export buttons and mounts print sheet.
    const approvedState = makeReadyCaseState({ approvedAt: '2026-12-17T10:00:00Z' });
    const approvedHtml = ssr.renderToStaticMarkup(
      ssr.React.createElement(ssr.ResponseReview, {
        state: approvedState,
        ...noopCallbacks,
      }),
    );
    assert.ok(approvedHtml.includes('data-export-allowed="true"'));
    assert.ok(approvedHtml.includes('class="case-print-sheet"'));
    assert.ok(approvedHtml.includes(EXPECTED_TARGET_TEXT));
    assert.equal(approvedHtml.includes('disabled=""'), false, 'export buttons must be enabled once approved');

    // 3. Conflict / replaced with Sheet C (even if a buggy caller left stale draft on state!):
    const staleConflictState: CaseState = {
      ...makeReadyCaseState({
        revision: 4,
        bill: CASE_FIXTURE_SHEET_A,
        receipt: CASE_FIXTURE_SHEET_C,
        verdict: 'conflict',
        lastInvalidation: {
          trigger: 'evidence_changed',
          role: 'receipt',
          previousRevision: 3,
          newRevision: 4,
          revokedDraft: true,
          revokedApproval: true,
          announcement: 'Previous draft and approval were withdrawn because the receipt changed.',
        },
      }),
      // Deliberately inject stale draft to prove ResponseReview never leaks it into the DOM.
      draft: approvedState.draft,
    };
    const conflictHtml = ssr.renderToStaticMarkup(
      ssr.React.createElement(ssr.ResponseReview, {
        state: staleConflictState,
        ...noopCallbacks,
      }),
    );
    assert.ok(conflictHtml.includes('data-draft-ready="false"'));
    assert.ok(conflictHtml.includes('Previous draft and approval were withdrawn because the receipt changed.'));
    assert.ok(conflictHtml.includes(CASE_BOTTOM_LINE));
    assert.equal(conflictHtml.includes('Your notice dated'), false, 'stale draft prose must not appear in DOM');
    assert.equal(conflictHtml.includes('842719'), false, 'stale reference must not appear in DOM');
    assert.equal(conflictHtml.includes('case-print-sheet'), false, 'print sheet must be removed on invalidation');
    assert.equal(conflictHtml.includes('Copy reply'), false, 'copy control must be absent when unavailable');
    assert.equal(conflictHtml.includes('Print / Save PDF'), false, 'print control must be absent when unavailable');

    // 4. Null draft / needs_documents state: no stale draft, no print sheet.
    const emptyState = makeReadyCaseState({
      bill: CASE_FIXTURE_SHEET_A,
      receipt: null,
      verdict: 'needs_documents',
    });
    const emptyHtml = ssr.renderToStaticMarkup(
      ssr.React.createElement(ssr.ResponseReview, {
        state: emptyState,
        ...noopCallbacks,
      }),
    );
    assert.ok(emptyHtml.includes('data-draft-ready="false"'));
    assert.equal(emptyHtml.includes('case-print-sheet'), false);
    assert.equal(emptyHtml.includes('Your notice dated'), false);
  } finally {
    ssr.cleanup();
  }
});
