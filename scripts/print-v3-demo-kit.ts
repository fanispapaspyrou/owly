/**
 * V3 Printable Physical Demo Kit generator.
 *
 * Produces five visually distinct, quiet, plausible, high-legibility A4 sheets
 * plus a desk envelope setup guide (`00-envelopes-guide`). All documents are
 * fictional and contain zero real personal or account data.
 *
 * Usage:
 *   node scripts/print-v3-demo-kit.ts
 *   node scripts/print-v3-demo-kit.ts --out /tmp/plainpaper-v3-demo-kit
 *   node scripts/print-v3-demo-kit.ts --ref 059381
 *   node scripts/print-v3-demo-kit.ts --ref 059381 --alt-ref 059382
 *   node scripts/print-v3-demo-kit.ts --html-only --out /tmp/plainpaper-v3-demo-kit
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const DEFAULT_DEMO_KIT_OUT_DIR = '/tmp/plainpaper-v3-demo-kit';
export const DEFAULT_PAYMENT_REFERENCE = '842719';
export const DEMO_BOTTOM_LINE = 'Only the issuer can confirm your balance.';

export type DemoKitSheetRole = 'bill' | 'receipt';

export type DemoKitLayoutVariant =
  | 'housing-notice'
  | 'bank-receipt'
  | 'utility-statement'
  | 'credit-union-slip';

export interface DemoKitField {
  readonly key: string;
  readonly label: string;
  readonly value: string;
}

export interface DemoKitSheet {
  readonly id: string;
  readonly sheetCode: 'A' | 'B' | 'C' | 'E1' | 'E2';
  readonly role: DemoKitSheetRole;
  readonly layoutVariant: DemoKitLayoutVariant;
  readonly issuer: string;
  readonly documentTitle: string;
  readonly subtitle: string;
  readonly paymentReference: string;
  readonly transactionId: string;
  readonly amount: string;
  readonly recipient: string | null;
  readonly status: string | null;
  readonly issuedDate: string | null;
  readonly dueDate: string | null;
  readonly completedDate: string | null;
  readonly fields: readonly DemoKitField[];
  readonly bodyNote: string;
  readonly footerNote: string;
}

export interface DemoKitOptions {
  readonly idCollision?: boolean;
  readonly ref?: string;
  readonly altRef?: string;
}

export interface DemoKitCliOptions {
  readonly idCollision?: boolean;
  readonly outDir: string;
  readonly ref: string;
  readonly altRef: string;
  readonly htmlOnly: boolean;
}

export interface GeneratedDemoKitResult {
  readonly outDir: string;
  readonly ref: string;
  readonly altRef: string;
  readonly htmlFiles: readonly string[];
  readonly pdfFiles: readonly string[];
}

/**
 * Strictly escape HTML special characters (`&`, `<`, `>`, `"`, `'`).
 */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Flip the last ASCII digit of a payment reference, preserving leading zeros
 * and any surrounding characters.
 *
 * Examples:
 *   842719 -> 842718
 *   059381 -> 059380
 *   047390 -> 047391
 */
export function flipLastDigit(reference: string): string {
  const trimmed = reference.trim();
  if (!trimmed) {
    throw new Error('Payment reference must be a non-empty string.');
  }

  for (let i = trimmed.length - 1; i >= 0; i--) {
    const ch = trimmed[i];
    if (ch >= '0' && ch <= '9') {
      const nextDigit = ch === '0' ? '1' : String(Number(ch) - 1);
      return `${trimmed.slice(0, i)}${nextDigit}${trimmed.slice(i + 1)}`;
    }
  }

  return `${trimmed}1`;
}

/**
 * Build the 5 canonical V3 printable physical demo kit sheets.
 *
 * Sheets B and C are deliberate near-twins that differ only in their payment
 * reference and bank transaction ID so blind envelope testing stays genuinely
 * blind.
 */
