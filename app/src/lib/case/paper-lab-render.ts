/**
 * Pure, browser-safe document specification and canvas PNG renderer for
 * Owly V3 Paper Lab (M5 — Judge Challenge Generator).
 *
 * INTEGRITY INVARIANT:
 *   - `PaperLabDocumentSpec` and the generated PNG `Blob` contain strictly
 *     visual document data / raw image bytes.
 *   - ZERO expected verdicts, answer keys, hidden metadata flags, or special
 *     endpoints exist anywhere in this module.
 *   - Only raw `image/png` bytes are submitted to `POST /api/case/read`.
 */
import type { CaseDocumentRole } from './types.ts';

export type PaperLabLayout = 'standard' | 'alternate';

export interface PaperLabConfig {
  billReference: string;
  receiptReference: string;
  billAmountCents: number;
  receiptAmountCents: number;
  layout: PaperLabLayout;
}

export const DEFAULT_PAPER_LAB_CONFIG: PaperLabConfig = {
  billReference: '842719',
  receiptReference: '842719',
  billAmountCents: 124000,
  receiptAmountCents: 124000,
  layout: 'standard',
};

export const PAPER_LAB_WIDTH = 1000;
export const PAPER_LAB_HEIGHT = 1320;

export interface PaperLabTextLine {
  text: string;
  x: number;
  y: number;
  font: string;
  color: string;
  align?: 'left' | 'right' | 'center';
  maxWidth?: number;
}

export interface PaperLabRule {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  lineWidth: number;
  dashed?: boolean;
}

export interface PaperLabRect {
  x: number;
  y: number;
  width: number;
  height: number;
  fill?: string;
  stroke?: string;
  lineWidth?: number;
}

/**
 * Strictly visual specification for rendering a single generated paper sheet.
 * Carries no semantic ground truth, expected verdict, or comparison metadata.
 */
export interface PaperLabDocumentSpec {
  width: number;
  height: number;
  backgroundColor: string;
  title: string;
  subtitle: string;
  layout: PaperLabLayout;
  rects: PaperLabRect[];
  rules: PaperLabRule[];
  lines: PaperLabTextLine[];
}

const DEMO_REFERENCES = new Set<string>(['842719', '842718']);

export const PAPER_LAB_MAX_AMOUNT_CENTS = 99_999_999; // EUR 999,999.99

/**
 * Parse a EUR amount string into positive integer minor units (cents).
 * Accepts strict dot-decimal (`1240.50`, `1,240.50`, `1240`) or explicit
 * 2-digit European comma-decimal (`1240,50`, `1.240,50`). Rejects ambiguous
 * comma formats, zero, negative, or out-of-range values with `null`.
 */
export function parseEuroInputToCents(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  let normalized: string;
  if (/^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?$/.test(trimmed)) {
    normalized = trimmed.replace(/,/g, '');
  } else if (/^(?:\d{1,3}(?:\.\d{3})+|\d+),\d{2}$/.test(trimmed)) {
    normalized = trimmed.replace(/\./g, '').replace(',', '.');
  } else {
    return null;
  }

  const [wholePart, fracPart = ''] = normalized.split('.');
  const whole = Number.parseInt(wholePart, 10);
  const frac = Number.parseInt(fracPart.padEnd(2, '0'), 10);
  if (!Number.isSafeInteger(whole) || !Number.isSafeInteger(frac)) return null;
  const cents = whole * 100 + frac;
  if (cents < 1 || cents > PAPER_LAB_MAX_AMOUNT_CENTS) return null;
  return cents;
}

