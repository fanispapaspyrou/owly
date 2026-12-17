import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';

import {
  buildPaperLabDocumentSpec,
  DEFAULT_PAPER_LAB_CONFIG,
  flipReferenceDigit,
  formatEuroAmount,
  generateUnseenReference,
  PAPER_LAB_HEIGHT,
  PAPER_LAB_WIDTH,
  parseEuroInputToCents,
  renderPaperLabPngBlob,
  renderPaperLabToCanvas,
} from '../app/src/lib/case/paper-lab-render.ts';
import type { PaperLabConfig } from '../app/src/lib/case/paper-lab-render.ts';
import { readCaseDocument, releaseCaseDocumentMedia } from '../app/src/lib/case/read.ts';
import {
  CASE_CONTRACT_VERSION,
  CASE_READ_ENDPOINT,
  CASE_ROLE_HEADER,
} from '../app/src/lib/case/types.ts';
import type { CaseReadApiResponse } from '../app/src/lib/case/types.ts';

/* ------------------------------------------------------------------------- */
/* Helpers                                                                   */
/* ------------------------------------------------------------------------- */

function makeMinimalPngBytes(width = PAPER_LAB_WIDTH, height = PAPER_LAB_HEIGHT, seed = 42): Uint8Array {
  const b = Buffer.alloc(41);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write('IHDR', 12, 'ascii');
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  b[24] = 8;
  b[25] = 2;
  b.writeUInt32BE(seed, 33);
  return new Uint8Array(b);
}

function collectAllKeys(value: unknown, out = new Set<string>()): Set<string> {
  if (!value || typeof value !== 'object') return out;
  if (Array.isArray(value)) {
    for (const item of value) collectAllKeys(item, out);
    return out;
  }
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out.add(k);
    collectAllKeys(v, out);
  }
  return out;
}

/* ------------------------------------------------------------------------- */
/* 1. Unseen judge-chosen reference & leading zeros                          */
/* ------------------------------------------------------------------------- */

test('unseen judge-chosen reference appears verbatim on both Bill and Receipt specs preserving leading zeros', () => {
  const config: PaperLabConfig = {
    ...DEFAULT_PAPER_LAB_CONFIG,
    billReference: '093417',
    receiptReference: '093417',
  };

  for (const layout of ['standard', 'alternate'] as const) {
    const billSpec = buildPaperLabDocumentSpec({ ...config, layout }, 'bill');
    const receiptSpec = buildPaperLabDocumentSpec({ ...config, layout }, 'receipt');

    const billText = billSpec.lines.map((l) => l.text).join('\n');
    const receiptText = receiptSpec.lines.map((l) => l.text).join('\n');

    assert.ok(billText.includes('093417'), `${layout} bill must include verbatim 093417`);
    assert.ok(receiptText.includes('093417'), `${layout} receipt must include verbatim 093417`);
    assert.equal(billText.includes('842719'), false, `${layout} bill must not leak default 842719`);
    assert.equal(receiptText.includes('842719'), false, `${layout} receipt must not leak default 842719`);
  }
});

test('generateUnseenReference always returns 6 digits preserving leading zeros and avoids built-in demo refs', () => {
  const seen = new Set<string>();
  let sawLeadingZero = false;

  for (let seed = 0; seed < 200; seed++) {
    const ref = generateUnseenReference(seed);
    assert.match(ref, /^\d{6}$/, `Expected 6-digit reference, got ${ref}`);
    assert.notEqual(ref, '842719');
    assert.notEqual(ref, '842718');
    if (ref.startsWith('0')) sawLeadingZero = true;
    seen.add(ref);
  }

  assert.ok(sawLeadingZero, 'Seeded generator should preserve leading zeros when generated');
  assert.ok(seen.size > 150, 'Seeded generator should produce varied references');

  // Unseeded call also produces a valid unseen 6-digit token
  const randomRef = generateUnseenReference();
  assert.match(randomRef, /^\d{6}$/);
  assert.notEqual(randomRef, '842719');
  assert.notEqual(randomRef, '842718');
});

/* ------------------------------------------------------------------------- */
/* 2. Single-digit flip without dropping leading zeros or altering length    */
/* ------------------------------------------------------------------------- */

