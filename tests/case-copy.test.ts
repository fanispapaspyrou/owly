import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CASE_COPY_LOCALES,
  CASE_STATUS_PILL_COPY,
  formatCandidateStatusPill,
  formatCaseVerdictCopy,
  formatRevocationAnnouncement,
} from '../app/src/lib/case/copy.ts';
import { compareCase, computeValueDiff } from '../app/src/lib/case/compare.ts';
import {
  CASE_BOTTOM_LINE,
  CASE_COPY_LANGUAGES,
  CASE_FINDING_RULE_IDS,
  CASE_VERDICTS,
} from '../app/src/lib/case/types.ts';
import type {
  CaseCandidateStatusKey,
  CaseComparisonResult,
  CaseCopyLanguage,
  CaseDocument,
  CaseFinding,
  CaseFindingRuleId,
  CaseState,
  CaseVerdict,
} from '../app/src/lib/case/types.ts';
import {
  CASE_FIXTURE_SHEET_A,
  CASE_FIXTURE_SHEET_B,
  CASE_FIXTURE_TRIAGE_CROPPED_D,
  CASE_FIXTURE_TRIAGE_WRONG_FIELD_C,
} from './case-fixtures.ts';

const ALL_CANDIDATE_STATUS_KEYS: readonly CaseCandidateStatusKey[] = [
  'match_ready',
  'conflict',
  'insufficient',
  'chronology_blocked',
  'blocked',
  'reading',
  'failed',
  'needs_documents',
];