function sanitizeSingleLineToken(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

/**
 * Flips a single character at `index` cleanly without altering length or
 * dropping leading zeros:
 *   - Digits `0`–`9` wrap modulo 10.
 *   - ASCII letters `A`–`Z` / `a`–`z` step modulo 26.
 *   - Other characters (hyphens, slashes, etc.) are preserved in place.
 */
export function flipReferenceDigit(ref: string, index: number, delta: 1 | -1 = 1): string {
  if (ref.length === 0 || !Number.isInteger(index) || index < 0 || index >= ref.length) {
    return ref;
  }
  const ch = ref[index];
  const code = ch.charCodeAt(0);

  let replacement = ch;
  if (code >= 48 && code <= 57) {
    const nextDigit = (code - 48 + delta + 10) % 10;
    replacement = String(nextDigit);
  } else if (code >= 65 && code <= 90) {
    const nextLetter = ((code - 65 + delta + 26) % 26) + 65;
    replacement = String.fromCharCode(nextLetter);
  } else if (code >= 97 && code <= 122) {
    const nextLetter = ((code - 97 + delta + 26) % 26) + 97;
    replacement = String.fromCharCode(nextLetter);
  }

  return ref.slice(0, index) + replacement + ref.slice(index + 1);
}

/**
 * Produces a 6-digit reference string (preserving leading zeros) that is
 * distinct from the built-in demo references `842719` and `842718`.
 */
export function generateUnseenReference(seed?: number): string {
  let raw: number;
  if (seed !== undefined && Number.isFinite(seed)) {
    // Deterministic 32-bit mix for reproducible tests.
    let x = (Math.trunc(seed) ^ 0x9e3779b9) >>> 0;
    x = Math.imul(x ^ (x >>> 16), 0x85ebca6b) >>> 0;
    x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35) >>> 0;
    x = (x ^ (x >>> 16)) >>> 0;
    raw = x % 1_000_000;
  } else if (
    typeof globalThis.crypto !== 'undefined' &&
    typeof globalThis.crypto.getRandomValues === 'function'
  ) {
    const buf = new Uint32Array(1);
    globalThis.crypto.getRandomValues(buf);
    raw = buf[0] % 1_000_000;
  } else {
    raw = Math.floor(Math.random() * 1_000_000);
  }

  let candidate = String(raw).padStart(6, '0');
  while (DEMO_REFERENCES.has(candidate)) {
    raw = (raw + 17) % 1_000_000;
    candidate = String(raw).padStart(6, '0');
  }
  return candidate;
}

/**
 * Formats integer EUR minor units (cents) as an unambiguous printed string,
 * e.g. `124000` -> `'EUR 1,240.00'`.
 */
export function formatEuroAmount(minorUnits: number): string {
  const safe = Number.isFinite(minorUnits) ? Math.max(0, Math.round(minorUnits)) : 0;
  const whole = Math.floor(safe / 100);
  const cents = String(safe % 100).padStart(2, '0');
  const wholeFormatted = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `EUR ${wholeFormatted}.${cents}`;
}