test('flipReferenceDigit flips any single index cleanly across digits, wrapping, leading zeros, and letters', () => {
  // Leading zero preserved when flipping non-zero index
  assert.equal(flipReferenceDigit('093417', 5, 1), '093418');
  assert.equal(flipReferenceDigit('093417', 5, -1), '093416');

  // Flipping the leading zero itself wraps cleanly
  assert.equal(flipReferenceDigit('093417', 0, 1), '193417');
  assert.equal(flipReferenceDigit('093417', 0, -1), '993417');

  // Wrapping 9 -> 0 preserves full length and creates leading zeros cleanly
  assert.equal(flipReferenceDigit('993417', 0, 1), '093417');
  assert.equal(flipReferenceDigit('000009', 5, 1), '000000');

  // Only the chosen index changes
  const original = '048291';
  for (let idx = 0; idx < original.length; idx++) {
    const flipped = flipReferenceDigit(original, idx, 1);
    assert.equal(flipped.length, original.length);
    let diffCount = 0;
    for (let j = 0; j < original.length; j++) {
      if (flipped[j] !== original[j]) {
        diffCount++;
        assert.equal(j, idx);
      }
    }
    assert.equal(diffCount, 1);
  }

  // Letters step cleanly and non-alphanumeric separators stay intact
  assert.equal(flipReferenceDigit('AB-09z', 0, 1), 'BB-09z');
  assert.equal(flipReferenceDigit('AZ-09z', 1, 1), 'AA-09z');
  assert.equal(flipReferenceDigit('AB-09z', 5, 1), 'AB-09a');
  assert.equal(flipReferenceDigit('AB-09z', 2, 1), 'AB-09z');

  // Out-of-bounds indices are safe no-ops
  assert.equal(flipReferenceDigit('093417', -1, 1), '093417');
  assert.equal(flipReferenceDigit('093417', 6, 1), '093417');
  assert.equal(flipReferenceDigit('', 0, 1), '');
});

/* ------------------------------------------------------------------------- */
/* 3. Amount formatting & single-sheet targeting (including +1 cent)         */
/* ------------------------------------------------------------------------- */

test('amount editing including +1 cent updates only the targeted sheet', () => {
  assert.equal(formatEuroAmount(124000), 'EUR 1,240.00');
  assert.equal(formatEuroAmount(124001), 'EUR 1,240.01');
  assert.equal(formatEuroAmount(50), 'EUR 0.50');
  assert.equal(formatEuroAmount(100000000), 'EUR 1,000,000.00');

  const config: PaperLabConfig = {
    ...DEFAULT_PAPER_LAB_CONFIG,
    billAmountCents: 124000,
    receiptAmountCents: 124001,
  };

  const billText = buildPaperLabDocumentSpec(config, 'bill')
    .lines.map((l) => l.text)
    .join('\n');
  const receiptText = buildPaperLabDocumentSpec(config, 'receipt')
    .lines.map((l) => l.text)
    .join('\n');

  assert.ok(billText.includes('EUR 1,240.00'));
  assert.equal(billText.includes('EUR 1,240.01'), false);
  assert.ok(receiptText.includes('EUR 1,240.01'));
  assert.equal(receiptText.includes('EUR 1,240.00'), false);
});

/* ------------------------------------------------------------------------- */
/* 4. Standard vs alternate layout & zero hidden truth/metadata              */
/* ------------------------------------------------------------------------- */