export function buildV3DemoKitSheets(options: DemoKitOptions = {}): DemoKitSheet[] {
  const ref = (options.ref ?? DEFAULT_PAYMENT_REFERENCE).trim();
  if (!ref) {
    throw new Error('Payment reference (--ref) cannot be empty.');
  }
  const altRef = (options.altRef ?? flipLastDigit(ref)).trim();
  if (!altRef) {
    throw new Error('Alternate payment reference (--alt-ref) cannot be empty.');
  }
  if (altRef === ref) {
    throw new Error('Alternate payment reference (--alt-ref) must differ from --ref.');
  }

  const sheetA: DemoKitSheet = {
    id: '01-sheet-a-final-notice',
    sheetCode: 'A',
    role: 'bill',
    layoutVariant: 'housing-notice',
    issuer: 'North Quay Housing',
    documentTitle: 'Final Payment Notice',
    subtitle: 'Accounts Receivable · Residential Billing',
    paymentReference: ref,
    transactionId: 'NQH-2026-99104',
    amount: 'EUR 1,240.00',
    recipient: null,
    status: null,
    issuedDate: '14 Dec 2026',
    dueDate: '18 Jan 2027',
    completedDate: null,
    fields: [
      { key: 'transaction_id', label: 'Notice ID', value: 'NQH-2026-99104' },
      { key: 'issue_date', label: 'Issued', value: '14 Dec 2026' },
      { key: 'due_date', label: 'Due date', value: '18 Jan 2027' },
      { key: 'amount', label: 'Amount requested', value: 'EUR 1,240.00' },
      { key: 'payment_reference', label: 'Payment reference', value: ref },
    ],
    bodyNote:
      'Our records currently show the balance above as open. If you have already arranged payment, please quote the payment reference in any enquiry so our accounts office can check your account.',
    footerNote:
      'North Quay Housing · Accounts Office · Fictional demonstration notice (no real personal or account data).',
  };

  const buildBankReceipt = (
    id: string,
    sheetCode: 'B' | 'C',
    paymentReference: string,
    transactionId: string,
  ): DemoKitSheet => ({
    id,
    sheetCode,
    role: 'receipt',
    layoutVariant: 'bank-receipt',
    issuer: 'Harborview Bank',
    documentTitle: 'Transfer Receipt',
    subtitle: 'Electronic Payment Confirmation',
    paymentReference,
    transactionId,
    amount: 'EUR 1,240.00',
    recipient: 'North Quay Housing',
    status: 'Completed',
    issuedDate: null,
    dueDate: null,
    completedDate: '8 Dec 2026',
    fields: [
      { key: 'payment_status', label: 'Status', value: 'Completed' },
      { key: 'completed_date', label: 'Completed', value: '8 Dec 2026' },
      { key: 'recipient', label: 'Recipient', value: 'North Quay Housing' },
      { key: 'amount', label: 'Amount', value: 'EUR 1,240.00' },
      { key: 'payment_reference', label: 'Payment reference', value: paymentReference },
      { key: 'transaction_id', label: 'Bank Transaction ID', value: transactionId },
    ],
    bodyNote: 'Keep this receipt for your records.',
    footerNote:
      'Harborview Bank · Electronic Transfer Services · Fictional demonstration receipt (no real personal or account data).',
  });

  const sheetB = buildBankReceipt(
    '02-sheet-b-receipt-match',
    'B',
    ref,
    'TXN-55820419',
  );

  const sheetC = buildBankReceipt(
    '03-sheet-c-receipt-one-digit-off',
    'C',
    altRef,
    options.idCollision ? ref : 'TXN-55820420',
  );

  const sheetAltBill: DemoKitSheet = {
    id: '04-alt-layout-bill',
    sheetCode: 'E1',
    role: 'bill',
    layoutVariant: 'utility-statement',
    issuer: 'Alderbrook Municipal Utilities',
    documentTitle: 'Overdue Account Statement',
    subtitle: 'Municipal Water & Sanitation Billing',
    paymentReference: '047392',
    transactionId: 'AMU-88412',
    amount: 'EUR 685.50',
    recipient: null,
    status: null,
    issuedDate: '12 Dec 2026',
    dueDate: '22 Jan 2027',
    completedDate: null,
    fields: [
      { key: 'transaction_id', label: 'Statement No', value: 'AMU-88412' },
      { key: 'payment_reference', label: 'Payment reference', value: '047392' },
      { key: 'issue_date', label: 'Issued', value: '12 Dec 2026' },
      { key: 'due_date', label: 'Due date', value: '22 Jan 2027' },
      { key: 'amount', label: 'Total Payable', value: 'EUR 685.50' },
    ],
    bodyNote:
      'Include the full six-digit payment reference (including any leading zero) when contacting Municipal Billing Services regarding this statement.',
    footerNote:
      'Alderbrook Municipal Utilities · Billing Division · Fictional demonstration statement (no real personal or account data).',
  };

  const sheetAltReceipt: DemoKitSheet = {
    id: '05-alt-layout-receipt',
    sheetCode: 'E2',
    role: 'receipt',
    layoutVariant: 'credit-union-slip',
    issuer: 'Crestline Credit Union',
    documentTitle: 'Wire Confirmation',
    subtitle: 'Member Funds Transfer Slip',
    paymentReference: '047392',
    transactionId: 'CR-774102',
    amount: 'EUR 685.50',
    recipient: 'Alderbrook Municipal Utilities',
    status: 'Completed',
    issuedDate: null,
    dueDate: null,
    completedDate: '7 Dec 2026',
    fields: [
      { key: 'transaction_id', label: 'Transaction ID', value: 'CR-774102' },
      { key: 'payment_reference', label: 'Payment Ref', value: '047392' },
      { key: 'payment_status', label: 'Status', value: 'Completed' },
      { key: 'completed_date', label: 'Completed', value: '7 Dec 2026' },
      { key: 'recipient', label: 'Recipient', value: 'Alderbrook Municipal Utilities' },
      { key: 'amount', label: 'Amount', value: 'EUR 685.50' },
    ],
    bodyNote:
      'This confirmation records outbound wire execution only. Recipient account posting is confirmed solely by the recipient.',
    footerNote:
      'Crestline Credit Union · Wire Desk · Fictional demonstration slip (no real personal or account data).',
  };

  return [sheetA, sheetB, sheetC, sheetAltBill, sheetAltReceipt];
}