function buildStandardBillSpec(billRef: string, amountText: string): PaperLabDocumentSpec {
  const ink = '#141310';
  const muted = '#3c3932';
  const subtle = '#5c584e';
  const serif = 'Georgia, "Times New Roman", serif';
  const sans = '-apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif';
  const mono = '"SF Mono", Menlo, Consolas, "Courier New", monospace';

  return {
    width: PAPER_LAB_WIDTH,
    height: PAPER_LAB_HEIGHT,
    backgroundColor: '#fdfcf9',
    title: 'North Quay Housing',
    subtitle: 'FINAL PAYMENT NOTICE',
    layout: 'standard',
    rects: [
      { x: 40, y: 40, width: 920, height: 1240, stroke: '#d8d4c8', lineWidth: 2 },
      { x: 84, y: 500, width: 832, height: 210, fill: '#f4f2ec', stroke: '#bfb9a8', lineWidth: 2 },
    ],
    rules: [
      { x1: 84, y1: 215, x2: 916, y2: 215, color: '#141310', lineWidth: 3 },
      { x1: 84, y1: 1120, x2: 916, y2: 1120, color: '#d8d4c8', lineWidth: 1.5 },
    ],
    lines: [
      { text: 'NORTH QUAY HOUSING', x: 84, y: 128, font: `700 40px ${serif}`, color: ink, maxWidth: 832 },
      { text: 'FINAL PAYMENT NOTICE', x: 84, y: 182, font: `600 26px ${sans}`, color: muted, maxWidth: 832 },
      { text: 'Notice ID: NQH-2026-99104', x: 84, y: 292, font: `400 26px ${sans}`, color: ink, maxWidth: 832 },
      { text: 'Issued: 14 Dec 2026', x: 84, y: 356, font: `400 26px ${sans}`, color: ink, maxWidth: 832 },
      { text: 'Due date: 18 Jan 2027', x: 84, y: 420, font: `400 26px ${sans}`, color: ink, maxWidth: 832 },
      { text: `Amount requested: ${amountText}`, x: 116, y: 576, font: `700 32px ${sans}`, color: ink, maxWidth: 768 },
      { text: `Payment reference: ${billRef}`, x: 116, y: 654, font: `700 32px ${mono}`, color: ink, maxWidth: 768 },
      {
        text: 'Please quote the payment reference above in any correspondence.',
        x: 84,
        y: 804,
        font: `400 24px ${serif}`,
        color: muted,
        maxWidth: 832,
      },
      {
        text: 'If a transfer has already been sent, reply with your receipt details',
        x: 84,
        y: 852,
        font: `400 24px ${serif}`,
        color: muted,
        maxWidth: 832,
      },
      {
        text: 'so our billing team can review the account ledger.',
        x: 84,
        y: 900,
        font: `400 24px ${serif}`,
        color: muted,
        maxWidth: 832,
      },
      {
        text: 'Billing & Accounts Department · Enquiries by payment reference',
        x: 84,
        y: 1178,
        font: `400 22px ${sans}`,
        color: subtle,
        maxWidth: 832,
      },
    ],
  };
}

function buildStandardReceiptSpec(receiptRef: string, amountText: string): PaperLabDocumentSpec {
  const ink = '#141310';
  const muted = '#383b40';
  const subtle = '#5a5f66';
  const sans = '-apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif';
  const mono = '"SF Mono", Menlo, Consolas, "Courier New", monospace';

  return {
    width: PAPER_LAB_WIDTH,
    height: PAPER_LAB_HEIGHT,
    backgroundColor: '#fbfcfd',
    title: 'Harborview Bank',
    subtitle: 'TRANSFER RECEIPT',
    layout: 'standard',
    rects: [
      { x: 40, y: 40, width: 920, height: 1240, stroke: '#d2d7de', lineWidth: 2 },
      { x: 40, y: 40, width: 920, height: 16, fill: '#1f2937' },
      { x: 84, y: 526, width: 832, height: 274, fill: '#f3f5f8', stroke: '#c5ccd6', lineWidth: 2 },
    ],
    rules: [
      { x1: 84, y1: 222, x2: 916, y2: 222, color: '#1f2937', lineWidth: 2.5 },
      { x1: 84, y1: 1120, x2: 916, y2: 1120, color: '#d2d7de', lineWidth: 1.5, dashed: true },
    ],
    lines: [
      { text: 'HARBORVIEW BANK', x: 84, y: 132, font: `700 38px ${sans}`, color: ink, maxWidth: 832 },
      { text: 'TRANSFER RECEIPT', x: 84, y: 186, font: `600 24px ${sans}`, color: muted, maxWidth: 832 },
      { text: 'Status: Completed', x: 84, y: 300, font: `600 28px ${sans}`, color: ink, maxWidth: 832 },
      { text: 'Completed: 8 Dec 2026', x: 84, y: 366, font: `400 26px ${sans}`, color: ink, maxWidth: 832 },
      { text: 'Recipient: North Quay Housing', x: 84, y: 432, font: `600 28px ${sans}`, color: ink, maxWidth: 832 },
      { text: `Amount: ${amountText}`, x: 116, y: 598, font: `700 32px ${sans}`, color: ink, maxWidth: 768 },
      { text: `Payment reference: ${receiptRef}`, x: 116, y: 676, font: `700 32px ${mono}`, color: ink, maxWidth: 768 },
      { text: 'Bank Transaction ID: TXN-55820419', x: 116, y: 748, font: `400 25px ${mono}`, color: muted, maxWidth: 768 },
      {
        text: 'Electronic transfer record for customer reference.',
        x: 84,
        y: 896,
        font: `400 23px ${sans}`,
        color: muted,
        maxWidth: 832,
      },
      {
        text: 'Keep this receipt for account reconciliation enquiries.',
        x: 84,
        y: 942,
        font: `400 23px ${sans}`,
        color: muted,
        maxWidth: 832,
      },
      {
        text: 'Electronic Payments Confirmation · Customer Copy',
        x: 84,
        y: 1178,
        font: `400 22px ${sans}`,
        color: subtle,
        maxWidth: 832,
      },
    ],
  };
}

