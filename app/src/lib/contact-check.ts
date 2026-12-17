import { getDemoReference } from './reference/judge-directory.ts';
import type { CheckedContact, SourceDocument, VerifiedSpan } from './types.ts';
import { resolveUniqueSpan } from './verify.ts';

const US_PHONE = /^(?:\+?1[ .\-]?)?(?:\([2-9]\d{2}\)[ .\-]?|[2-9]\d{2}[ .\-]?)[2-9]\d{2}[ .\-]?\d{4}$/;

/** Normalize only the small demo's US format. Reject extensions and vanity numbers. */
function normalizeUsPhone(display: string): string | null {
  const text = display.trim().replace(/[–—]/g, '-').replace(/[\p{Zs}\t]+/gu, ' ');
  return US_PHONE.test(text) ? `+1${text.replace(/\D/g, '').slice(-10)}` : null;
}

/**
 * Check against the exact source. Be conservative: a second phone-like
 * sequence anywhere on the page (even outside the quote) makes this demo
 * comparison ambiguous. The proposed phone, if supplied, is only a cross-check.
 */
export function checkPrintedContact(
  source: SourceDocument,
  evidence: string | null,
  proposedPhone: unknown = null,
): CheckedContact | null {
  const quote = resolveUniqueSpan(source, evidence);
  if (!quote) return null;
  const candidates = [...source.text.matchAll(/\+?\(?\d(?:[\d().\p{Zs}\t–—-]*\d)?\)?/gu)]
    .filter(({ 0: token, index }) => {
      if (token.replace(/\D/g, '').length < 7 || /^\d{4}-\d{2}-\d{2}$/.test(token)) return false;
      // Exclude the digits of an explicit claim ID such as Claim No. MH-2026-0194.
      return !(/^\d{4}-\d{4,}$/.test(token) && /\bclaim\s+(?:no\.|number|id)\s*:?\s*[a-z]+-$/i.test(source.text.slice(0, index)));
    });
  if (candidates.length !== 1) return null;
  const [{ 0: display, index: start }] = candidates;
  const end = start + display.length;
  if (start < quote.start || end > quote.end) return null;
  const before = source.text.slice(0, start);
  const after = source.text.slice(end);
  const attached = /[\p{L}\p{N}+#(—–-]$/u.test(before) || /^[\p{L}\p{N})-]/u.test(after);
  const extension = /^[\s\p{P}]*?(?:#|ext(?:ension)?\.?|x)[\s.:]*\d/iu.test(after);
  if (attached || extension) return null;

  const normalized = normalizeUsPhone(display);
  if (!normalized || (proposedPhone !== null &&
    (typeof proposedPhone !== 'string' || normalizeUsPhone(proposedPhone) !== normalized))) return null;
  return { display, normalized, span: { excerpt: display, start, end } };
}

const COPY = {
  match: {
    label: 'Match',
    guidance: 'The printed number matches the fictional reference. This does not authenticate the letter or mean it is safe to pay.',
  },
  mismatch: {
    label: 'Mismatch',
    guidance: 'Don’t use the printed number yet. Find the organization’s contact through an independent channel. A mismatch alone does not tell you whether the letter is genuine.',
  },
} as const;

export function compareDemoContact(contact: CheckedContact | undefined, issuerKey: string | undefined) {
  const reference = getDemoReference(issuerKey);
  const referencePhone = reference && normalizeUsPhone(reference.display);
  const printed = contact && normalizeUsPhone(contact.display);
  if (!printed || printed !== contact?.normalized || !referencePhone) {
    return {
      status: 'not_checked' as const,
      label: 'Not checked',
      guidance: !printed || printed !== contact?.normalized
        ? 'No printed number could be confirmed. No comparison was made.'
        : 'No fictional reference was selected. No comparison was made.',
      reference,
      printed: printed && printed === contact?.normalized ? contact.display : null,
    };
  }
  const status = printed === referencePhone ? 'match' : 'mismatch';
  return { status, ...COPY[status], reference, printed: contact.display };
}

/* ------------------------------------------------------------------------- */
/* V2: printed phones vs. the sourced public directory                        */
/* ------------------------------------------------------------------------- */

export interface PrintedPhone {
  span: VerifiedSpan;
  /** Canonical comparison form: E.164 for full numbers, bare digits for short codes. */
  canonical: string | null;
}

const PHONE_TOKEN = /(?<![\p{L}\p{N}\-/])\+?\(?\d[\d().\t –—-]*\d\)?(?![\p{N}])/gu;
const SHORT_CODE = /\b(?:call|dial|phone|tel\.?|telephone|τηλ\.?|τηλέφωνο|καλέστε)\b[^\d\n]{0,12}?(?<![\p{N}])(\d{3,4})(?![\p{N}.,])/giu;
const ID_LABEL = /(?:account|acct|claim|policy|member|reference|ref|invoice|case|iban|bic|swift|ΑΦΜ|ΑΜΚΑ|αρ\.)\b[^\n\d]{0,15}$/iu;

/** Canonical form for comparison, using the issuer's country for national formats. */
export function canonicalPhone(display: string, country: 'US' | 'GB' | 'GR' | null): string | null {
  const digits = display.replace(/\D/g, '');
  if (display.trim().startsWith('+')) return `+${digits}`;
  if (digits.startsWith('00') && digits.length > 9) return `+${digits.slice(2)}`;
  if (country === 'US' || country === null) {
    if (digits.length === 11 && digits.startsWith('1') && /^[2-9]/.test(digits.slice(1))) return `+${digits}`;
    if (digits.length === 10 && /^[2-9]/.test(digits)) return `+1${digits}`;
  }
  if (country === 'GR' && digits.length === 10 && /^[26]/.test(digits)) return `+30${digits}`;
  if (country === 'GB' && digits.startsWith('0') && (digits.length === 10 || digits.length === 11)) return `+44${digits.slice(1)}`;
  return null;
}

/**
 * Every phone-like sequence printed on the page, with exact offsets.
 * Excludes dates, amounts, IBAN groups and labeled reference numbers.
 */
export function findPrintedPhones(
  text: string,
  country: 'US' | 'GB' | 'GR' | null,
  exclude: { start: number; end: number }[] = [],
): PrintedPhone[] {
  const out: PrintedPhone[] = [];
  const overlaps = (s: number, e: number) => exclude.some((x) => s < x.end && e > x.start) ||
    out.some((p) => s < p.span.end && e > p.span.start);
  for (const m of text.matchAll(PHONE_TOKEN)) {
    let display = m[0];
    const start = m.index;
    // A trailing ")" belongs to the number only when it closes an area code.
    if (display.endsWith(')') && !/\(\d{3}\)$/.test(display)) display = display.slice(0, -1);
    display = display.replace(/[\t .–—-]+$/u, '');
    const end = start + display.length;
    const digits = display.replace(/\D/g, '');
    if (digits.length < 7 || digits.length > 15) continue;
    // Printed dates (2026-12-31, 31-12-2026, 31.12.2026, 31/12/2026, 31 12 2026) are not phones.
    if (/^\d{4}[ .\-/]\d{1,2}[ .\-/]\d{1,2}$/.test(display) || /^\d{1,2}[ .\-/]\d{1,2}[ .\-/]\d{2,4}$/.test(display)) continue;
    const before = text.slice(Math.max(0, start - 3), start);
    if (/[$€£]\s*$/.test(before) || /^\s*(?:€|eur|ευρώ)/i.test(text.slice(end, end + 6))) continue;
    const lineBefore = text.slice(text.lastIndexOf('\n', start - 1) + 1, start);
    if (ID_LABEL.test(lineBefore)) continue;
    if (overlaps(start, end)) continue;
    out.push({ span: { excerpt: display, start, end }, canonical: canonicalPhone(display, country) });
  }
  for (const m of text.matchAll(SHORT_CODE)) {
    const start = m.index + m[0].length - m[1].length;
    const end = start + m[1].length;
    if (overlaps(start, end)) continue;
    out.push({ span: { excerpt: m[1], start, end }, canonical: m[1] });
  }
  return out.sort((a, b) => a.span.start - b.span.start);
}