function makeFinding(
  ruleId: CaseFindingRuleId,
  overrides: Partial<CaseFinding> = {},
): CaseFinding {
  const defaultsByRule: Record<CaseFindingRuleId, CaseFinding> = {
    'documents.missing': {
      ruleId: 'documents.missing',
      outcome: 'insufficient',
      priority: 3,
      field: 'document',
      headline: 'Add a receipt to compare.',
      reason: 'The bill has been read. Add a payment receipt to compare the printed details.',
      supportingFactIds: [],
      conflictingFactIds: [],
      diff: null,
    },
    'document.pending': {
      ruleId: 'document.pending',
      outcome: 'blocked',
      priority: 1,
      field: 'document',
      headline: 'Reading the receipt.',
      reason: 'Owly is still reading the receipt. Comparison and drafting stay disabled until reading finishes.',
      supportingFactIds: [],
      conflictingFactIds: [],
      diff: null,
    },
    'document.failed': {
      ruleId: 'document.failed',
      outcome: 'blocked',
      priority: 1,
      field: 'document',
      headline: 'Could not read the receipt.',
      reason: 'receipt: blurry image. Retry or replace the failed image.',
      supportingFactIds: [],
      conflictingFactIds: [],
      diff: null,
    },
    'document.hostile': {
      ruleId: 'document.hostile',
      outcome: 'blocked',
      priority: 1,
      field: 'document',
      headline: 'Document blocked due to embedded instructions.',
      reason: 'Owly detected text addressed to an AI system in the receipt and refused to trust its fields.',
      supportingFactIds: [],
      conflictingFactIds: [],
      diff: null,
    },
    'document.wrong_role': {
      ruleId: 'document.wrong_role',
      outcome: 'blocked',
      priority: 1,
      field: 'document',
      headline: 'Document is in the wrong slot.',
      reason: 'the receipt slot contains a document detected as "bill". Place the bill and the receipt in their matching slots.',
      supportingFactIds: [],
      conflictingFactIds: [],
      diff: null,
    },
    'document.duplicate_bytes': {
      ruleId: 'document.duplicate_bytes',
      outcome: 'blocked',
      priority: 1,
      field: 'document',
      headline: 'The exact same image is in both slots.',
      reason: 'Both slots contain identical image bytes. One document cannot serve as both the bill and the receipt.',
      supportingFactIds: [],
      conflictingFactIds: [],
      diff: null,
    },
    'document.internal_contradiction': {
      ruleId: 'document.internal_contradiction',
      outcome: 'blocked',
      priority: 1,
      field: 'document',
      headline: 'Conflicting details on the same page.',
      reason: 'Owly found contradictory values printed within the bill and blocked drafting.',
      supportingFactIds: [],
      conflictingFactIds: ['bill-amt-1', 'bill-amt-2'],
      diff: null,
    },
    'field.reference_match': {
      ruleId: 'field.reference_match',
      outcome: 'match',
      priority: 5,
      field: 'payment_reference',
      headline: 'Payment references match.',
      reason: 'Both documents print the exact payment reference 007582.',
      supportingFactIds: ['bill-ref', 'rcpt-ref'],
      conflictingFactIds: [],
      diff: null,
    },
    'field.reference_mismatch': {
      ruleId: 'field.reference_mismatch',
      outcome: 'conflict',
      priority: 2,
      field: 'payment_reference',
      headline: 'Different payment reference.',
      reason: 'The bill prints payment reference 007582, while the receipt prints 007589. They first differ at character 6.',
      supportingFactIds: [],
      conflictingFactIds: ['bill-ref', 'rcpt-ref'],
      diff: computeValueDiff('007582', '007589'),
    },
    'field.reference_insufficient': {
      ruleId: 'field.reference_insufficient',
      outcome: 'insufficient',
      priority: 3,
      field: 'payment_reference',
      headline: 'Retake the receipt with the reference visible.',
      reason: 'The receipt does not show a readable payment reference. Owly treats an unclear reference as insufficient evidence, not a mismatch.',
      supportingFactIds: ['bill-ref'],
      conflictingFactIds: [],
      diff: null,
    },
    'field.amount_match': {
      ruleId: 'field.amount_match',
      outcome: 'match',
      priority: 5,
      field: 'amount',
      headline: 'Amounts match.',
      reason: 'Both documents show €1,240.00 (EUR).',
      supportingFactIds: ['bill-amt', 'rcpt-amt'],
      conflictingFactIds: [],
      diff: null,
    },
    'field.amount_mismatch': {
      ruleId: 'field.amount_mismatch',
      outcome: 'conflict',
      priority: 2,
      field: 'amount',
      headline: 'Different amount.',
      reason: 'The bill requests €1,240.00, while the receipt shows €1,140.00.',
      supportingFactIds: [],
      conflictingFactIds: ['bill-amt', 'rcpt-amt'],
      diff: computeValueDiff('€1,240.00', '€1,140.00'),
    },
    'field.currency_mismatch': {
      ruleId: 'field.currency_mismatch',
      outcome: 'conflict',
      priority: 2,
      field: 'amount',
      headline: 'Different currency.',
      reason: 'The bill is in EUR (€1,240.00), while the receipt is in USD ($1,240.00).',
      supportingFactIds: [],
      conflictingFactIds: ['bill-amt', 'rcpt-amt'],
      diff: computeValueDiff('€1,240.00', '$1,240.00'),
    },
    'field.amount_insufficient': {
      ruleId: 'field.amount_insufficient',
      outcome: 'insufficient',
      priority: 3,
      field: 'amount',
      headline: 'Amount or currency is unclear.',
      reason: 'The receipt does not show a readable amount and currency. Both documents need a clear amount with an explicit currency.',
      supportingFactIds: ['bill-amt'],
      conflictingFactIds: [],
      diff: null,
    },
    'field.party_match': {
      ruleId: 'field.party_match',
      outcome: 'match',
      priority: 5,
      field: 'party',
      headline: 'Issuer and recipient match.',
      reason: 'The bill issuer (Northstar Municipal Water) matches the receipt recipient (Northstar Municipal Water).',
      supportingFactIds: ['bill-issuer', 'rcpt-recipient'],
      conflictingFactIds: [],
      diff: null,
    },
    'field.party_mismatch': {
      ruleId: 'field.party_mismatch',
      outcome: 'conflict',
      priority: 2,
      field: 'party',
      headline: 'Different recipient.',
      reason: 'The bill names issuer "Northstar Municipal Water", while the receipt names recipient "Harbor Electric Utility".',
      supportingFactIds: [],
      conflictingFactIds: ['bill-issuer', 'rcpt-recipient'],
      diff: computeValueDiff('Northstar Municipal Water', 'Harbor Electric Utility'),
    },
    'field.party_insufficient': {
      ruleId: 'field.party_insufficient',
      outcome: 'insufficient',
      priority: 3,
      field: 'party',
      headline: 'Issuer or recipient is unclear.',
      reason: 'The receipt does not show a readable recipient name. Both names must be printed clearly to compare them.',
      supportingFactIds: ['bill-issuer'],
      conflictingFactIds: [],
      diff: null,
    },
    'field.status_completed': {
      ruleId: 'field.status_completed',
      outcome: 'match',
      priority: 5,
      field: 'payment_status',
      headline: 'Receipt marks transfer completed.',
      reason: 'The receipt prints payment status "COMPLETED".',
      supportingFactIds: ['rcpt-status'],
      conflictingFactIds: [],
      diff: null,
    },
    'field.status_not_completed': {
      ruleId: 'field.status_not_completed',
      outcome: 'insufficient',
      priority: 3,
      field: 'payment_status',
      headline: 'Transfer is marked pending, not completed.',
      reason: 'The receipt status is "PENDING_CLEARING" (pending). Owly only supports a match when the transfer is explicitly marked completed.',
      supportingFactIds: ['rcpt-status'],
      conflictingFactIds: [],
      diff: null,
    },
    'field.status_insufficient': {
      ruleId: 'field.status_insufficient',
      outcome: 'insufficient',
      priority: 3,
      field: 'payment_status',
      headline: 'Receipt payment status is unclear.',
      reason: 'The receipt does not show a readable payment status. The receipt must explicitly show a completed transfer.',
      supportingFactIds: [],
      conflictingFactIds: [],
      diff: null,
    },
    'field.chronology_ok': {
      ruleId: 'field.chronology_ok',
      outcome: 'match',
      priority: 5,
      field: 'chronology',
      headline: 'Receipt predates the bill.',
      reason: 'The receipt is dated 2026-12-08, which is earlier than the bill issue date (2026-12-14).',
      supportingFactIds: ['bill-date', 'rcpt-date'],
      conflictingFactIds: [],
      diff: null,
    },
    'field.chronology_same_or_later': {
      ruleId: 'field.chronology_same_or_later',
      outcome: 'chronology_blocked',
      priority: 4,
      field: 'chronology',
      headline: 'Receipt is dated after the bill.',
      reason: 'The receipt completion date is after (2026-12-16) the bill issue date (2026-12-14), so it does not show a prior payment before the notice was issued. No pre-notice reconciliation draft is available.',
      supportingFactIds: ['bill-date', 'rcpt-date'],
      conflictingFactIds: [],
      diff: null,
    },
    'field.chronology_insufficient': {
      ruleId: 'field.chronology_insufficient',
      outcome: 'insufficient',
      priority: 3,
      field: 'chronology',
      headline: 'Document dates are missing or ambiguous.',
      reason: 'The bill does not show a readable issue date. Clear dates on both documents are needed to check their order.',
      supportingFactIds: ['rcpt-date'],
      conflictingFactIds: [],
      diff: null,
    },
  };

  return { ...defaultsByRule[ruleId], ...overrides };
}