function buildAlternateBillSpec(billRef: string, amountText: string): PaperLabDocumentSpec {
  const ink = '#12151a';
  const muted = '#384152';
  const subtle = '#5b6472';
  const sans = '-apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif';
  const mono = '"SF Mono", Menlo, Consolas, "Courier New", monospace';

  return {
    width: PAPER_LAB_WIDTH,
    height: PAPER_LAB_HEIGHT,
    backgroundColor: '#fafbfd',
    title: 'Alderbrook Municipal Utilities',
    subtitle: 'PAYMENT DEMAND · COMPACT STATEMENT',
    layout: 'alternate',
    rects: [
      { x: 40, y: 40, width: 920, height: 1240, stroke: '#c7d0dc', lineWidth: 2 },
      { x: 40, y: 40, width: 920, height: 150, fill: '#eef2f6', stroke: '#c7d0dc', lineWidth: 2 },
      { x: 76, y: 260, width: 848, height: 500, fill: '#ffffff', stroke: '#9aa5b4', lineWidth: 2 },
      { x: 76, y: 650, width: 848, height: 110, fill: '#f3f6fa', stroke: '#9aa5b4', lineWidth: 2 },
    ],
    rules: [
      { x1: 76, y1: 358, x2: 924, y2: 358, color: '#cbd5e1', lineWidth: 1.5 },
      { x1: 76, y1: 456, x2: 924, y2: 456, color: '#cbd5e1', lineWidth: 1.5 },
      { x1: 76, y1: 554, x2: 924, y2: 554, color: '#cbd5e1', lineWidth: 1.5 },
      { x1: 76, y1: 1110, x2: 924, y2: 1110, color: '#cbd5e1', lineWidth: 1.5 },
    ],
    lines: [
      { text: 'ALDERBROOK MUNICIPAL UTILITIES', x: 76, y: 112, font: `700 34px ${sans}`, color: ink, maxWidth: 848 },
      {
        text: 'PAYMENT DEMAND · COMPACT STATEMENT',
        x: 76,
        y: 158,
        font: `600 22px ${sans}`,
        color: muted,
        maxWidth: 848,
      },
      { text: 'Statement Date: December 14, 2026', x: 104, y: 320, font: `400 26px ${sans}`, color: ink, maxWidth: 792 },
      { text: 'Payment Due: January 18, 2027', x: 104, y: 418, font: `400 26px ${sans}`, color: ink, maxWidth: 792 },
      {
        text: `Notice ID: AMU-2026-44018 | Payment Ref: ${billRef}`,
        x: 104,
        y: 516,
        font: `700 25px ${mono}`,
        color: ink,
        maxWidth: 792,
      },
      {
        text: 'Billing Category: Municipal Water & Services',
        x: 104,
        y: 614,
        font: `400 26px ${sans}`,
        color: muted,
        maxWidth: 792,
      },
      {
        text: `Amount Due: ${amountText}`,
        x: 104,
        y: 718,
        font: `700 32px ${sans}`,
        color: ink,
        maxWidth: 792,
      },
      {
        text: 'Use the Payment Ref (not the Notice ID) when reconciling payments.',
        x: 76,
        y: 860,
        font: `400 23px ${sans}`,
        color: muted,
        maxWidth: 848,
      },
      {
        text: 'Municipal Billing Office · Account Statement Copy',
        x: 76,
        y: 1170,
        font: `400 22px ${sans}`,
        color: subtle,
        maxWidth: 848,
      },
    ],
  };
}