test('standard and alternate layouts have distinct issuers, distracting IDs, side-by-side txn/ref, and zero truth leakage', () => {
  const stdConfig: PaperLabConfig = {
    ...DEFAULT_PAPER_LAB_CONFIG,
    billReference: '093417',
    receiptReference: '093417',
    layout: 'standard',
  };
  const altConfig: PaperLabConfig = {
    ...stdConfig,
    layout: 'alternate',
  };

  const stdBill = buildPaperLabDocumentSpec(stdConfig, 'bill');
  const stdReceipt = buildPaperLabDocumentSpec(stdConfig, 'receipt');
  const altBill = buildPaperLabDocumentSpec(altConfig, 'bill');
  const altReceipt = buildPaperLabDocumentSpec(altConfig, 'receipt');

  // Distinct issuers and banks
  assert.equal(stdBill.title, 'North Quay Housing');
  assert.equal(stdReceipt.title, 'Harborview Bank');
  assert.equal(altBill.title, 'Alderbrook Municipal Utilities');
  assert.equal(altReceipt.title, 'Crestline Credit Union');
  assert.notEqual(stdBill.title, altBill.title);
  assert.notEqual(stdReceipt.title, altReceipt.title);

  // Distinct clearly labelled distracting IDs
  const stdBillText = stdBill.lines.map((l) => l.text).join('\n');
  const stdReceiptText = stdReceipt.lines.map((l) => l.text).join('\n');
  const altBillText = altBill.lines.map((l) => l.text).join('\n');
  const altReceiptText = altReceipt.lines.map((l) => l.text).join('\n');

  assert.ok(stdBillText.includes('Notice ID: NQH-2026-99104'));
  assert.ok(stdReceiptText.includes('Bank Transaction ID: TXN-55820419'));
  assert.ok(altBillText.includes('Notice ID: AMU-2026-44018'));
  assert.ok(altReceiptText.includes('Transaction ID: CR-774102'));

  // Alternate receipt prints Transaction ID directly beside Payment Ref on one line
  const sideBySideLine = altReceipt.lines.find(
    (l) => l.text.includes('Transaction ID: CR-774102') && l.text.includes('Payment Ref: 093417'),
  );
  assert.ok(
    sideBySideLine,
    'Alternate layout receipt must print Transaction ID: CR-774102 right beside Payment Ref',
  );

  // Strict integrity check: ZERO expected verdicts, answer keys, or hidden truth keys anywhere in any spec
  const forbiddenKeyRe =
    /(expected|verdict|answer|truth|match|conflict|outcome|flag|secret|override|bypass|paper_lab)/i;
  for (const spec of [stdBill, stdReceipt, altBill, altReceipt]) {
    const keys = collectAllKeys(spec);
    for (const key of keys) {
      assert.equal(
        forbiddenKeyRe.test(key),
        false,
        `Spec must not contain hidden truth or metadata key "${key}"`,
      );
    }
  }
});

/* ------------------------------------------------------------------------- */
/* 5. Canvas drawing & PNG Blob rendering                                    */
/* ------------------------------------------------------------------------- */

test('renderPaperLabToCanvas and renderPaperLabPngBlob draw every line at high DPI and return a raw image/png Blob', async () => {
  const pngBytes = makeMinimalPngBytes(PAPER_LAB_WIDTH, PAPER_LAB_HEIGHT, 99);
  const drawnTexts: string[] = [];
  let canvasWidth = 0;
  let canvasHeight = 0;
  let requestedMime = '';

  const mockCtx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    save() {},
    restore() {},
    fillRect() {},
    strokeRect() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    stroke() {},
    setLineDash() {},
    fillText(text: string) {
      drawnTexts.push(text);
    },
  };

  const mockCanvas = {
    get width() {
      return canvasWidth;
    },
    set width(w: number) {
      canvasWidth = w;
    },
    get height() {
      return canvasHeight;
    },
    set height(h: number) {
      canvasHeight = h;
    },
    getContext(kind: string) {
      return kind === '2d' ? mockCtx : null;
    },
    toBlob(cb: (blob: Blob | null) => void, mime?: string) {
      requestedMime = mime ?? '';
      cb(new Blob([pngBytes], { type: 'image/png' }));
    },
  } as unknown as HTMLCanvasElement;

  const mockDoc = {
    createElement(tag: string) {
      assert.equal(tag, 'canvas');
      return mockCanvas;
    },
  } as unknown as Document;

  const config: PaperLabConfig = {
    ...DEFAULT_PAPER_LAB_CONFIG,
    billReference: '093417',
    receiptReference: '093418',
    layout: 'alternate',
  };

  const spec = buildPaperLabDocumentSpec(config, 'receipt');
  renderPaperLabToCanvas(mockCanvas, spec);
  assert.equal(canvasWidth, PAPER_LAB_WIDTH);
  assert.equal(canvasHeight, PAPER_LAB_HEIGHT);
  assert.deepEqual(
    drawnTexts,
    spec.lines.map((l) => l.text),
  );

  drawnTexts.length = 0;
  const blob = await renderPaperLabPngBlob(config, 'receipt', mockDoc);
  assert.equal(requestedMime, 'image/png');
  assert.equal(blob.type, 'image/png');
  assert.equal(blob.size, pngBytes.byteLength);
  // Zero own enumerable metadata properties attached to the Blob
  assert.deepEqual(Object.keys(blob), []);

  const outBytes = new Uint8Array(await blob.arrayBuffer());
  assert.equal(Buffer.compare(Buffer.from(outBytes), Buffer.from(pngBytes)), 0);
});