function renderHousingNoticeHtml(sheet: DemoKitSheet): string {
  const rowsHtml = sheet.fields
    .map((field) => {
      const isHighlight = field.key === 'amount' || field.key === 'payment_reference';
      return `          <tr class="${isHighlight ? 'summary-row summary-row--key' : 'summary-row'}">
            <td class="summary-cell">
              <span class="field-line"><span class="field-label">${escapeHtml(field.label)}:</span> <span class="field-value">${escapeHtml(field.value)}</span></span>
            </td>
          </tr>`;
    })
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>${escapeHtml(sheet.issuer)} — ${escapeHtml(sheet.documentTitle)}</title>
  <style>
    @page { size: A4; margin: 22mm 20mm; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      color: #161616;
      font-family: Georgia, 'Times New Roman', Times, serif;
      font-size: 13pt;
      line-height: 1.55;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .page {
      max-width: 170mm;
      margin: 0 auto;
    }
    .letterhead {
      border-bottom: 2pt solid #1f2421;
      padding-bottom: 10pt;
      margin-bottom: 20pt;
    }
    .issuer {
      margin: 0;
      font-size: 20pt;
      font-weight: 700;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: #111111;
    }
    .subtitle {
      margin: 4pt 0 0;
      font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif;
      font-size: 9.5pt;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: #555555;
    }
    .doc-title {
      margin: 0 0 18pt;
      font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif;
      font-size: 13.5pt;
      font-weight: 700;
      letter-spacing: 0.1em;
      text-transform: uppercase;
      color: #1f2421;
    }
    .summary-box {
      width: 100%;
      border-collapse: collapse;
      border: 1.25pt solid #2b2b2b;
      background: #faf9f6;
      margin-bottom: 22pt;
    }
    .summary-row td {
      padding: 10pt 14pt;
      border-bottom: 0.75pt solid #d8d4cc;
    }
    .summary-row:last-child td {
      border-bottom: none;
    }
    .summary-row--key td {
      background: #f3f1eb;
    }
    .field-line {
      display: block;
      font-size: 13.5pt;
      font-variant-numeric: tabular-nums;
    }
    .field-label {
      color: #3a3a3a;
    }
    .field-value {
      font-weight: 700;
      color: #111111;
      letter-spacing: 0.02em;
    }
    .body-note {
      margin: 0 0 16pt;
      font-size: 12pt;
      color: #262626;
    }
    .enquiry-line {
      margin: 0 0 36pt;
      font-size: 12pt;
      font-style: italic;
      color: #262626;
    }
    .footer {
      border-top: 0.75pt solid #c8c4bc;
      padding-top: 10pt;
      font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif;
      font-size: 8.5pt;
      color: #666666;
    }
  </style>
</head>
<body>
  <main class="page">
    <header class="letterhead">
      <h1 class="issuer">${escapeHtml(sheet.issuer.toUpperCase())}</h1>
      <p class="subtitle">${escapeHtml(sheet.subtitle)}</p>
    </header>

    <p class="doc-title">${escapeHtml(sheet.documentTitle.toUpperCase())}</p>

    <table class="summary-box" role="presentation">
      <tbody>
${rowsHtml}
      </tbody>
    </table>

    <p class="body-note">${escapeHtml(sheet.bodyNote)}</p>
    <p class="enquiry-line">Please quote the payment reference in any enquiry.</p>

    <footer class="footer">${escapeHtml(sheet.footerNote)}</footer>
  </main>
</body>
</html>
`;
}

function renderBankReceiptHtml(sheet: DemoKitSheet): string {
  const rowsHtml = sheet.fields
    .map((field) => {
      const isMono =
        field.key === 'payment_reference' || field.key === 'transaction_id';
      const isAmount = field.key === 'amount';
      const cls = isMono
        ? 'receipt-row receipt-row--code'
        : isAmount
          ? 'receipt-row receipt-row--amount'
          : 'receipt-row';
      return `        <div class="${cls}">
          <span class="receipt-label">${escapeHtml(field.label)}:</span>
          <span class="receipt-value">${escapeHtml(field.value)}</span>
        </div>`;
    })
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>${escapeHtml(sheet.issuer)} — ${escapeHtml(sheet.documentTitle)}</title>
  <style>
    @page { size: A4; margin: 22mm 20mm; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      color: #111827;
      font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif;
      font-size: 12.5pt;
      line-height: 1.5;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .card {
      max-width: 162mm;
      margin: 8mm auto 0;
      border: 1.25pt solid #cbd5e1;
      border-radius: 6pt;
      overflow: hidden;
      background: #ffffff;
    }
    .header-bar {
      background: #1e293b;
      color: #ffffff;
      padding: 16pt 18pt;
    }
    .bank-name {
      margin: 0;
      font-size: 16pt;
      font-weight: 700;
      letter-spacing: 0.06em;
    }
    .bank-sub {
      margin: 3pt 0 0;
      font-size: 9.5pt;
      letter-spacing: 0.04em;
      color: #cbd5e1;
    }
    .receipt-body {
      padding: 18pt 18pt 14pt;
    }
    .receipt-row {
      padding: 9pt 10pt;
      border-bottom: 0.75pt solid #e2e8f0;
      font-size: 13pt;
      font-variant-numeric: tabular-nums;
    }
    .receipt-row:last-child {
      border-bottom: none;
    }
    .receipt-row--amount {
      background: #f8fafc;
    }
    .receipt-row--code {
      background: #f8fafc;
    }
    .receipt-label {
      color: #475569;
      margin-right: 4pt;
    }
    .receipt-value {
      font-weight: 700;
      color: #0f172a;
    }
    .receipt-row--code .receipt-value {
      font-family: ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace;
      font-size: 13.5pt;
      letter-spacing: 0.05em;
    }
    .record-note {
      margin: 14pt 0 0;
      padding: 0 10pt;
      font-size: 11pt;
      color: #334155;
    }
    .card-footer {
      border-top: 0.75pt solid #e2e8f0;
      background: #f8fafc;
      padding: 10pt 18pt;
      font-size: 8.5pt;
      color: #64748b;
    }
  </style>
</head>
<body>
  <section class="card">
    <header class="header-bar">
      <h1 class="bank-name">${escapeHtml(sheet.issuer.toUpperCase())} — ${escapeHtml(sheet.documentTitle.toUpperCase())}</h1>
      <p class="bank-sub">${escapeHtml(sheet.subtitle)}</p>
    </header>

    <div class="receipt-body">
      <div class="receipt-rows">
${rowsHtml}
      </div>
      <p class="record-note">${escapeHtml(sheet.bodyNote)}</p>
    </div>

    <footer class="card-footer">${escapeHtml(sheet.footerNote)}</footer>
  </section>
</body>
</html>
`;
}

function renderUtilityStatementHtml(sheet: DemoKitSheet): string {
  const byKey = new Map(sheet.fields.map((f) => [f.key, f]));
  const statementNo = byKey.get('transaction_id')!;
  const paymentRef = byKey.get('payment_reference')!;
  const issued = byKey.get('issue_date')!;
  const due = byKey.get('due_date')!;
  const totalPayable = byKey.get('amount')!;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>${escapeHtml(sheet.issuer)} — ${escapeHtml(sheet.documentTitle)}</title>
  <style>
    @page { size: A4; margin: 18mm 18mm; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      color: #141414;
      font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif;
      font-size: 11.5pt;
      line-height: 1.45;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .sheet {
      max-width: 174mm;
      margin: 0 auto;
    }
    .top-band {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      border-top: 4pt solid #0f3d3e;
      border-bottom: 1pt solid #0f3d3e;
      padding: 12pt 0;
      margin-bottom: 16pt;
    }
    .issuer {
      margin: 0;
      font-size: 16.5pt;
      font-weight: 700;
      color: #0f3d3e;
    }
    .subtitle {
      margin: 3pt 0 0;
      font-size: 9.5pt;
      color: #4a5568;
    }
    .statement-badge {
      text-align: right;
    }
    .badge-title {
      margin: 0;
      font-size: 11pt;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: #141414;
    }
    .badge-no {
      margin: 4pt 0 0;
      font-family: ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace;
      font-size: 11.5pt;
      font-weight: 700;
    }
    .grid-table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 18pt;
    }
    .grid-table th,
    .grid-table td {
      border: 1pt solid #94a3b8;
      padding: 10pt 12pt;
      text-align: left;
      vertical-align: top;
    }
    .grid-table th {
      background: #f1f5f9;
      font-size: 9pt;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: #334155;
    }
    .grid-line {
      font-size: 12.5pt;
      font-variant-numeric: tabular-nums;
    }
    .grid-label {
      color: #334155;
    }
    .grid-val {
      font-weight: 700;
      color: #0f172a;
    }
    .mono {
      font-family: ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace;
      letter-spacing: 0.05em;
    }
    .summary-strip {
      border: 1.5pt solid #0f3d3e;
      background: #f0fdfa;
      padding: 12pt 14pt;
      margin-bottom: 18pt;
      font-size: 14pt;
      font-variant-numeric: tabular-nums;
    }
    .note {
      margin: 0 0 28pt;
      font-size: 10.5pt;
      color: #334155;
    }
    .footer {
      border-top: 0.75pt solid #cbd5e1;
      padding-top: 8pt;
      font-size: 8.5pt;
      color: #64748b;
    }
  </style>
</head>
<body>
  <main class="sheet">
    <header class="top-band">
      <div>
        <h1 class="issuer">${escapeHtml(sheet.issuer)}</h1>
        <p class="subtitle">${escapeHtml(sheet.subtitle)}</p>
      </div>
      <div class="statement-badge">
        <p class="badge-title">${escapeHtml(sheet.documentTitle)}</p>
        <p class="badge-no">${escapeHtml(statementNo.label)}: ${escapeHtml(statementNo.value)}</p>
      </div>
    </header>

    <table class="grid-table">
      <thead>
        <tr>
          <th colspan="2">Account &amp; Billing Schedule</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td colspan="2" class="grid-line">
            <span class="grid-label">${escapeHtml(paymentRef.label)}:</span>
            <span class="grid-val mono">${escapeHtml(paymentRef.value)}</span>
          </td>
        </tr>
        <tr>
          <td colspan="2" class="grid-line">
            <span class="grid-label">${escapeHtml(issued.label)}:</span>
            <span class="grid-val">${escapeHtml(issued.value)}</span>
          </td>
        </tr>
        <tr>
          <td colspan="2" class="grid-line">
            <span class="grid-label">${escapeHtml(due.label)}:</span>
            <span class="grid-val">${escapeHtml(due.value)}</span>
          </td>
        </tr>
        <tr>
          <td colspan="2" class="grid-line">
            <span class="grid-label">Service Period:</span>
            <span class="grid-val">October – December 2026 (Quarterly Residential Account)</span>
          </td>
        </tr>
      </tbody>
    </table>

    <div class="summary-strip">
      <span class="grid-label">${escapeHtml(totalPayable.label)}:</span>
      <span class="grid-val">${escapeHtml(totalPayable.value)}</span>
    </div>

    <p class="note">${escapeHtml(sheet.bodyNote)}</p>

    <footer class="footer">${escapeHtml(sheet.footerNote)}</footer>
  </main>
</body>
</html>
`;
}

function renderCreditUnionSlipHtml(sheet: DemoKitSheet): string {
  const byKey = new Map(sheet.fields.map((f) => [f.key, f]));
  const txnId = byKey.get('transaction_id')!;
  const payRef = byKey.get('payment_reference')!;
  const status = byKey.get('payment_status')!;
  const completed = byKey.get('completed_date')!;
  const recipient = byKey.get('recipient')!;
  const amount = byKey.get('amount')!;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>${escapeHtml(sheet.issuer)} — ${escapeHtml(sheet.documentTitle)}</title>
  <style>
    @page { size: A4; margin: 22mm 20mm; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      color: #111111;
      font-family: ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace;
      font-size: 11.5pt;
      line-height: 1.45;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .slip {
      max-width: 164mm;
      margin: 12mm auto 0;
      border: 1.5pt dashed #3f3f46;
      padding: 16pt 18pt;
      background: #fafafa;
    }
    .slip-header {
      border-bottom: 1.5pt solid #18181b;
      padding-bottom: 8pt;
      margin-bottom: 12pt;
    }
    .cu-name {
      margin: 0;
      font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif;
      font-size: 15pt;
      font-weight: 700;
      letter-spacing: 0.03em;
    }
    .cu-title {
      margin: 2pt 0 0;
      font-size: 10pt;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: #3f3f46;
    }
    .dense-pair {
      padding: 8pt 10pt;
      margin-bottom: 10pt;
      border: 1pt solid #a1a1aa;
      background: #ffffff;
      font-size: 12pt;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .sep {
      display: inline-block;
      margin: 0 8pt;
      color: #71717a;
    }
    .slip-row {
      padding: 6pt 4pt;
      border-bottom: 0.75pt dotted #a1a1aa;
      font-size: 12pt;
      font-variant-numeric: tabular-nums;
    }
    .slip-row:last-child {
      border-bottom: none;
    }
    .lbl {
      color: #3f3f46;
    }
    .val {
      font-weight: 700;
      color: #09090b;
    }
    .slip-note {
      margin: 12pt 0 0;
      font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif;
      font-size: 9.5pt;
      color: #3f3f46;
    }
    .slip-footer {
      margin-top: 10pt;
      padding-top: 8pt;
      border-top: 1pt solid #d4d4d8;
      font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif;
      font-size: 8.5pt;
      color: #52525b;
    }
  </style>
</head>
<body>
  <section class="slip">
    <header class="slip-header">
      <h1 class="cu-name">${escapeHtml(sheet.issuer)}</h1>
      <p class="cu-title">${escapeHtml(sheet.documentTitle)} · ${escapeHtml(sheet.subtitle)}</p>
    </header>

    <div class="dense-pair">
      <span class="lbl">${escapeHtml(txnId.label)}:</span> <span class="val">${escapeHtml(txnId.value)}</span><span class="sep">|</span><span class="lbl">${escapeHtml(payRef.label)}:</span> <span class="val">${escapeHtml(payRef.value)}</span>
    </div>

    <div class="slip-rows">
      <div class="slip-row"><span class="lbl">${escapeHtml(status.label)}:</span> <span class="val">${escapeHtml(status.value)}</span></div>
      <div class="slip-row"><span class="lbl">${escapeHtml(completed.label)}:</span> <span class="val">${escapeHtml(completed.value)}</span></div>
      <div class="slip-row"><span class="lbl">${escapeHtml(recipient.label)}:</span> <span class="val">${escapeHtml(recipient.value)}</span></div>
      <div class="slip-row"><span class="lbl">${escapeHtml(amount.label)}:</span> <span class="val">${escapeHtml(amount.value)}</span></div>
    </div>

    <p class="slip-note">${escapeHtml(sheet.bodyNote)}</p>
    <footer class="slip-footer">${escapeHtml(sheet.footerNote)}</footer>
  </section>
</body>
</html>
`;
}

/**
 * Render a single demo kit sheet to a self-contained printable A4 HTML document.
 */
export function renderSheetHtml(sheet: DemoKitSheet): string {
  switch (sheet.layoutVariant) {
    case 'housing-notice':
      return renderHousingNoticeHtml(sheet);
    case 'bank-receipt':
      return renderBankReceiptHtml(sheet);
    case 'utility-statement':
      return renderUtilityStatementHtml(sheet);
    case 'credit-union-slip':
      return renderCreditUnionSlipHtml(sheet);
  }
}

/**
 * Render the printable desk setup and blind envelope guide (`00-envelopes-guide`).
 */
export function renderEnvelopeGuideHtml(
  sheets: readonly DemoKitSheet[],
  options: DemoKitOptions = {},
): string {
  const ref = (options.ref ?? sheets[0]?.paymentReference ?? DEFAULT_PAYMENT_REFERENCE).trim();
  const altRef = (options.altRef ?? sheets[2]?.paymentReference ?? flipLastDigit(ref)).trim();

  const inventoryRows = sheets
    .map(
      (s) => `        <tr>
          <td class="mono">${escapeHtml(s.id)}</td>
          <td>${escapeHtml(s.sheetCode)} · ${escapeHtml(s.issuer)} (${escapeHtml(s.documentTitle)})</td>
          <td class="mono">${escapeHtml(s.amount)}</td>
          <td class="mono">${escapeHtml(s.paymentReference)}</td>
        </tr>`,
    )
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>PlainPaper V3 — Physical Demo Kit &amp; Envelopes Guide</title>
  <style>
    @page { size: A4; margin: 14mm 16mm; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      color: #18181b;
      font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif;
      font-size: 9.8pt;
      line-height: 1.4;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .guide {
      max-width: 178mm;
      margin: 0 auto;
    }
    h1 {
      margin: 0 0 3pt;
      font-size: 15.5pt;
      color: #09090b;
    }
    .lead {
      margin: 0 0 10pt;
      color: #3f3f46;
      font-size: 9.8pt;
    }
    h2 {
      margin: 11pt 0 5pt;
      font-size: 11pt;
      border-bottom: 1pt solid #d4d4d8;
      padding-bottom: 2pt;
      color: #18181b;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin: 6pt 0 8pt;
      font-size: 9pt;
    }
    th, td {
      border: 0.75pt solid #d4d4d8;
      padding: 4.5pt 7pt;
      text-align: left;
    }
    th {
      background: #f4f4f5;
      font-weight: 700;
    }
    .mono {
      font-family: ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace;
    }
    ol, ul {
      margin: 4pt 0 8pt;
      padding-left: 16pt;
    }
    li {
      margin-bottom: 3.5pt;
    }
    .callout {
      border-left: 3pt solid #18181b;
      background: #f4f4f5;
      padding: 7pt 10pt;
      margin: 9pt 0;
      font-size: 9.8pt;
    }
    .footer {
      margin-top: 10pt;
      padding-top: 6pt;
      border-top: 0.75pt solid #d4d4d8;
      font-size: 8pt;
      color: #52525b;
    }
  </style>
</head>
<body>
  <main class="guide">
    <h1>PlainPaper V3 — Physical Demo Kit Guide</h1>
    <p class="lead">One digit changes the answer. All sheets are fictional and contain zero real personal or account data.</p>

    <h2>1. Printed kit inventory</h2>
    <table>
      <thead>
        <tr>
          <th>File</th>
          <th>Document</th>
          <th>Amount</th>
          <th>Payment ref</th>
        </tr>
      </thead>
      <tbody>
${inventoryRows}
      </tbody>
    </table>

    <h2>2. Blind envelope setup</h2>
    <ol>
      <li>Print all five sheets at 100% scale on plain matte A4 paper (no gloss sleeves).</li>
      <li>Place <strong>02-sheet-b-receipt-match</strong> (ref <span class="mono">${escapeHtml(ref)}</span>) and <strong>03-sheet-c-receipt-one-digit-off</strong> (ref <span class="mono">${escapeHtml(altRef)}</span>) into two separate unmarked envelopes.</li>
      <li>Notice that B and C look identical at a glance: same bank, date, recipient, status, and amount, differing only in payment reference and bank transaction ID.</li>
      <li>Ask a second person or judge to pick the envelope order so the test stays genuinely blind.</li>
    </ol>

    <h2>3. Live run sequence (A+B &rarr; replace B with C &rarr; restore B &rarr; review)</h2>
    <ol>
      <li><strong>Frame the problem:</strong> Hold Sheet A and both receipts side by side to show the identical <span class="mono">EUR 1,240.00</span> amount.</li>
      <li><strong>Shoot A + B:</strong> Photograph Sheet A in the Bill slot and Sheet B in the Receipt slot. Confirm matching fields appear without a “paid” verdict, and review of the cautious reconciliation request becomes available.</li>
      <li><strong>Replace B with C:</strong> Swap only the receipt photo with Sheet C. The previous draft and approval vanish immediately, and PlainPaper highlights <span class="mono">${escapeHtml(ref)}</span> versus <span class="mono">${escapeHtml(altRef)}</span> with the differing digit marked.</li>
      <li><strong>Restore B &rarr; review:</strong> Restore Sheet B. Fresh review and approval are required before copying or printing.</li>
    </ol>

    <div class="callout">
      <strong>Keep the bottom line visible throughout:</strong> “${escapeHtml(DEMO_BOTTOM_LINE)}”
    </div>

    <h2>4. Skeptical judge follow-ups</h2>
    <ul>
      <li><strong>“A regex could do this”:</strong> Test <strong>04-alt-layout-bill</strong> with <strong>05-alt-layout-receipt</strong> (different layout, leading-zero reference <span class="mono">047392</span>, and <span class="mono">Transaction ID: CR-774102</span> printed right beside <span class="mono">Payment Ref: 047392</span>).</li>
      <li><strong>“You hardcoded those documents”:</strong> Regenerate with an unseen judge-chosen reference via <span class="mono">node scripts/print-v3-demo-kit.ts --ref &lt;digits&gt;</span> or use Paper Lab.</li>
      <li><strong>Photography tips:</strong> Even room light, no glare over the numbers, camera parallel to the sheet, full text block inside the frame.</li>
    </ul>

    <footer class="footer">PlainPaper V3 Physical Demo Kit · Generated with zero real personal or account data.</footer>
  </main>
</body>
</html>
`;
}

/**
 * Parse CLI arguments for `scripts/print-v3-demo-kit.ts`.
 */
export function parseCliArgs(argv: readonly string[]): DemoKitCliOptions {
  let outDir = DEFAULT_DEMO_KIT_OUT_DIR;
  let ref = DEFAULT_PAYMENT_REFERENCE;
  let altRefExplicit: string | undefined;
  let htmlOnly = false;
  let idCollision = false;

  const readValue = (index: number, flag: string): string => {
    const next = argv[index + 1];
    if (next === undefined || next.startsWith('--')) {
      throw new Error(`Missing value for ${flag}`);
    }
    return next;
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--html-only') {
      htmlOnly = true;
    } else if (arg === '--id-collision') {
      idCollision = true;
    } else if (arg === '--out') {
      outDir = readValue(i, '--out');
      i += 1;
    } else if (arg.startsWith('--out=')) {
      outDir = arg.slice('--out='.length);
    } else if (arg === '--ref') {
      ref = readValue(i, '--ref');
      i += 1;
    } else if (arg.startsWith('--ref=')) {
      ref = arg.slice('--ref='.length);
    } else if (arg === '--alt-ref') {
      altRefExplicit = readValue(i, '--alt-ref');
      i += 1;
    } else if (arg.startsWith('--alt-ref=')) {
      altRefExplicit = arg.slice('--alt-ref='.length);
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        [
          'Usage: node scripts/print-v3-demo-kit.ts [options]',
          '',
          'Options:',
          '  --id-collision      Put the bill reference in C’s transaction ID, not its payment reference',
          `  --out <dir>         Output directory (default: ${DEFAULT_DEMO_KIT_OUT_DIR})`,
          `  --ref <reference>   Payment reference for sheets A & B (default: ${DEFAULT_PAYMENT_REFERENCE})`,
          '  --alt-ref <flipped> Payment reference for sheet C (default: last digit flipped)',
          '  --html-only         Write clean .html files without launching Chromium',
        ].join('\n'),
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  const trimmedOutDir = outDir.trim();
  if (!trimmedOutDir) {
    throw new Error('Output directory (--out) cannot be empty.');
  }
  const trimmedRef = ref.trim();
  if (!trimmedRef) {
    throw new Error('Payment reference (--ref) cannot be empty.');
  }
  const trimmedAltRef = (altRefExplicit ?? flipLastDigit(trimmedRef)).trim();
  if (!trimmedAltRef) {
    throw new Error('Alternate payment reference (--alt-ref) cannot be empty.');
  }
  if (trimmedAltRef === trimmedRef) {
    throw new Error('Alternate payment reference (--alt-ref) must differ from --ref.');
  }

  return {
    outDir: trimmedOutDir,
    ref: trimmedRef,
    altRef: trimmedAltRef,
    ...(idCollision ? { idCollision } : {}),
    htmlOnly,
  };
}

/**
 * Generate HTML (and by default A4 PDFs via Playwright Chromium) for the full
 * V3 physical demo kit.
 */
export async function generateV3DemoKit(
  options: DemoKitCliOptions,
): Promise<GeneratedDemoKitResult> {
  const outDir = resolve(options.outDir);
  mkdirSync(outDir, { recursive: true });

  const sheets = buildV3DemoKitSheets({
    idCollision: options.idCollision,
    ref: options.ref,
    altRef: options.altRef,
  });

  const documents: Array<{ id: string; html: string }> = [
    {
      id: '00-envelopes-guide',
      html: renderEnvelopeGuideHtml(sheets, {
        ref: options.ref,
        altRef: options.altRef,
      }),
    },
    ...sheets.map((sheet) => ({
      id: sheet.id,
      html: renderSheetHtml(sheet),
    })),
  ];

  const htmlFiles: string[] = [];
  for (const doc of documents) {
    const htmlPath = join(outDir, `${doc.id}.html`);
    writeFileSync(htmlPath, doc.html, 'utf8');
    htmlFiles.push(htmlPath);
  }

  const pdfFiles: string[] = [];
  if (!options.htmlOnly) {
    const require = createRequire(new URL('../app/package.json', import.meta.url));
    const { chromium } = require('playwright') as typeof import('playwright');
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      for (const doc of documents) {
        const pdfPath = join(outDir, `${doc.id}.pdf`);
        await page.setContent(doc.html, { waitUntil: 'load' });
        await page.pdf({
          path: pdfPath,
          format: 'A4',
          printBackground: true,
          preferCSSPageSize: true,
        });
        pdfFiles.push(pdfPath);
      }
    } finally {
      await browser.close();
    }
  }

  return {
    outDir,
    ref: options.ref,
    altRef: options.altRef,
    htmlFiles,
    pdfFiles,
  };
}

const isDirectRun =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isDirectRun) {
  const cliOptions = parseCliArgs(process.argv.slice(2));
  const result = await generateV3DemoKit(cliOptions);
  for (const filePath of result.htmlFiles) {
    console.log(filePath);
  }
  for (const filePath of result.pdfFiles) {
    console.log(filePath);
  }
}