function buildAlternateReceiptSpec(receiptRef: string, amountText: string): PaperLabDocumentSpec {
  const ink = '#12151a';
  const muted = '#384152';
  const subtle = '#5b6472';
  const sans = '-apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif';
  const mono = '"SF Mono", Menlo, Consolas, "Courier New", monospace';

  return {
    width: PAPER_LAB_WIDTH,
    height: PAPER_LAB_HEIGHT,
    backgroundColor: '#f8fafc',
    title: 'Crestline Credit Union',
    subtitle: 'ELECTRONIC PAYMENT SLIP',
    layout: 'alternate',
    rects: [
      { x: 40, y: 40, width: 920, height: 1240, stroke: '#c7d0dc', lineWidth: 2 },
      { x: 40, y: 40, width: 920, height: 150, fill: '#1e293b' },
      { x: 76, y: 260, width: 848, height: 500, fill: '#ffffff', stroke: '#9aa5b4', lineWidth: 2 },
      { x: 76, y: 650, width: 848, height: 110, fill: '#f1f5f9', stroke: '#9aa5b4', lineWidth: 2 },
    ],
    rules: [
      { x1: 76, y1: 358, x2: 924, y2: 358, color: '#cbd5e1', lineWidth: 1.5 },
      { x1: 76, y1: 456, x2: 924, y2: 456, color: '#cbd5e1', lineWidth: 1.5 },
      { x1: 76, y1: 554, x2: 924, y2: 554, color: '#cbd5e1', lineWidth: 1.5 },
      { x1: 76, y1: 1110, x2: 924, y2: 1110, color: '#cbd5e1', lineWidth: 1.5, dashed: true },
    ],
    lines: [
      { text: 'CRESTLINE CREDIT UNION', x: 76, y: 112, font: `700 36px ${sans}`, color: '#ffffff', maxWidth: 848 },
      {
        text: 'ELECTRONIC PAYMENT SLIP',
        x: 76,
        y: 158,
        font: `600 22px ${sans}`,
        color: '#dbe4f0',
        maxWidth: 848,
      },
      { text: 'Transfer Status: Completed', x: 104, y: 320, font: `600 26px ${sans}`, color: ink, maxWidth: 792 },
      { text: 'Settlement Date: December 8, 2026', x: 104, y: 418, font: `400 26px ${sans}`, color: ink, maxWidth: 792 },
      {
        text: 'Payee: Alderbrook Municipal Utilities',
        x: 104,
        y: 516,
        font: `600 26px ${sans}`,
        color: ink,
        maxWidth: 792,
      },
      {
        text: `Amount Paid: ${amountText}`,
        x: 104,
        y: 614,
        font: `700 30px ${sans}`,
        color: ink,
        maxWidth: 792,
      },
      {
        text: `Transaction ID: CR-774102 | Payment Ref: ${receiptRef}`,
        x: 104,
        y: 716,
        font: `700 24px ${mono}`,
        color: ink,
        maxWidth: 792,
      },
      {
        text: 'Ledger entry and payment reference shown separately for verification.',
        x: 76,
        y: 860,
        font: `400 22px ${sans}`,
        color: muted,
        maxWidth: 848,
      },
      {
        text: 'Member Payment Slip · Electronic Transfers',
        x: 76,
        y: 1170,
        font: `400 22px ${sans}`,
        color: subtle,
        maxWidth: 848,
      },
    ],
  };
}