function makeComparisonForVerdict(verdict: CaseVerdict): CaseComparisonResult {
  switch (verdict) {
    case 'needs_documents':
      return {
        verdict,
        headline: 'Add a receipt to compare.',
        nextAction: 'Add a photo of the payment receipt to compare it with the bill.',
        findings: [makeFinding('documents.missing')],
        canDraft: false,
      };
    case 'blocked':
      return {
        verdict,
        headline: 'Document blocked due to embedded instructions.',
        nextAction: 'Remove the blocked document and upload an ordinary photo of the paperwork.',
        findings: [makeFinding('document.hostile')],
        canDraft: false,
      };
    case 'conflict':
      return {
        verdict,
        headline: 'Same amount, different reference.',
        nextAction: 'Check whether another receipt matches this bill, or replace one of the documents.',
        findings: [makeFinding('field.reference_mismatch'), makeFinding('field.amount_match')],
        canDraft: false,
      };
    case 'insufficient':
      return {
        verdict,
        headline: 'Retake the receipt with the reference visible.',
        nextAction: 'Retake the receipt or bill with the payment reference clearly visible.',
        findings: [makeFinding('field.reference_insufficient')],
        canDraft: false,
      };
    case 'chronology_blocked':
      return {
        verdict,
        headline: 'Receipt is dated after the bill.',
        nextAction: 'Check whether an earlier receipt applies, or wait for the issuer to confirm on a later statement.',
        findings: [makeFinding('field.chronology_same_or_later')],
        canDraft: false,
      };
    case 'match_ready':
      return {
        verdict,
        headline: 'The details match. Was it credited?',
        nextAction: 'Review the cautious reply draft before copying or printing.',
        findings: [
          makeFinding('field.reference_match'),
          makeFinding('field.amount_match'),
          makeFinding('field.party_match'),
          makeFinding('field.status_completed'),
          makeFinding('field.chronology_ok'),
        ],
        canDraft: true,
      };
  }
}

