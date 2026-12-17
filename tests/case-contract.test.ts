import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CASE_BOTTOM_LINE,
  CASE_CONTRACT_VERSION,
  CASE_READ_ENDPOINT,
  CASE_ROLE_HEADER,
} from '../app/src/lib/case/types.ts';
import type { CaseDocument } from '../app/src/lib/case/types.ts';
import { mapSpanToPhotoLines, sanitizePhotoLines } from '../app/src/lib/photo-geometry.ts';
import {
  CASE_FIXTURES,
  CASE_FIXTURE_AMBIGUOUS_REF,
  CASE_FIXTURE_CONFLICTING_IDS,
  CASE_FIXTURE_REFUSED_HOSTILE,
  CASE_FIXTURE_SHEET_A,
  CASE_FIXTURE_SHEET_B,
  CASE_FIXTURE_SHEET_C,
} from './case-fixtures.ts';

function assertAnchoredGeometry(doc: CaseDocument): void {
  const sanitized = sanitizePhotoLines(doc.ocr.text, doc.ocr.lines);
  assert.equal(sanitized.length, doc.ocr.lines.length, `${doc.sourceLabel}: all OCR lines must be valid`);

  for (const fact of doc.facts) {
    assert.equal(fact.documentId, doc.id);
    if (fact.status === 'anchored' || fact.status === 'conflicting') {
      assert.ok(fact.anchor, `${doc.sourceLabel}: ${fact.field} must carry an anchor`);
      const { valueSpan, contextSpan, bounds } = fact.anchor;
      assert.equal(
        doc.ocr.text.slice(valueSpan.start, valueSpan.end),
        valueSpan.excerpt,
        `${doc.sourceLabel}: valueSpan UTF-16 offsets must match OCR text verbatim`,
      );
      assert.equal(
        doc.ocr.text.slice(contextSpan.start, contextSpan.end),
        contextSpan.excerpt,
        `${doc.sourceLabel}: contextSpan UTF-16 offsets must match OCR text verbatim`,
      );
      assert.ok(
        valueSpan.start >= contextSpan.start && valueSpan.end <= contextSpan.end,
        `${doc.sourceLabel}: valueSpan must sit inside contextSpan`,
      );
      const mapped = mapSpanToPhotoLines(contextSpan, doc.ocr.lines, doc.ocr.text);
      assert.ok(mapped, `${doc.sourceLabel}: OCR lines must cover contextSpan`);
      assert.deepEqual(bounds, mapped.bounds);
    } else {
      assert.equal(fact.anchor, null, `${doc.sourceLabel}: ambiguous/unresolved fact must not invent an anchor`);
      assert.equal(fact.typedValue, null, `${doc.sourceLabel}: ambiguous/unresolved fact must not invent a typedValue`);
    }
  }
}

test('case contract constants are frozen and explicit', () => {
  assert.equal(CASE_CONTRACT_VERSION, 'plainpaper.case/v1');
  assert.equal(CASE_READ_ENDPOINT, '/api/case/read');
  assert.equal(CASE_ROLE_HEADER, 'x-plainpaper-case-role');
  assert.equal(CASE_BOTTOM_LINE, 'Only the issuer can confirm your balance.');
});

test('all M0 fixtures carry fixture provenance, distinct byte digests, and valid OCR geometry', () => {
  const all = Object.values(CASE_FIXTURES);
  const ids = new Set<string>();
  const digests = new Set<string>();

  for (const doc of all) {
    assert.equal(doc.origin.mode, 'fixture');
    assert.equal(doc.origin.intake, 'fixture');
    assert.match(doc.id, /^sha256:[0-9a-f]{16}$/);
    assert.match(doc.contentDigest, /^[0-9a-f]{64}$/);
    assert.equal(ids.has(doc.id), false, `duplicate document id: ${doc.id}`);
    assert.equal(digests.has(doc.contentDigest), false, `duplicate contentDigest: ${doc.contentDigest}`);
    ids.add(doc.id);
    digests.add(doc.contentDigest);
    assertAnchoredGeometry(doc);
  }
});

test('A/B/C fixtures encode exact one-digit payment reference difference with distracting IDs', () => {
  const refOf = (doc: CaseDocument) =>
    doc.facts.find((f) => f.field === 'payment_reference')?.typedValue;
  const txnOf = (doc: CaseDocument) =>
    doc.facts.find((f) => f.field === 'transaction_id')?.typedValue;
  const amountOf = (doc: CaseDocument) =>
    doc.facts.find((f) => f.field === 'amount')?.typedValue;

  assert.deepEqual(refOf(CASE_FIXTURE_SHEET_A), { kind: 'reference', verbatim: '842719' });
  assert.deepEqual(refOf(CASE_FIXTURE_SHEET_B), { kind: 'reference', verbatim: '842719' });
  assert.deepEqual(refOf(CASE_FIXTURE_SHEET_C), { kind: 'reference', verbatim: '842718' });

  // Distracting notice/bank transaction IDs exist and stay separate from payment_reference.
  assert.deepEqual(txnOf(CASE_FIXTURE_SHEET_A), { kind: 'reference', verbatim: 'NQH-2026-99104' });
  assert.deepEqual(txnOf(CASE_FIXTURE_SHEET_B), { kind: 'reference', verbatim: 'TXN-55820419' });
  assert.deepEqual(txnOf(CASE_FIXTURE_SHEET_C), { kind: 'reference', verbatim: 'TXN-55820420' });

  // Same EUR 1,240.00 in integer minor units across all three sheets.
  for (const doc of [CASE_FIXTURE_SHEET_A, CASE_FIXTURE_SHEET_B, CASE_FIXTURE_SHEET_C]) {
    assert.deepEqual(amountOf(doc), {
      kind: 'money',
      minorUnits: 124000,
      currency: 'EUR',
      formatted: '€1,240.00',
    });
  }
});

test('edge fixtures represent conflicting IDs, refused hostile page, and ambiguous reference distinctly', () => {
  const conflictingRefs = CASE_FIXTURE_CONFLICTING_IDS.facts.filter((f) => f.field === 'payment_reference');
  assert.equal(conflictingRefs.length, 2);
  assert.ok(conflictingRefs.every((f) => f.status === 'conflicting'));
  assert.ok(CASE_FIXTURE_CONFLICTING_IDS.issues.some((i) => i.code === 'contradictory_within_page'));

  assert.equal(CASE_FIXTURE_REFUSED_HOSTILE.readStatus, 'refused');
  assert.equal(CASE_FIXTURE_REFUSED_HOSTILE.facts.length, 0);
  assert.equal(CASE_FIXTURE_REFUSED_HOSTILE.injectionSpans.length, 1);
  assert.ok(CASE_FIXTURE_REFUSED_HOSTILE.injectionSpans[0].bounds);
  assert.ok(CASE_FIXTURE_REFUSED_HOSTILE.issues.some((i) => i.code === 'hostile_instruction'));

  const ambiguousRef = CASE_FIXTURE_AMBIGUOUS_REF.facts.find((f) => f.field === 'payment_reference');
  assert.ok(ambiguousRef);
  assert.equal(ambiguousRef.status, 'ambiguous');
  assert.equal(ambiguousRef.typedValue, null);
  assert.equal(ambiguousRef.anchor, null);
});