/**
 * Builds strictly visual rendering instructions for either a Bill or Receipt
 * in the selected layout (`standard` or `alternate`).
 */
export function buildPaperLabDocumentSpec(
  config: PaperLabConfig,
  role: CaseDocumentRole,
): PaperLabDocumentSpec {
  const billRef = sanitizeSingleLineToken(config.billReference);
  const receiptRef = sanitizeSingleLineToken(config.receiptReference);
  const billAmount = formatEuroAmount(config.billAmountCents);
  const receiptAmount = formatEuroAmount(config.receiptAmountCents);

  if (config.layout === 'alternate') {
    return role === 'bill'
      ? buildAlternateBillSpec(billRef, billAmount)
      : buildAlternateReceiptSpec(receiptRef, receiptAmount);
  }

  return role === 'bill'
    ? buildStandardBillSpec(billRef, billAmount)
    : buildStandardReceiptSpec(receiptRef, receiptAmount);
}

/**
 * Draws a `PaperLabDocumentSpec` onto a high-DPI HTML canvas (1000 × 1320 px)
 * with crisp dark ink on a quiet paper background for clean Vision OCR reads.
 */
export function renderPaperLabToCanvas(
  canvas: HTMLCanvasElement,
  spec: PaperLabDocumentSpec,
): void {
  canvas.width = spec.width;
  canvas.height = spec.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.save();
  ctx.fillStyle = spec.backgroundColor;
  ctx.fillRect(0, 0, spec.width, spec.height);

  for (const rect of spec.rects) {
    if (rect.fill) {
      ctx.fillStyle = rect.fill;
      ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
    }
    if (rect.stroke) {
      ctx.strokeStyle = rect.stroke;
      ctx.lineWidth = rect.lineWidth ?? 1;
      ctx.strokeRect(rect.x, rect.y, rect.width, rect.height);
    }
  }

  for (const rule of spec.rules) {
    ctx.save();
    ctx.beginPath();
    ctx.strokeStyle = rule.color;
    ctx.lineWidth = rule.lineWidth;
    if (rule.dashed && typeof ctx.setLineDash === 'function') {
      ctx.setLineDash([8, 6]);
    }
    ctx.moveTo(rule.x1, rule.y1);
    ctx.lineTo(rule.x2, rule.y2);
    ctx.stroke();
    ctx.restore();
  }

  ctx.textBaseline = 'alphabetic';
  for (const line of spec.lines) {
    ctx.font = line.font;
    ctx.fillStyle = line.color;
    ctx.textAlign = line.align ?? 'left';
    if (line.maxWidth !== undefined) {
      ctx.fillText(line.text, line.x, line.y, line.maxWidth);
    } else {
      ctx.fillText(line.text, line.x, line.y);
    }
  }

  ctx.restore();
}

/**
 * Renders the generated paper sheet onto an offscreen canvas and resolves to
 * a raw `image/png` `Blob` containing zero metadata or expected-outcome flags.
 */
export async function renderPaperLabPngBlob(
  config: PaperLabConfig,
  role: CaseDocumentRole,
  doc?: Document,
): Promise<Blob> {
  const targetDoc = doc ?? (typeof document !== 'undefined' ? document : undefined);
  if (!targetDoc) {
    throw new Error('Cannot render Paper Lab PNG without a browser Document.');
  }
  const spec = buildPaperLabDocumentSpec(config, role);
  const canvas = targetDoc.createElement('canvas');
  renderPaperLabToCanvas(canvas, spec);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Browser failed to encode Paper Lab canvas as PNG.'));
          return;
        }
        resolve(blob);
      },
      'image/png',
    );
  });
}