function makeReadySlots(bill: CaseDocument, receipt: CaseDocument): CaseState['slots'] {
  return {
    bill: { role: 'bill', generation: 1, status: 'ready', document: bill, pending: null, error: null },
    receipt: { role: 'receipt', generation: 1, status: 'ready', document: receipt, pending: null, error: null },
  };
}

test('every CaseCandidateStatusKey (all 8) has non-empty en, es, el pill copy', () => {
  assert.equal(ALL_CANDIDATE_STATUS_KEYS.length, 8);
  for (const language of CASE_COPY_LANGUAGES) {
    for (const status of ALL_CANDIDATE_STATUS_KEYS) {
      const fromHelper = formatCandidateStatusPill(status, language);
      const fromTable = CASE_STATUS_PILL_COPY[language][status];
      assert.equal(fromHelper, fromTable);
      assert.ok(fromHelper.trim().length > 0, `Expected non-empty pill for ${status} in ${language}`);
    }
  }
});

test('every CaseVerdict (all 6) has complete non-empty en, es, el copy', () => {
  assert.equal(CASE_VERDICTS.length, 6);
  for (const verdict of CASE_VERDICTS) {
    const comparison = makeComparisonForVerdict(verdict);
    for (const language of CASE_COPY_LANGUAGES) {
      const localized = formatCaseVerdictCopy(comparison, language);
      assert.equal(localized.language, language);
      assert.equal(localized.locale, CASE_COPY_LOCALES[language]);
      assert.equal(localized.verdict, verdict);
      assert.equal(localized.statusPill, formatCandidateStatusPill(verdict, language));
      assert.ok(localized.headline.trim().length > 0, `Missing headline for ${verdict}/${language}`);
      assert.ok(localized.nextAction.trim().length > 0, `Missing nextAction for ${verdict}/${language}`);
      assert.ok(localized.checklistTitle.trim().length > 0, `Missing checklistTitle for ${verdict}/${language}`);
      assert.ok(localized.checklist.length >= 2, `Expected checklist items for ${verdict}/${language}`);
      for (const item of localized.checklist) {
        assert.ok(item.id.trim().length > 0);
        assert.ok(item.label.trim().length > 0);
        assert.ok(item.note.trim().length > 0);
      }
      assert.ok(localized.revocationAnnouncement.trim().length > 0);
      assert.ok(localized.bottomLine.trim().length > 0);
      assert.ok(localized.draftLanguageNote.trim().length > 0);
    }
  }
});

test('every CaseFindingRuleId (all 23) has non-empty en, es, el headline and explanation', () => {
  assert.equal(CASE_FINDING_RULE_IDS.length, 23);
  const allFindings = CASE_FINDING_RULE_IDS.map((ruleId) => makeFinding(ruleId));
  const comparison: CaseComparisonResult = {
    verdict: 'conflict',
    headline: 'Test all findings',
    nextAction: 'Inspect findings',
    findings: allFindings,
    canDraft: false,
  };

  for (const language of CASE_COPY_LANGUAGES) {
    const localized = formatCaseVerdictCopy(comparison, language);
    assert.equal(localized.findings.length, 23);
    for (let i = 0; i < CASE_FINDING_RULE_IDS.length; i++) {
      const expectedRuleId = CASE_FINDING_RULE_IDS[i];
      const item = localized.findings[i];
      assert.equal(item.ruleId, expectedRuleId);
      assert.equal(item.outcome, allFindings[i].outcome);
      assert.equal(item.field, allFindings[i].field);
      assert.ok(item.headline.trim().length > 0, `Empty headline for ${expectedRuleId} in ${language}`);
      assert.ok(
        item.explanation.trim().length > 0,
        `Empty explanation for ${expectedRuleId} in ${language}`,
      );
      assert.equal(item.isWrongFieldCollision, false);
    }
  }
});