/* ------------------------------------------------------------------------- */
/* 6. Pathway equivalence & zero leakage over POST /api/case/read            */
/* ------------------------------------------------------------------------- */

test('pathway equivalence: Paper Lab Blob vs manual PNG File send identical HTTP bytes/headers and yield identical CaseDocument identity', async () => {
  const pngBytes = makeMinimalPngBytes(PAPER_LAB_WIDTH, PAPER_LAB_HEIGHT, 777);
  const pngBase64 = Buffer.from(pngBytes).toString('base64');

  const ocrText = [
    'CRESTLINE CREDIT UNION',
    'Transfer Status: Completed',
    'Settlement Date: December 8, 2026',
    'Payee: Alderbrook Municipal Utilities',
    'Amount Paid: EUR 1,240.00',
    'Transaction ID: CR-774102 | Payment Ref: 093417',
  ].join('\n');

  const refStart = ocrText.indexOf('093417');
  const refEnd = refStart + '093417'.length;
  const ctxStart = ocrText.indexOf('Transaction ID: CR-774102 | Payment Ref: 093417');
  const ctxEnd = ctxStart + 'Transaction ID: CR-774102 | Payment Ref: 093417'.length;

  interface CapturedRequest {
    url: string;
    method: string;
    headers: Record<string, string>;
    bodyBytes: Buffer;
  }

  const captured: CapturedRequest[] = [];

  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const rawHeaders = new Headers(init?.headers);
    const headers: Record<string, string> = {};
    rawHeaders.forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });

    const bodyInput = init?.body;
    assert.ok(bodyInput instanceof Blob, 'Request body must be a raw image Blob/File');
    const bodyBytes = Buffer.from(await bodyInput.arrayBuffer());
    captured.push({ url, method, headers, bodyBytes });

    // Server derives immutable identity purely from raw incoming bytes — never from intake mode.
    const digest = createHash('sha256').update(bodyBytes).digest('hex');
    const docId = `sha256:${digest.slice(0, 16)}`;

    const wire: CaseReadApiResponse = {
      contract_version: CASE_CONTRACT_VERSION,
      ok: true,
      document: {
        id: docId,
        contentDigest: digest,
        role: 'receipt',
        detectedRole: 'receipt',
        sourceLabel: 'Uploaded receipt PNG',
        origin: { mode: 'live', intake: 'photo' },
        readStatus: 'ready',
        ocr: {
          text: ocrText,
          lines: [
            {
              start: ctxStart,
              end: ctxEnd,
              rect: { x: 0.1, y: 0.52, width: 0.8, height: 0.04 },
            },
          ],
          language: 'en',
          averageConfidence: 0.98,
        },
        image: {
          image_base64: pngBase64,
          mime_type: 'image/png',
          width: PAPER_LAB_WIDTH,
          height: PAPER_LAB_HEIGHT,
        },
        facts: [
          {
            id: `${docId}:payment_reference:0`,
            documentId: docId,
            field: 'payment_reference',
            status: 'anchored',
            rawValue: '093417',
            labelQuote: 'Payment Ref: ',
            typedValue: { kind: 'reference', verbatim: '093417' },
            anchor: {
              valueSpan: {
                excerpt: '093417',
                start: refStart,
                end: refEnd,
                bounds: { x: 0.1, y: 0.52, width: 0.8, height: 0.04 },
              },
              contextSpan: {
                excerpt: 'Transaction ID: CR-774102 | Payment Ref: 093417',
                start: ctxStart,
                end: ctxEnd,
                bounds: { x: 0.1, y: 0.52, width: 0.8, height: 0.04 },
              },
              bounds: { x: 0.1, y: 0.52, width: 0.8, height: 0.04 },
              lines: [
                {
                  start: ctxStart,
                  end: ctxEnd,
                  rect: { x: 0.1, y: 0.52, width: 0.8, height: 0.04 },
                },
              ],
            },
          },
        ],
        issues: [],
        injectionSpans: [],
        receipt: {
          ocr_ms: 85,
          extract_ms: 410,
          skeptic_ms: 390,
          verify_ms: 4,
          total_ms: 510,
          extract_model: 'accounts/fireworks/models/test-extractor',
          skeptic_model: 'accounts/fireworks/models/test-skeptic',
          cost_usd: 0.0007,
          retries: 0,
          extractorStatus: 'completed',
          skeptic: { status: 'completed', findings: [] },
        },
      },
    };

    return new Response(JSON.stringify(wire), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };

  let urlCounter = 0;
  const revokedUrls: string[] = [];
  const createObjectURL = () => `blob:test-case-lab-${++urlCounter}`;
  const revokeObjectURL = (url: string) => {
    revokedUrls.push(url);
  };

  const paperLabBlob = new Blob([pngBytes], { type: 'image/png' });
  const manualUploadFile = new File([pngBytes], 'manual.png', { type: 'image/png' });

  const [labResult, manualResult] = await Promise.all([
    readCaseDocument(paperLabBlob, 'receipt', {
      intake: 'paper_lab',
      fetchImpl,
      createObjectURL,
    }),
    readCaseDocument(manualUploadFile, 'receipt', {
      intake: 'photo',
      fetchImpl,
      createObjectURL,
    }),
  ]);

  assert.equal(captured.length, 2);
  const [labReq, manualReq] = captured;

  // 1. Identical URL & HTTP method
  assert.equal(labReq.url, CASE_READ_ENDPOINT);
  assert.equal(manualReq.url, CASE_READ_ENDPOINT);
  assert.equal(labReq.method, 'POST');
  assert.equal(manualReq.method, 'POST');

  // 2. Strictly identical headers — NO extra headers, NO paper_lab flags, NO answer keys
  assert.deepEqual(Object.keys(labReq.headers).sort(), [
    'accept',
    'content-type',
    CASE_ROLE_HEADER,
  ]);
  assert.deepEqual(labReq.headers, manualReq.headers);
  assert.equal(labReq.headers['content-type'], 'image/png');
  assert.equal(labReq.headers[CASE_ROLE_HEADER], 'receipt');

  // 3. Byte-for-byte identical HTTP request body
  assert.equal(Buffer.compare(labReq.bodyBytes, manualReq.bodyBytes), 0);
  assert.equal(Buffer.compare(labReq.bodyBytes, Buffer.from(pngBytes)), 0);

  // 4. Both reads succeed and yield identical contentDigest, immutable document ID, and facts
  assert.equal(labResult.ok, true);
  assert.equal(manualResult.ok, true);
  if (!labResult.ok || !manualResult.ok) return;

  assert.equal(labResult.document.contentDigest, manualResult.document.contentDigest);
  assert.equal(labResult.document.id, manualResult.document.id);
  assert.deepEqual(labResult.document.facts, manualResult.document.facts);
  assert.equal(labResult.document.detectedRole, manualResult.document.detectedRole);
  assert.equal(labResult.document.readStatus, manualResult.document.readStatus);

  // Local client provenance records intake accurately without ever transmitting it
  assert.deepEqual(labResult.document.origin, { mode: 'live', intake: 'paper_lab' });
  assert.deepEqual(manualResult.document.origin, { mode: 'live', intake: 'photo' });

  releaseCaseDocumentMedia(labResult.document, revokeObjectURL);
  releaseCaseDocumentMedia(manualResult.document, revokeObjectURL);
  assert.equal(revokedUrls.length, 2);
});

test('parseEuroInputToCents handles dot and European comma decimals and rejects ambiguous/invalid values', () => {
  assert.equal(parseEuroInputToCents('1240.00'), 124000);
  assert.equal(parseEuroInputToCents('1,240.50'), 124050);
  assert.equal(parseEuroInputToCents('1240'), 124000);
  assert.equal(parseEuroInputToCents('1240,50'), 124050);
  assert.equal(parseEuroInputToCents('1.240,50'), 124050);
  assert.equal(parseEuroInputToCents('12,50'), 1250);
  assert.equal(parseEuroInputToCents('1,24'), 124);
  assert.equal(parseEuroInputToCents('0.01'), 1);

  assert.equal(parseEuroInputToCents(''), null);
  assert.equal(parseEuroInputToCents('0'), null);
  assert.equal(parseEuroInputToCents('0.00'), null);
  assert.equal(parseEuroInputToCents('-10.00'), null);
  assert.equal(parseEuroInputToCents('1,2'), null);
  assert.equal(parseEuroInputToCents('1,240,50'), null);
  assert.equal(parseEuroInputToCents('12,34,56'), null);
  assert.equal(parseEuroInputToCents('1000000.00'), null);
  assert.equal(parseEuroInputToCents('abc'), null);
});
