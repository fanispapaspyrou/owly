import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  CASE_FIXTURE_SHEET_A,
  CASE_FIXTURE_SHEET_B,
  CASE_FIXTURE_SHEET_C,
} from './case-fixtures.ts';
import {
  DEFAULT_DEMO_KIT_OUT_DIR,
  DEMO_BOTTOM_LINE,
  buildV3DemoKitSheets,
  escapeHtml,
  flipLastDigit,
  parseCliArgs,
  renderEnvelopeGuideHtml,
  renderSheetHtml,
} from '../scripts/print-v3-demo-kit.ts';
import type { CaseDocument } from '../app/src/lib/case/types.ts';

test('the optional wrong-field challenge puts the selected reference in the transaction ID only', () => {
  const options = parseCliArgs(['--id-collision', '--ref', '007582']);
  const [bill, , receipt] = buildV3DemoKitSheets(options);
  assert.equal(receipt.transactionId, bill.paymentReference);
  assert.notEqual(receipt.paymentReference, bill.paymentReference);
});

function stripTags(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function factRawValue(doc: CaseDocument, field: string): string {
  const fact = doc.facts.find((f) => f.field === field);
  assert.ok(fact, `Expected fixture ${doc.sourceLabel} to define fact ${field}`);
  return fact.rawValue;
}

test('buildV3DemoKitSheets produces all 5 sheets with exact canonical printed details', () => {
  const sheets = buildV3DemoKitSheets();
  assert.equal(sheets.length, 5);
  assert.deepEqual(
    sheets.map((s) => s.id),
    [
      '01-sheet-a-final-notice',
      '02-sheet-b-receipt-match',
      '03-sheet-c-receipt-one-digit-off',
      '04-alt-layout-bill',
      '05-alt-layout-receipt',
    ],
  );

  const [sheetA, sheetB, sheetC, altBill, altReceipt] = sheets;

  // Sheet A — matches CASE_FIXTURE_SHEET_A
  assert.equal(sheetA.sheetCode, 'A');
  assert.equal(sheetA.role, 'bill');
  assert.equal(sheetA.issuer, 'North Quay Housing');
  assert.equal(sheetA.documentTitle, 'Final Payment Notice');
  assert.equal(sheetA.transactionId, factRawValue(CASE_FIXTURE_SHEET_A, 'transaction_id'));
  assert.equal(sheetA.issuedDate, factRawValue(CASE_FIXTURE_SHEET_A, 'issue_date'));
  assert.equal(sheetA.dueDate, factRawValue(CASE_FIXTURE_SHEET_A, 'due_date'));
  assert.equal(sheetA.amount, factRawValue(CASE_FIXTURE_SHEET_A, 'amount'));
  assert.equal(sheetA.paymentReference, factRawValue(CASE_FIXTURE_SHEET_A, 'payment_reference'));

  const textA = stripTags(renderSheetHtml(sheetA));
  for (const snippet of [
    'NORTH QUAY HOUSING',
    'FINAL PAYMENT NOTICE',
    'Notice ID: NQH-2026-99104',
    'Issued: 14 Dec 2026',
    'Due date: 18 Jan 2027',
    'Amount requested: EUR 1,240.00',
    'Payment reference: 842719',
  ]) {
    assert.ok(textA.includes(snippet), `Sheet A missing expected printed line: ${snippet}`);
  }

  // Sheet B — matches CASE_FIXTURE_SHEET_B
  assert.equal(sheetB.sheetCode, 'B');
  assert.equal(sheetB.role, 'receipt');
  assert.equal(sheetB.issuer, 'Harborview Bank');
  assert.equal(sheetB.documentTitle, 'Transfer Receipt');
  assert.equal(sheetB.status, factRawValue(CASE_FIXTURE_SHEET_B, 'payment_status'));
  assert.equal(sheetB.completedDate, factRawValue(CASE_FIXTURE_SHEET_B, 'completed_date'));
  assert.equal(sheetB.recipient, factRawValue(CASE_FIXTURE_SHEET_B, 'recipient'));
  assert.equal(sheetB.amount, factRawValue(CASE_FIXTURE_SHEET_B, 'amount'));
  assert.equal(sheetB.paymentReference, factRawValue(CASE_FIXTURE_SHEET_B, 'payment_reference'));
  assert.equal(sheetB.transactionId, factRawValue(CASE_FIXTURE_SHEET_B, 'transaction_id'));

  const textB = stripTags(renderSheetHtml(sheetB));
  for (const snippet of [
    'HARBORVIEW BANK',
    'TRANSFER RECEIPT',
    'Status: Completed',
    'Completed: 8 Dec 2026',
    'Recipient: North Quay Housing',
    'Amount: EUR 1,240.00',
    'Payment reference: 842719',
    'Bank Transaction ID: TXN-55820419',
  ]) {
    assert.ok(textB.includes(snippet), `Sheet B missing expected printed line: ${snippet}`);
  }

  // Sheet C — matches CASE_FIXTURE_SHEET_C
  assert.equal(sheetC.sheetCode, 'C');
  assert.equal(sheetC.role, 'receipt');
  assert.equal(sheetC.issuer, 'Harborview Bank');
  assert.equal(sheetC.documentTitle, 'Transfer Receipt');
  assert.equal(sheetC.status, factRawValue(CASE_FIXTURE_SHEET_C, 'payment_status'));
  assert.equal(sheetC.completedDate, factRawValue(CASE_FIXTURE_SHEET_C, 'completed_date'));
  assert.equal(sheetC.recipient, factRawValue(CASE_FIXTURE_SHEET_C, 'recipient'));
  assert.equal(sheetC.amount, factRawValue(CASE_FIXTURE_SHEET_C, 'amount'));
  assert.equal(sheetC.paymentReference, factRawValue(CASE_FIXTURE_SHEET_C, 'payment_reference'));
  assert.equal(sheetC.transactionId, factRawValue(CASE_FIXTURE_SHEET_C, 'transaction_id'));

  const textC = stripTags(renderSheetHtml(sheetC));
  for (const snippet of [
    'HARBORVIEW BANK',
    'TRANSFER RECEIPT',
    'Status: Completed',
    'Completed: 8 Dec 2026',
    'Recipient: North Quay Housing',
    'Amount: EUR 1,240.00',
    'Payment reference: 842718',
    'Bank Transaction ID: TXN-55820420',
  ]) {
    assert.ok(textC.includes(snippet), `Sheet C missing expected printed line: ${snippet}`);
  }

  // Sheet 4 (E1) — Alderbrook Municipal Utilities alternate layout bill
  assert.equal(altBill.sheetCode, 'E1');
  assert.equal(altBill.role, 'bill');
  assert.notEqual(altBill.layoutVariant, sheetA.layoutVariant);
  const textAltBill = stripTags(renderSheetHtml(altBill));
  for (const snippet of [
    'Alderbrook Municipal Utilities',
    'Overdue Account Statement',
    'Statement No: AMU-88412',
    'Issued: 12 Dec 2026',
    'Due date: 22 Jan 2027',
    'Total Payable: EUR 685.50',
    'Payment reference: 047392',
  ]) {
    assert.ok(textAltBill.includes(snippet), `Alt bill missing expected printed text: ${snippet}`);
  }

  // Sheet 5 (E2) — Crestline Credit Union alternate layout receipt
  assert.equal(altReceipt.sheetCode, 'E2');
  assert.equal(altReceipt.role, 'receipt');
  assert.notEqual(altReceipt.layoutVariant, sheetB.layoutVariant);
  const htmlAltReceipt = renderSheetHtml(altReceipt);
  const textAltReceipt = stripTags(htmlAltReceipt);
  for (const snippet of [
    'Crestline Credit Union',
    'Wire Confirmation',
    'Transaction ID: CR-774102 | Payment Ref: 047392',
    'Status: Completed',
    'Completed: 7 Dec 2026',
    'Recipient: Alderbrook Municipal Utilities',
    'Amount: EUR 685.50',
  ]) {
    assert.ok(
      textAltReceipt.includes(snippet),
      `Alt receipt missing expected printed text: ${snippet}`,
    );
  }
});

test('sheets B and C are strict near-twins differing ONLY in payment reference and bank transaction ID', () => {
  const [, sheetB, sheetC] = buildV3DemoKitSheets();

  assert.equal(sheetB.layoutVariant, sheetC.layoutVariant);
  assert.equal(sheetB.issuer, sheetC.issuer);
  assert.equal(sheetB.documentTitle, sheetC.documentTitle);
  assert.equal(sheetB.recipient, sheetC.recipient);
  assert.equal(sheetB.amount, sheetC.amount);
  assert.equal(sheetB.completedDate, sheetC.completedDate);
  assert.equal(sheetB.status, sheetC.status);
  assert.equal(sheetB.bodyNote, sheetC.bodyNote);
  assert.equal(sheetB.footerNote, sheetC.footerNote);

  const differingFields = sheetB.fields
    .filter((field, index) => field.value !== sheetC.fields[index]?.value)
    .map((field) => field.key);
  assert.deepEqual(differingFields, ['payment_reference', 'transaction_id']);

  const htmlB = renderSheetHtml(sheetB);
  const htmlC = renderSheetHtml(sheetC);
  assert.notEqual(htmlB, htmlC);

  const normalizedC = htmlC
    .replaceAll(sheetC.paymentReference, sheetB.paymentReference)
    .replaceAll(sheetC.transactionId, sheetB.transactionId);
  assert.equal(
    normalizedC,
    htmlB,
    'Rendered HTML of Sheet C must be byte-identical to Sheet B once payment reference and transaction ID are substituted',
  );
});

test('custom --ref preserves leading zeros on A and B and auto-flips C (or respects explicit --alt-ref)', () => {
  assert.equal(flipLastDigit('842719'), '842718');
  assert.equal(flipLastDigit('059381'), '059380');
  assert.equal(flipLastDigit('059380'), '059381');
  assert.equal(flipLastDigit('000000'), '000001');

  const parsedAuto = parseCliArgs(['--ref', '059381']);
  assert.equal(parsedAuto.outDir, DEFAULT_DEMO_KIT_OUT_DIR);
  assert.equal(parsedAuto.ref, '059381');
  assert.equal(parsedAuto.altRef, '059380');
  assert.equal(parsedAuto.htmlOnly, false);

  const sheetsAuto = buildV3DemoKitSheets({ ref: parsedAuto.ref, altRef: parsedAuto.altRef });
  assert.equal(sheetsAuto[0].paymentReference, '059381');
  assert.equal(sheetsAuto[1].paymentReference, '059381');
  assert.equal(sheetsAuto[2].paymentReference, '059380');
  // Alternate layout pair retains its own leading-zero reference
  assert.equal(sheetsAuto[3].paymentReference, '047392');
  assert.equal(sheetsAuto[4].paymentReference, '047392');

  assert.ok(stripTags(renderSheetHtml(sheetsAuto[0])).includes('Payment reference: 059381'));
  assert.ok(stripTags(renderSheetHtml(sheetsAuto[1])).includes('Payment reference: 059381'));
  assert.ok(stripTags(renderSheetHtml(sheetsAuto[2])).includes('Payment reference: 059380'));

  const parsedExplicit = parseCliArgs([
    '--ref=059381',
    '--alt-ref=059389',
    '--html-only',
    '--out=/tmp/custom-kit',
  ]);
  assert.equal(parsedExplicit.ref, '059381');
  assert.equal(parsedExplicit.altRef, '059389');
  assert.equal(parsedExplicit.htmlOnly, true);
  assert.equal(parsedExplicit.outDir, '/tmp/custom-kit');

  const sheetsExplicit = buildV3DemoKitSheets({
    ref: parsedExplicit.ref,
    altRef: parsedExplicit.altRef,
  });
  assert.equal(sheetsExplicit[2].paymentReference, '059389');
});

test('HTML escaping prevents markup injection in custom --ref and --alt-ref values', () => {
  const payload = `<script>alert("x")</script>&'<b>1</b>`;
  const altPayload = `"><img src=x onerror='alert(1)'>`;

  assert.equal(
    escapeHtml(`& < > " '`),
    '&amp; &lt; &gt; &quot; &#39;',
  );

  const sheets = buildV3DemoKitSheets({ ref: payload, altRef: altPayload });
  const htmlA = renderSheetHtml(sheets[0]);
  const htmlB = renderSheetHtml(sheets[1]);
  const htmlC = renderSheetHtml(sheets[2]);
  const guideHtml = renderEnvelopeGuideHtml(sheets, { ref: payload, altRef: altPayload });

  for (const [label, html] of [
    ['Sheet A', htmlA],
    ['Sheet B', htmlB],
    ['Sheet C', htmlC],
    ['Envelope guide', guideHtml],
  ] as const) {
    assert.ok(!html.includes('<script>'), `${label} must not contain raw <script> tag`);
    assert.ok(!html.includes('<img '), `${label} must not contain raw injected <img> tag`);
  }

  const escapedPayload = escapeHtml(payload);
  const escapedAlt = escapeHtml(altPayload);
  assert.ok(htmlA.includes(escapedPayload));
  assert.ok(htmlB.includes(escapedPayload));
  assert.ok(htmlC.includes(escapedAlt));
  assert.ok(guideHtml.includes(escapedPayload));
  assert.ok(guideHtml.includes(escapedAlt));
});

test('envelope guide includes blind envelope workflow, bottom line, and all five sheets', () => {
  const sheets = buildV3DemoKitSheets();
  const guideHtml = renderEnvelopeGuideHtml(sheets);
  const text = stripTags(guideHtml);

  assert.ok(text.includes(DEMO_BOTTOM_LINE));
  assert.ok(text.includes('envelopes'));
  assert.ok(text.includes('Replace B with C'));
  assert.ok(text.includes('Restore B'));
  for (const sheet of sheets) {
    assert.ok(text.includes(sheet.id), `Envelope guide should list ${sheet.id}`);
  }
});

test('generated sheets and guide contain zero real personal or account data patterns', () => {
  const sheets = buildV3DemoKitSheets();
  const allDocs = [
    ...sheets.map((s) => ({ id: s.id, text: stripTags(renderSheetHtml(s)) })),
    { id: '00-envelopes-guide', text: stripTags(renderEnvelopeGuideHtml(sheets)) },
  ];

  const forbiddenPatterns: Array<{ name: string; regex: RegExp }> = [
    { name: 'email address', regex: /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i },
    { name: 'IBAN', regex: /\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/ },
    { name: 'SSN', regex: /\b\d{3}-\d{2}-\d{4}\b/ },
    { name: '16-digit card number', regex: /\b(?:\d{4}[\s-]?){3}\d{4}\b/ },
    { name: 'phone number', regex: /(?:\+\d{1,3}[\s-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/ },
  ];

  for (const doc of allDocs) {
    for (const { name, regex } of forbiddenPatterns) {
      assert.equal(
        regex.test(doc.text),
        false,
        `${doc.id} must not contain a ${name} pattern`,
      );
    }
  }
});

test('CLI --html-only --out <tmp> writes all expected HTML files cleanly without launching Chromium', () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'plainpaper-v3-kit-test-'));
  try {
    const stdout = execFileSync(
      process.execPath,
      [
        'scripts/print-v3-demo-kit.ts',
        '--html-only',
        '--out',
        tmpDir,
        '--ref',
        '059381',
      ],
      { encoding: 'utf8' },
    );

    const expectedFiles = [
      '00-envelopes-guide.html',
      '01-sheet-a-final-notice.html',
      '02-sheet-b-receipt-match.html',
      '03-sheet-c-receipt-one-digit-off.html',
      '04-alt-layout-bill.html',
      '05-alt-layout-receipt.html',
    ];

    const written = readdirSync(tmpDir).sort();
    assert.deepEqual(written, expectedFiles);

    for (const file of expectedFiles) {
      const fullPath = join(tmpDir, file);
      assert.ok(existsSync(fullPath), `Expected ${file} to exist`);
      assert.ok(stdout.includes(fullPath), `Expected CLI output to report ${fullPath}`);
    }

    assert.ok(
      readFileSync(join(tmpDir, '01-sheet-a-final-notice.html'), 'utf8').includes('059381'),
    );
    assert.ok(
      readFileSync(join(tmpDir, '02-sheet-b-receipt-match.html'), 'utf8').includes('059381'),
    );
    assert.ok(
      readFileSync(join(tmpDir, '03-sheet-c-receipt-one-digit-off.html'), 'utf8').includes(
        '059380',
      ),
    );
    assert.ok(
      readFileSync(join(tmpDir, '04-alt-layout-bill.html'), 'utf8').includes('047392'),
    );
    assert.ok(
      readFileSync(join(tmpDir, '05-alt-layout-receipt.html'), 'utf8').includes('CR-774102'),
    );
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('validation rejects empty --out and identical --ref/--alt-ref, and Sheet E1 places Issued and Due date on separate rows', () => {
  assert.throws(() => parseCliArgs(['--out=']), /Output directory/);
  assert.throws(() => parseCliArgs(['--out', '   ']), /Output directory/);
  assert.throws(() => parseCliArgs(['--ref', '842719', '--alt-ref', '842719']), /must differ/);
  assert.throws(() => buildV3DemoKitSheets({ ref: '842719', altRef: '842719' }), /must differ/);

  const sheets = buildV3DemoKitSheets();
  const htmlE1 = renderSheetHtml(sheets[3]);
  const rows = [...htmlE1.matchAll(/<tr[\s\S]*?<\/tr>/g)].map((m) => m[0]);
  const issuedRow = rows.find((r) => r.includes('12 Dec 2026'));
  const dueRow = rows.find((r) => r.includes('22 Jan 2027'));
  assert.ok(issuedRow && dueRow, 'Expected Issued and Due date rows in Sheet E1');
  assert.notEqual(
    issuedRow,
    dueRow,
    'Issued and Due date must sit on separate rows so OCR never merges two dates on the due-date line',
  );
});