test('printed references (including leading zeros), amounts, dates, and parties remain byte-for-byte identical across en, es, el', () => {
  const matchComparison = makeComparisonForVerdict('match_ready');
  const mismatchComparison: CaseComparisonResult = {
    verdict: 'conflict',
    headline: 'Different payment reference.',
    nextAction: 'Check another receipt.',
    findings: [
      makeFinding('field.reference_mismatch'),
      makeFinding('field.amount_mismatch'),
      makeFinding('field.currency_mismatch'),
      makeFinding('field.party_mismatch'),
      makeFinding('field.chronology_same_or_later'),
    ],
    canDraft: false,
  };

  for (const language of CASE_COPY_LANGUAGES) {
    const localizedMatch = formatCaseVerdictCopy(matchComparison, language);
    const refMatch = localizedMatch.findings.find((f) => f.ruleId === 'field.reference_match');
    const amtMatch = localizedMatch.findings.find((f) => f.ruleId === 'field.amount_match');
    const chronoMatch = localizedMatch.findings.find((f) => f.ruleId === 'field.chronology_ok');
    const partyMatch = localizedMatch.findings.find((f) => f.ruleId === 'field.party_match');
    const statusMatch = localizedMatch.findings.find((f) => f.ruleId === 'field.status_completed');

    assert.ok(refMatch?.explanation.includes('007582'), `Leading-zero ref lost in ${language}`);
    assert.ok(amtMatch?.explanation.includes('€1,240.00'), `Amount token mutated in ${language}`);
    assert.ok(amtMatch?.explanation.includes('EUR'), `Currency code mutated in ${language}`);
    assert.ok(chronoMatch?.explanation.includes('2026-12-08'), `Receipt ISO date mutated in ${language}`);
    assert.ok(chronoMatch?.explanation.includes('2026-12-14'), `Bill ISO date mutated in ${language}`);
    assert.ok(
      partyMatch?.explanation.includes('Northstar Municipal Water'),
      `Party name mutated in ${language}`,
    );
    assert.ok(statusMatch?.explanation.includes('COMPLETED'), `Raw status mutated in ${language}`);

    // Checklist also preserves exact tokens verbatim
    const combinedChecklist = localizedMatch.checklist.map((item) => item.note).join(' ');
    assert.ok(combinedChecklist.includes('007582'));
    assert.ok(combinedChecklist.includes('€1,240.00'));
    assert.ok(combinedChecklist.includes('2026-12-08'));
    assert.ok(combinedChecklist.includes('2026-12-14'));

    const localizedMismatch = formatCaseVerdictCopy(mismatchComparison, language);
    const refMismatch = localizedMismatch.findings.find((f) => f.ruleId === 'field.reference_mismatch');
    const amtMismatch = localizedMismatch.findings.find((f) => f.ruleId === 'field.amount_mismatch');
    const curMismatch = localizedMismatch.findings.find((f) => f.ruleId === 'field.currency_mismatch');
    const partyMismatch = localizedMismatch.findings.find((f) => f.ruleId === 'field.party_mismatch');
    const chronoLate = localizedMismatch.findings.find((f) => f.ruleId === 'field.chronology_same_or_later');

    assert.ok(refMismatch?.explanation.includes('007582'), `Bill ref lost in ${language}`);
    assert.ok(refMismatch?.explanation.includes('007589'), `Receipt ref lost in ${language}`);
    assert.ok(amtMismatch?.explanation.includes('€1,240.00'), `Bill amount lost in ${language}`);
    assert.ok(amtMismatch?.explanation.includes('€1,140.00'), `Receipt amount lost in ${language}`);
    assert.ok(curMismatch?.explanation.includes('EUR'), `Bill currency lost in ${language}`);
    assert.ok(curMismatch?.explanation.includes('USD'), `Receipt currency lost in ${language}`);
    assert.ok(curMismatch?.explanation.includes('$1,240.00'), `USD amount lost in ${language}`);
    assert.ok(partyMismatch?.explanation.includes('Northstar Municipal Water'));
    assert.ok(partyMismatch?.explanation.includes('Harbor Electric Utility'));
    assert.ok(chronoLate?.explanation.includes('2026-12-16'), `Later receipt ISO date lost in ${language}`);
    assert.ok(chronoLate?.explanation.includes('2026-12-14'), `Bill ISO date lost in ${language}`);
  }
});

test('wrong-field collision sets isWrongFieldCollision=true and surfaces transaction-ID distinction in en, es, el', () => {
  const wrongFieldFinding = makeFinding('field.reference_mismatch', {
    supportingFactIds: ['tx-1'],
    reason:
      'The bill prints payment reference 007582, while the receipt prints 009914. They first differ at character 3. The matching number on the receipt is a transaction ID, not its payment reference.',
    diff: computeValueDiff('007582', '009914'),
  });

  const comparison: CaseComparisonResult = {
    verdict: 'conflict',
    headline: 'Same amount, different reference.',
    nextAction: 'Check whether another receipt matches this bill, or replace one of the documents.',
    findings: [wrongFieldFinding, makeFinding('field.amount_match')],
    canDraft: false,
  };

  const expectedKeywords: Record<CaseCopyLanguage, RegExp> = {
    en: /transaction id/i,
    es: /id de operación bancaria/i,
    el: /κωδικό[ς]? τραπεζικής συναλλαγής/i,
  };

  for (const language of CASE_COPY_LANGUAGES) {
    const localized = formatCaseVerdictCopy(comparison, language);
    const findingCopy = localized.findings.find((f) => f.ruleId === 'field.reference_mismatch');
    assert.ok(findingCopy, `Missing reference_mismatch finding in ${language}`);
    assert.equal(findingCopy.isWrongFieldCollision, true);
    assert.match(findingCopy.headline, expectedKeywords[language]);
    assert.match(findingCopy.explanation, expectedKeywords[language]);
    assert.match(localized.headline, expectedKeywords[language]);
    assert.ok(findingCopy.explanation.includes('007582'));
    assert.ok(findingCopy.explanation.includes('009914'));
  }

  // Also detects wrong-field collision via reason text even if supportingFactIds is empty
  const reasonOnlyComparison: CaseComparisonResult = {
    ...comparison,
    findings: [{ ...wrongFieldFinding, supportingFactIds: [] }],
  };
  for (const language of CASE_COPY_LANGUAGES) {
    const localized = formatCaseVerdictCopy(reasonOnlyComparison, language);
    assert.equal(localized.findings[0].isWrongFieldCollision, true);
  }
});

test('key required comparison scenarios produce clear dedicated copy in en, es, el', () => {
  // 1. Same amount, different payment reference (non-wrong-field)
  const sameAmountDiffRef: CaseComparisonResult = {
    verdict: 'conflict',
    headline: 'Same amount, different reference.',
    nextAction: 'Check another receipt.',
    findings: [makeFinding('field.reference_mismatch'), makeFinding('field.amount_match')],
    canDraft: false,
  };
  assert.equal(
    formatCaseVerdictCopy(sameAmountDiffRef, 'en').headline,
    'Same amount, different payment reference.',
  );
  assert.match(formatCaseVerdictCopy(sameAmountDiffRef, 'es').headline, /mismo importe/i);
  assert.match(formatCaseVerdictCopy(sameAmountDiffRef, 'el').headline, /ίδιο ποσό/i);

  // 2. Cropped or missing reference
  const croppedRef: CaseComparisonResult = {
    verdict: 'insufficient',
    headline: 'Retake the receipt with the reference visible.',
    nextAction: 'Retake the receipt.',
    findings: [makeFinding('field.reference_insufficient')],
    canDraft: false,
  };
  assert.equal(formatCaseVerdictCopy(croppedRef, 'en').headline, 'Cropped or missing reference.');
  assert.match(formatCaseVerdictCopy(croppedRef, 'es').headline, /recortada o ausente/i);
  assert.match(formatCaseVerdictCopy(croppedRef, 'el').headline, /κομμένος ή απών/i);

  // 3. Pending or reversed transfer
  const pendingTransfer: CaseComparisonResult = {
    verdict: 'insufficient',
    headline: 'Transfer is marked pending, not completed.',
    nextAction: 'Wait until completed.',
    findings: [makeFinding('field.status_not_completed')],
    canDraft: false,
  };
  assert.equal(
    formatCaseVerdictCopy(pendingTransfer, 'en').headline,
    'Pending or reversed transfer.',
  );
  assert.match(formatCaseVerdictCopy(pendingTransfer, 'es').headline, /pendiente o devuelta/i);
  assert.match(formatCaseVerdictCopy(pendingTransfer, 'el').headline, /εκκρεμότητα ή αντιλογισμένη/i);

  // 4. Receipt is not earlier than notice
  const lateReceipt: CaseComparisonResult = {
    verdict: 'chronology_blocked',
    headline: 'Receipt is dated after the bill.',
    nextAction: 'Check earlier receipt.',
    findings: [makeFinding('field.chronology_same_or_later')],
    canDraft: false,
  };
  assert.equal(
    formatCaseVerdictCopy(lateReceipt, 'en').headline,
    'Receipt is not earlier than notice.',
  );
  assert.match(formatCaseVerdictCopy(lateReceipt, 'es').headline, /no es anterior al aviso/i);
  assert.match(formatCaseVerdictCopy(lateReceipt, 'el').headline, /δεν είναι προγενέστερη/i);
});

test('revocation announcement, bottom line, and English-draft note are present and localized in all 3 languages', () => {
  const revocations = new Set<string>();
  const bottomLines = new Set<string>();
  const draftNotes = new Set<string>();

  for (const language of CASE_COPY_LANGUAGES) {
    const rev = formatRevocationAnnouncement(language);
    const localized = formatCaseVerdictCopy(makeComparisonForVerdict('match_ready'), language);

    assert.equal(localized.revocationAnnouncement, rev);
    assert.ok(rev.trim().length > 0);
    assert.ok(localized.bottomLine.trim().length > 0);
    assert.ok(localized.draftLanguageNote.trim().length > 0);

    revocations.add(rev);
    bottomLines.add(localized.bottomLine);
    draftNotes.add(localized.draftLanguageNote);
  }

  assert.equal(formatCaseVerdictCopy(makeComparisonForVerdict('match_ready'), 'en').bottomLine, CASE_BOTTOM_LINE);
  assert.match(formatCaseVerdictCopy(makeComparisonForVerdict('match_ready'), 'en').draftLanguageNote, /English/);
  assert.match(formatCaseVerdictCopy(makeComparisonForVerdict('match_ready'), 'es').draftLanguageNote, /inglés/i);
  assert.match(formatCaseVerdictCopy(makeComparisonForVerdict('match_ready'), 'el').draftLanguageNote, /αγγλικά/i);

  // Distinct localized strings across en, es, el
  assert.equal(revocations.size, 3);
  assert.equal(bottomLines.size, 3);
  assert.equal(draftNotes.size, 3);
});

test('formats real compareCase outputs from fixtures cleanly across en, es, el', () => {
  const matchResult = compareCase(makeReadySlots(CASE_FIXTURE_SHEET_A, CASE_FIXTURE_SHEET_B));
  assert.equal(matchResult.verdict, 'match_ready');

  const decoyResult = compareCase(
    makeReadySlots(CASE_FIXTURE_SHEET_A, CASE_FIXTURE_TRIAGE_WRONG_FIELD_C),
  );
  assert.equal(decoyResult.verdict, 'conflict');

  const croppedResult = compareCase(
    makeReadySlots(CASE_FIXTURE_SHEET_A, CASE_FIXTURE_TRIAGE_CROPPED_D),
  );
  assert.equal(croppedResult.verdict, 'insufficient');

  for (const language of CASE_COPY_LANGUAGES) {
    const matchCopy = formatCaseVerdictCopy(matchResult, language);
    assert.equal(matchCopy.verdict, 'match_ready');
    assert.equal(matchCopy.findings.length, matchResult.findings.length);

    const decoyCopy = formatCaseVerdictCopy(decoyResult, language);
    assert.equal(decoyCopy.verdict, 'conflict');
    const decoyRef = decoyCopy.findings.find((f) => f.ruleId === 'field.reference_mismatch');
    assert.ok(decoyRef);
    assert.equal(decoyRef.isWrongFieldCollision, true);

    const croppedCopy = formatCaseVerdictCopy(croppedResult, language);
    assert.equal(croppedCopy.verdict, 'insufficient');
    assert.ok(croppedCopy.findings.some((f) => f.ruleId === 'field.reference_insufficient'));
  }
});
