/**
 * Deterministic local quote-to-box anchoring, typed value parsing, and
 * within-page contradiction detection for V3 Case Investigation (`plainpaper.case/v1`).
 *
 * Rules:
 *   - Model outputs NEVER supply coordinates; `bounds` and `lines` come strictly
 *     from deterministic OCR line geometry via `mapSpanToPhotoLines`.
 *   - Invented / ungrounded quotes are dropped.
 *   - Ambiguous quotes, ambiguous numeric dates, ambiguous money separators, and
 *     unclear reference tokens become `status: 'ambiguous'` with `anchor: null`
 *     and `typedValue: null` plus an `ambiguous_anchor` issue.
 *   - Payment references preserve leading zeros and never fuzzy-correct `O`↔`0`.
 *   - `transaction_id` is kept strictly separate from `payment_reference`.
 */
import { mapSpanToPhotoLines, sanitizePhotoLines } from '../../app/src/lib/photo-geometry.ts';
import type { PhotoLine } from '../../app/src/lib/photo-geometry.ts';
import { foldAccents } from '../../app/src/lib/text-fold.ts';
import {
  CASE_DETECTED_ROLES,
  CASE_FACT_FIELDS,
} from '../../app/src/lib/case/types.ts';
import type {
  CaseDetectedRole,
  CaseDocumentIssue,
  CaseFact,
  CaseFactAnchor,
  CaseFactField,
  CaseFactTypedValue,
  CasePaymentStatusValue,
} from '../../app/src/lib/case/types.ts';

export interface RawCaseFactCandidate {
  field: CaseFactField;
  raw_value: string;
  label_quote: string | null;
  context_quote: string;
}

export interface RawCaseExtraction {
  detected_role: CaseDetectedRole;
  facts: RawCaseFactCandidate[];
}

const DETECTED_ROLE_SET = new Set<string>(CASE_DETECTED_ROLES);
const FACT_FIELD_SET = new Set<string>(CASE_FACT_FIELDS);
const MAX_CANDIDATES = 50;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Validate untrusted JSON output from the V3 case extractor model. */
export function validateRawCaseExtraction(
  raw: unknown,
): { ok: true; extraction: RawCaseExtraction } | { ok: false; detail: string } {
  if (!isRecord(raw)) return { ok: false, detail: 'root_not_object' };
  if (typeof raw.detected_role !== 'string' || !DETECTED_ROLE_SET.has(raw.detected_role)) {
    return { ok: false, detail: 'invalid_detected_role' };
  }
  if (!Array.isArray(raw.facts)) {
    return { ok: false, detail: 'facts_not_array' };
  }
  if (raw.facts.length > MAX_CANDIDATES) {
    return { ok: false, detail: 'too_many_facts' };
  }

  const facts: RawCaseFactCandidate[] = [];
  for (let i = 0; i < raw.facts.length; i++) {
    const item = raw.facts[i];
    if (!isRecord(item)) return { ok: false, detail: `fact_${i}_not_object` };
    if (typeof item.field !== 'string' || !FACT_FIELD_SET.has(item.field)) {
      return { ok: false, detail: `fact_${i}_invalid_field` };
    }
    if (typeof item.raw_value !== 'string' || item.raw_value.trim() === '') {
      return { ok: false, detail: `fact_${i}_invalid_raw_value` };
    }
    if (item.label_quote !== null && item.label_quote !== undefined && typeof item.label_quote !== 'string') {
      return { ok: false, detail: `fact_${i}_invalid_label_quote` };
    }
    if (typeof item.context_quote !== 'string' || item.context_quote.trim() === '') {
      return { ok: false, detail: `fact_${i}_invalid_context_quote` };
    }
    facts.push({
      field: item.field as CaseFactField,
      raw_value: item.raw_value,
      label_quote: typeof item.label_quote === 'string' && item.label_quote.length > 0 ? item.label_quote : null,
      context_quote: item.context_quote,
    });
  }

  return {
    ok: true,
    extraction: {
      detected_role: raw.detected_role as CaseDetectedRole,
      facts,
    },
  };
}

/* ------------------------------------------------------------------------- */
/* Exact & whitespace-normalized span lookup                                 */
/* ------------------------------------------------------------------------- */

const CHAR_EQUIV: Record<string, string> = {
  '\u2018': "'",
  '\u2019': "'",
  '\u201C': '"',
  '\u201D': '"',
  '\u2013': '-',
  '\u2014': '-',
  '\u00A0': ' ',
};

function normalizeWithMap(text: string): { norm: string; map: number[] } {
  let norm = '';
  const map: number[] = [];
  let inSpace = false;
  for (let i = 0; i < text.length; i++) {
    const ch = CHAR_EQUIV[text[i]] ?? text[i];
    if (/\s/.test(ch)) {
      if (!inSpace && norm.length > 0) {
        norm += ' ';
        map.push(i);
      }
      inSpace = true;
      continue;
    }
    inSpace = false;
    norm += ch;
    map.push(i);
  }
  if (norm.endsWith(' ')) {
    norm = norm.slice(0, -1);
    map.pop();
  }
  return { norm, map };
}

interface TextMatch {
  start: number;
  end: number;
  excerpt: string;
}

function findAllOccurrences(haystack: string, needle: string): TextMatch[] {
  if (!needle) return [];
  const exact: TextMatch[] = [];
  let from = 0;
  while (from <= haystack.length) {
    const idx = haystack.indexOf(needle, from);
    if (idx === -1) break;
    exact.push({ start: idx, end: idx + needle.length, excerpt: needle });
    from = idx + 1;
  }
  if (exact.length > 0) return exact;

  // Fallback: match collapsed whitespace / typographic punctuation and map back
  // to exact UTF-16 offsets in the original text.
  const { norm: normNeedle } = normalizeWithMap(needle);
  if (normNeedle.length < 2) return [];
  const { norm: normHaystack, map } = normalizeWithMap(haystack);
  const normalizedMatches: TextMatch[] = [];
  let nFrom = 0;
  while (nFrom <= normHaystack.length) {
    const at = normHaystack.indexOf(normNeedle, nFrom);
    if (at === -1) break;
    const start = map[at];
    const end = map[at + normNeedle.length - 1] + 1;
    normalizedMatches.push({ start, end, excerpt: haystack.slice(start, end) });
    nFrom = at + 1;
  }
  return normalizedMatches;
}

type AnchorLookup =
  | {
      kind: 'anchored';
      anchor: CaseFactAnchor;
      valueExcerpt: string;
      contextExcerpt: string;
      missingBoxes: boolean;
    }
  | { kind: 'ambiguous'; reason: string }
  | { kind: 'missing' };

function anchorQuoteInOcr(
  ocrText: string,
  ocrLines: PhotoLine[],
  contextQuote: string,
  rawValue: string,
  field: CaseFactField,
): AnchorLookup {
  const matches = findAllOccurrences(ocrText, contextQuote.trim());
  const ctxMatches = field === 'issuer' && matches.length > 1 && contextQuote.trim() === rawValue.trim()
    ? matches.filter(match => printedFieldValue(field, ocrText, match) !== null)
    : matches;
  if (ctxMatches.length === 0) return { kind: 'missing' };
  if (ctxMatches.length > 1) {
    return { kind: 'ambiguous', reason: 'The printed line appears more than once without unique context.' };
  }

  const ctx = ctxMatches[0];
  const trimmedVal = rawValue.trim();
  const valMatches = findAllOccurrences(ctx.excerpt, trimmedVal);
  if (valMatches.length === 0) return { kind: 'missing' };
  if (valMatches.length > 1) {
    return { kind: 'ambiguous', reason: 'The printed value appears more than once in the quoted line.' };
  }

  const rel = valMatches[0];
  const valStart = ctx.start + rel.start;
  const valEnd = ctx.start + rel.end;
  const valueExcerpt = ocrText.slice(valStart, valEnd);
  const contextExcerpt = ctx.excerpt;

  const contextSpan = { excerpt: contextExcerpt, start: ctx.start, end: ctx.end };
  const valueSpan = { excerpt: valueExcerpt, start: valStart, end: valEnd };

  const contextMapped = mapSpanToPhotoLines(contextSpan, ocrLines, ocrText);
  const valueMapped = mapSpanToPhotoLines(valueSpan, ocrLines, ocrText);

  const anchor: CaseFactAnchor = {
    valueSpan: {
      ...valueSpan,
      bounds: valueMapped?.bounds ?? null,
    },
    contextSpan: {
      ...contextSpan,
      bounds: contextMapped?.bounds ?? null,
    },
    bounds: contextMapped?.bounds ?? null,
    lines: contextMapped?.lines ?? [],
  };

  return {
    kind: 'anchored',
    anchor,
    valueExcerpt,
    contextExcerpt,
    missingBoxes: contextMapped === null,
  };
}

/* ------------------------------------------------------------------------- */
/* Deterministic typed value parsers                                         */
/* ------------------------------------------------------------------------- */

/** Conservative whitespace/case normalization only. Never infers from a logo. */
export function parseCaseParty(
  raw: string,
): Extract<CaseFactTypedValue, { kind: 'party' }> | null {
  const collapsed = raw.trim().replace(/\s+/g, ' ');
  if (collapsed.length < 2) return null;
  if (!/\p{L}/u.test(collapsed)) return null;
  if (/[\[\]?*…]/.test(collapsed)) return null;
  return {
    kind: 'party',
    display: collapsed,
    normalized: collapsed.toLowerCase(),
  };
}

/**
 * Verbatim reference token: preserves leading zeros, never fuzzy-corrects O↔0.
 * Rejects obvious OCR blur/uncertainty markers or empty strings.
 */
export function parseCaseReference(
  raw: string,
): Extract<CaseFactTypedValue, { kind: 'reference' }> | null {
  const verbatim = raw.trim();
  if (verbatim.length === 0) return null;
  const placeholder = verbatim.replace(/[.!:;]+$/, '').replace(/\s+/g, ' ').trim();
  if (/^(?:n[\s./-]*a|none|null|no (?:payment )?ref(?:erence)?|not (?:applicable|available|provided|supplied|given|set)|missing|unspecified|tbd|pending|x+)$/i.test(placeholder)) return null;
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(verbatim)) return null;
  if (/[\r\n]/.test(verbatim)) return null;
  if (/[\[\]?*…]/u.test(verbatim)) return null;
  if (/\b(?:blur|unclear|illegible|unreadable|unknown)\b/i.test(verbatim)) return null;
  if (!/[0-9A-Za-z]/.test(verbatim)) return null;
  return { kind: 'reference', verbatim };
}

const CURRENCY_PREFIX_RE = /^(EUR|USD|GBP|CHF|CAD|AUD|€|\$|£)\s*/i;
const CURRENCY_SUFFIX_RE = /\s*(EUR|USD|GBP|CHF|CAD|AUD|€|\$|£|euros?|dollars?|pounds?)\.?$/i;

function normalizeCurrencyToken(token: string): string | null {
  const t = token.trim().toLowerCase();
  if (t === '€' || t === 'eur' || t === 'euro' || t === 'euros') return 'EUR';
  if (t === '$' || t === 'usd' || t === 'dollar' || t === 'dollars') return 'USD';
  if (t === '£' || t === 'gbp' || t === 'pound' || t === 'pounds') return 'GBP';
  if (t === 'chf') return 'CHF';
  if (t === 'cad') return 'CAD';
  if (t === 'aud') return 'AUD';
  return null;
}

function findCurrenciesInContext(context: string): string[] {
  const found = new Set<string>();
  const re = /(?:€|\$|£|\b(?:EUR|USD|GBP|CHF|CAD|AUD|euros?|dollars?|pounds?)\b)/gi;
  for (const m of context.matchAll(re)) {
    const code = normalizeCurrencyToken(m[0]);
    if (code) found.add(code);
  }
  return [...found];
}

function formatMinorUnits(minorUnits: number, currency: string): string {
  const whole = Math.floor(minorUnits / 100);
  const cents = String(minorUnits % 100).padStart(2, '0');
  const wholeStr = whole.toLocaleString('en-US');
  if (currency === 'EUR') return `€${wholeStr}.${cents}`;
  if (currency === 'USD') return `$${wholeStr}.${cents}`;
  if (currency === 'GBP') return `£${wholeStr}.${cents}`;
  return `${currency} ${wholeStr}.${cents}`;
}

/**
 * Deterministic money parser returning integer minor units + explicit ISO currency.
 * Rejects missing currency, negative/signed amounts, conflicting currencies, and
 * ambiguous separators (e.g., `1,240` or `1.240` with no decimals, mixed separators).
 */
export function parseCaseMoney(
  rawValue: string,
  contextQuote?: string,
): Extract<CaseFactTypedValue, { kind: 'money' }> | null {
  let text = rawValue.trim();
  if (!text) return null;
  // Reject negative, signed, or parenthesized amounts.
  if (/^[-+(]/.test(text) || /[)]$/.test(text)) return null;

  let prefixCur: string | null = null;
  let suffixCur: string | null = null;

  const pref = text.match(CURRENCY_PREFIX_RE);
  if (pref) {
    prefixCur = normalizeCurrencyToken(pref[1]);
    text = text.slice(pref[0].length).trim();
  }
  const suff = text.match(CURRENCY_SUFFIX_RE);
  if (suff) {
    suffixCur = normalizeCurrencyToken(suff[1]);
    text = text.slice(0, text.length - suff[0].length).trim();
  }

  if (prefixCur && suffixCur && prefixCur !== suffixCur) return null;
  let currency = prefixCur ?? suffixCur;
  if (!currency && contextQuote) {
    const ctxCurrencies = findCurrenciesInContext(contextQuote);
    if (ctxCurrencies.length === 1) currency = ctxCurrencies[0];
  }
  if (!currency) return null;

  // Reject any leftover non-numeric characters (spaces, extra symbols, etc.).
  if (!/^\d[\d.,]*$/.test(text)) return null;

  let intDigits: string;
  let fracDigits = '00';

  const hasComma = text.includes(',');
  const hasDot = text.includes('.');

  if (hasComma && hasDot) {
    // Both separators present: must be strictly grouped thousands + 2 decimal digits.
    const usMatch = text.match(/^(\d{1,3}(?:,\d{3})+)\.(\d{2})$/);
    const euMatch = text.match(/^(\d{1,3}(?:\.\d{3})+),(\d{2})$/);
    if (usMatch) {
      intDigits = usMatch[1].replace(/,/g, '');
      fracDigits = usMatch[2];
    } else if (euMatch && currency !== 'USD') {
      intDigits = euMatch[1].replace(/\./g, '');
      fracDigits = euMatch[2];
    } else {
      return null;
    }
  } else if (hasComma || hasDot) {
    const sep = hasComma ? ',' : '.';
    const parts = text.split(sep);
    if (parts.length === 2) {
      const [left, right] = parts;
      if (right.length === 2 && /^\d+$/.test(left) && /^\d{2}$/.test(right)) {
        // Unambiguous 2-digit decimal (e.g., 1240.00 or 1240,00 for non-USD).
        if (currency === 'USD' && sep === ',') return null;
        intDigits = left;
        fracDigits = right;
      } else {
        // Single separator with 3 digits (e.g. `1,240` or `1.240`) or 1/4+ digits is
        // ambiguous between thousands and decimals: refuse rather than guess.
        return null;
      }
    } else {
      // Multiple occurrences of the same separator: valid ONLY as repeated 3-digit
      // thousands groups (e.g., `1,240,000`), never as `1.240.00`.
      const validGroups =
        /^\d{1,3}$/.test(parts[0]) && parts.slice(1).every((p) => /^\d{3}$/.test(p));
      if (!validGroups) return null;
      if (currency === 'USD' && sep === '.') return null;
      intDigits = parts.join('');
      fracDigits = '00';
    }
  } else {
    // Pure integer digits with explicit currency (e.g., EUR 1240).
    if (!/^\d+$/.test(text)) return null;
    intDigits = text;
    fracDigits = '00';
  }

  const whole = Number.parseInt(intDigits, 10);
  const cents = Number.parseInt(fracDigits, 10);
  if (!Number.isSafeInteger(whole) || !Number.isSafeInteger(cents)) return null;
  const minorUnits = whole * 100 + cents;
  if (!Number.isSafeInteger(minorUnits) || minorUnits <= 0) return null;

  return {
    kind: 'money',
    minorUnits,
    currency,
    formatted: formatMinorUnits(minorUnits, currency),
  };
}

const MONTHS: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
  // Spanish
  ene: 1, enero: 1, febrero: 2, marzo: 3, abr: 4, abril: 4, mayo: 5, junio: 6,
  julio: 7, ago: 8, agosto: 8, septiembre: 9, setiembre: 9, octubre: 10, noviembre: 11, dic: 12, diciembre: 12,
  // Greek (accent-folded genitive)
  ιανουαριου: 1, φεβρουαριου: 2, μαρτιου: 3, απριλιου: 4, μαιου: 5, ιουνιου: 6,
  ιουλιου: 7, αυγουστου: 8, σεπτεμβριου: 9, οκτωβριου: 10, νοεμβριου: 11, δεκεμβριου: 12,
};

const MONTH_ALT = Object.keys(MONTHS)
  .sort((a, b) => b.length - a.length)
  .join('|');

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DMY_WRITTEN_RE = new RegExp(`^(\\d{1,2})\\s+(${MONTH_ALT})\\.?\\s+(\\d{4})$`, 'iu');
const MDY_WRITTEN_RE = new RegExp(`^(${MONTH_ALT})\\.?\\s+(\\d{1,2}),?\\s+(\\d{4})$`, 'iu');
const ES_WRITTEN_RE = new RegExp(`^(\\d{1,2})\\s+de\\s+(${MONTH_ALT})\\s+(?:de|del)\\s+(\\d{4})$`, 'iu');

function buildValidIso(year: number, month: number, day: number): string | null {
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) {
    return null;
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Parse unambiguous written dates (`14 Dec 2026`, `December 14, 2026`, `2026-12-14`).
 * Rejects ambiguous numeric dates (`04/05/2026`, `12/08/2026`, `04-05-2026`).
 */
export function parseCaseDate(
  raw: string,
): Extract<CaseFactTypedValue, { kind: 'date' }> | null {
  const cleaned = foldAccents(raw.trim().replace(/\.$/, '').replace(/\s+/g, ' '));
  if (!cleaned) return null;

  let m = cleaned.match(ISO_DATE_RE);
  if (m) {
    const iso = buildValidIso(Number(m[1]), Number(m[2]), Number(m[3]));
    return iso ? { kind: 'date', iso } : null;
  }

  m = cleaned.match(DMY_WRITTEN_RE);
  if (m) {
    const month = MONTHS[m[2].toLowerCase()];
    const iso = month ? buildValidIso(Number(m[3]), month, Number(m[1])) : null;
    return iso ? { kind: 'date', iso } : null;
  }

  m = cleaned.match(MDY_WRITTEN_RE);
  if (m) {
    const month = MONTHS[m[1].toLowerCase()];
    const iso = month ? buildValidIso(Number(m[3]), month, Number(m[2])) : null;
    return iso ? { kind: 'date', iso } : null;
  }

  m = cleaned.match(ES_WRITTEN_RE);
  if (m) {
    const month = MONTHS[m[2].toLowerCase()];
    const iso = month ? buildValidIso(Number(m[3]), month, Number(m[1])) : null;
    return iso ? { kind: 'date', iso } : null;
  }

  return null;
}

/** Explicit payment status parser with negation safeguards. */
export function parseCasePaymentStatus(
  raw: string,
): Extract<CaseFactTypedValue, { kind: 'payment_status' }> | null {
  const norm = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!norm) return null;

  let state: CasePaymentStatusValue = 'unknown';

  if (/\b(?:reversed|reversal|cancelled|canceled|refunded|returned|chargeback|recalled|void|voided)\b/.test(norm)) {
    state = 'reversed';
  } else if (/\b(?:failed|declined|rejected|unsuccessful|bounced|error|dishonoured|dishonored)\b/.test(norm)) {
    state = 'failed';
  } else if (
    /\b(?:not|no|never|unable|cannot|can't|won't|didn't|hasn't|isn't|partial(?:ly)?|incomplete|unpaid|unsettled|uncleared|unprocessed|unsent)\b/.test(
      norm,
    )
  ) {
    state = 'unknown';
  } else if (/\b(?:pending|processing|in\s+progress|submitted|scheduled|initiated|queued|authorized|authorised|awaiting|on\s+hold)\b/.test(norm)) {
    state = 'pending';
  } else if (
    /^(?:(?:bank\s+)?(?:payment|transfer)\s+)?(?:completed|complete|settled|posted|executed|cleared|paid)(?:\s+(?:successfully|in\s+full))?\.?$/.test(
      norm,
    )
  ) {
    state = 'completed';
  } else {
    state = 'unknown';
  }

  return { kind: 'payment_status', state };
}

/* ------------------------------------------------------------------------- */
/* Label guardrails & due-date safeguards                                    */
/* ------------------------------------------------------------------------- */

const FIELD_SEPARATOR = /[|\t]| {2,}(?=[A-Za-z][A-Za-z .]{0,32}:)/;
const FIELD_LABELS: Partial<Record<CaseFactField, RegExp>> = {
  payment_reference: /^(?:amended )?(?:(?:payment|remittance) )?ref(?:erence)?\.?$/i,
  transaction_id: /^(?:(?:bank|sepa) )?(?:transaction|txn|trace|transfer|confirmation|statement|notice|invoice|document|receipt) *(?:id|no\.?|number|#)$/i,
  payment_status: /^(?:final |current )?(?:(?:payment|transfer|transaction) )?status$/i,
  amount: /^(?:amended )?(?:(?:transfer |payment )?amount(?: requested| due| paid| transferred| sent)?|total(?: due| requested| payable| paid)?|sum|paid|payable)$/i,
  recipient: /^(?:recipient(?: name)?|payee|beneficiary|creditor|to)$/i,
  issuer: /^(?:issuer|issued by|from|biller)$/i,
  issue_date: /^(?:(?:notice )?issued(?: on)?|(?:issue|statement|notice|invoice|bill) date)$/i,
  completed_date: /^(?:completed(?: on)?|date(?: executed)?|(?:completion|settlement|payment|transfer|posted|value) date)$/i,
};

function printedFieldValue(field: CaseFactField, text: string, span: TextMatch): string | null {
  const expected = FIELD_LABELS[field];
  if (!expected) return span.excerpt;
  if (LINE_BREAK.test(span.excerpt)) return null;
  const before = text.slice(0, span.start).split(LINE_BREAK);
  const prefix = before.pop() ?? '';
  const suffix = text.slice(span.end).split(LINE_BREAK, 1)[0];
  if (FIELD_SEPARATOR.test(span.excerpt)) return null;
  const left = prefix.split(FIELD_SEPARATOR).at(-1) ?? '';
  const right = suffix.split(FIELD_SEPARATOR, 1)[0];
  const cell = `${left}${span.excerpt}${right}`.trim();
  const colon = cell.indexOf(':');
  let label = colon < 0 ? '' : cell.slice(0, colon).trim();
  const value = cell.slice(colon + 1).trim();
  if (colon < 0 && prefix.includes('|')) {
    const headings = before.at(-1)?.split('|');
    const columns = `${prefix}${span.excerpt}${suffix}`.split('|');
    if (headings?.length === columns.length) label = headings[prefix.split('|').length - 1].trim();
  }
  if (!label && colon < 0 && cell === span.excerpt) {
    if (field === 'issuer' && !prefix.trim()) return cell;
    if (field === 'payment_status' && /^(?:payment|transfer) /i.test(cell)) return cell;
  }
  if (!expected.test(label.replace(/\s+/g, ' '))) return null;
  if (field === 'amount' && value.replace(CURRENCY_PREFIX_RE, '').replace(CURRENCY_SUFFIX_RE, '').trim() === span.excerpt) return value;
  return value === span.excerpt ? value : null;
}

const LINE_BREAK = /\r\n|[\r\n\u2028\u2029]/;
const CONDITION_WORD_RE =
  /(?<![\p{L}])(?:if|unless|except|provided|subject to|only when|depending on|within \d+ days|si|salvo|excepto|a menos que|αν|εαν|εφοσον)(?![\p{L}])/iu;
const REVISED_WORD_RE =
  /(?<![\p{L}])(?:old|original|previous|revised|corrected|extended|updated|superseded)(?![\p{L}])/iu;
const DUE_LABEL_RE =
  /(?<![\p{L}])(?:due|pay(?:ment)?\s*(?:by|date|deadline)|payable\s*(?:by|on)|deadline|no later than|on or before|vencimiento|προθεσμι\p{L}*)(?![\p{L}])/iu;
const WRITTEN_DATE_SCAN_RE = new RegExp(
  `\\b\\d{4}-\\d{2}-\\d{2}\\b|\\b\\d{1,2}\\s+(?:${MONTH_ALT})\\.?\\s+\\d{4}\\b|\\b(?:${MONTH_ALT})\\.?\\s+\\d{1,2},?\\s+\\d{4}\\b`,
  'giu',
);

function isVerifiedDueDateLine(
  ocrText: string,
  contextStart: number,
  contextEnd: number,
  contextExcerpt: string,
  iso: string,
): boolean {
  const foldedContext = foldAccents(contextExcerpt);
  if (!DUE_LABEL_RE.test(foldedContext)) return false;

  // Expand to the full enclosing OCR line(s) so a partial context_quote cannot hide
  // revised/conditional wording or a second competing date on the same printed line.
  const lineStartIdx = Math.max(
    ocrText.lastIndexOf('\n', Math.max(0, contextStart - 1)),
    ocrText.lastIndexOf('\r', Math.max(0, contextStart - 1)),
  );
  const fullLineStart = lineStartIdx === -1 ? 0 : lineStartIdx + 1;
  const tail = ocrText.slice(contextEnd);
  const tailBreak = tail.search(LINE_BREAK);
  const fullLineEnd = tailBreak === -1 ? ocrText.length : contextEnd + tailBreak;
  const foldedFullLine = foldAccents(ocrText.slice(fullLineStart, fullLineEnd));

  if (CONDITION_WORD_RE.test(foldedFullLine) || REVISED_WORD_RE.test(foldedFullLine)) return false;

  // Check immediately adjacent lines for conditional qualifiers.
  const priorLine = ocrText.slice(0, fullLineStart).trimEnd().split(LINE_BREAK).at(-1) ?? '';
  const nextLine = ocrText.slice(fullLineEnd).replace(/^\./, '').trimStart().split(LINE_BREAK, 1)[0] ?? '';
  if (CONDITION_WORD_RE.test(foldAccents(priorLine)) || CONDITION_WORD_RE.test(foldAccents(nextLine))) {
    return false;
  }

  // Reject if the enclosing due-date line contains two distinct dates.
  const datesOnLine = [...foldedFullLine.matchAll(WRITTEN_DATE_SCAN_RE)]
    .map((m) => parseCaseDate(m[0])?.iso ?? null)
    .filter((d): d is string => d !== null);
  const distinctDates = new Set(datesOnLine);
  if (distinctDates.size !== 1 || !distinctDates.has(iso)) return false;

  return true;
}

/* ------------------------------------------------------------------------- */
/* Typed value equality key for within-page contradiction checks             */
/* ------------------------------------------------------------------------- */

const CONTRADICTION_FIELDS = new Set<CaseFactField>([
  'payment_reference',
  'amount',
  'issuer',
  'recipient',
  'issue_date',
  'completed_date',
  'payment_status',
]);

function typedValueKey(v: CaseFactTypedValue): string {
  switch (v.kind) {
    case 'party':
      return `party:${v.normalized}`;
    case 'money':
      return `money:${v.currency}:${v.minorUnits}`;
    case 'reference':
      return `ref:${v.verbatim}`;
    case 'date':
      return `date:${v.iso}`;
    case 'payment_status':
      return `status:${v.state}`;
  }
}

function fieldLabel(field: CaseFactField): string {
  return field.replace(/_/g, ' ');
}

function parseByField(
  field: CaseFactField,
  rawValue: string,
): CaseFactTypedValue | null {
  switch (field) {
    case 'issuer':
    case 'recipient':
      return parseCaseParty(rawValue);
    case 'amount':
      return parseCaseMoney(rawValue);
    case 'payment_reference':
    case 'transaction_id':
      return parseCaseReference(rawValue);
    case 'issue_date':
    case 'due_date':
    case 'completed_date':
      return parseCaseDate(rawValue);
    case 'payment_status':
      return parseCasePaymentStatus(rawValue);
  }
}

function resolveLabelQuote(contextExcerpt: string, labelQuote: string | null): string | null {
  if (!labelQuote) return null;
  if (contextExcerpt.includes(labelQuote)) return labelQuote;
  const trimmed = labelQuote.trim();
  if (trimmed && contextExcerpt.includes(trimmed)) return trimmed;
  return null;
}

/* ------------------------------------------------------------------------- */
/* Main anchoring + verification pass                                        */
/* ------------------------------------------------------------------------- */

export function anchorAndVerifyCaseFacts(input: {
  documentId: string;
  ocrText: string;
  ocrLines: PhotoLine[];
  candidates: RawCaseFactCandidate[];
}): { facts: CaseFact[]; issues: CaseDocumentIssue[] } {
  const { documentId, ocrText, candidates } = input;
  const ocrLines = sanitizePhotoLines(ocrText, input.ocrLines);
  const issues: CaseDocumentIssue[] = [];
  const provisional: CaseFact[] = [];
  const fieldCounts = new Map<CaseFactField, number>();
  const seenSpans = new Set<string>();
  const seenAmbiguous = new Set<string>();

  const nextId = (field: CaseFactField): string => {
    const idx = fieldCounts.get(field) ?? 0;
    fieldCounts.set(field, idx + 1);
    return `${documentId}:${field}:${idx}`;
  };

  for (const candidate of candidates) {
    const field = candidate.field;
    const lookup = anchorQuoteInOcr(ocrText, ocrLines, candidate.context_quote, candidate.raw_value, field);

    if (lookup.kind === 'missing') {
      // Invented or non-verbatim quote: drop silently rather than trusting ungrounded text.
      continue;
    }

    if (lookup.kind === 'ambiguous') {
      const dedupeKey = `${field}:${candidate.raw_value.trim()}`;
      if (seenAmbiguous.has(dedupeKey)) continue;
      seenAmbiguous.add(dedupeKey);
      provisional.push({
        id: nextId(field),
        documentId,
        field,
        status: 'ambiguous',
        rawValue: candidate.raw_value.trim(),
        labelQuote: candidate.label_quote,
        typedValue: null,
        anchor: null,
        note: lookup.reason,
      });
      issues.push({
        code: 'ambiguous_anchor',
        severity: 'warning',
        field,
        message: `Could not uniquely locate ${fieldLabel(field)} on the page: ${lookup.reason}`,
      });
      continue;
    }

    const printed = printedFieldValue(field, ocrText, lookup.anchor.valueSpan);
    if (printed === null) continue;

    const spanKey = `${field}:${lookup.anchor.valueSpan.start}:${lookup.anchor.valueSpan.end}`;
    if (seenSpans.has(spanKey)) continue;
    seenSpans.add(spanKey);

    const labelQuote = resolveLabelQuote(lookup.contextExcerpt, candidate.label_quote);
    const typedValue = parseByField(field, printed);

    if (!typedValue) {
      provisional.push({
        id: nextId(field),
        documentId,
        field,
        status: 'ambiguous',
        rawValue: lookup.valueExcerpt,
        labelQuote,
        typedValue: null,
        anchor: null,
        note: `Printed ${fieldLabel(field)} "${lookup.valueExcerpt}" could not be parsed unambiguously.`,
      });
      issues.push({
        code: 'ambiguous_anchor',
        severity: 'warning',
        field,
        message: `Printed ${fieldLabel(field)} ("${lookup.valueExcerpt}") is ambiguous and was not guessed.`,
      });
      continue;
    }

    // V2-compatible deadline safeguard for due_date.
    if (
      field === 'due_date' &&
      typedValue.kind === 'date' &&
      !isVerifiedDueDateLine(
        ocrText,
        lookup.anchor.contextSpan.start,
        lookup.anchor.contextSpan.end,
        lookup.contextExcerpt,
        typedValue.iso,
      )
    ) {
      provisional.push({
        id: nextId(field),
        documentId,
        field,
        status: 'unresolved',
        rawValue: lookup.valueExcerpt,
        labelQuote,
        typedValue: null,
        anchor: null,
        note: 'Due date line is conditional, revised, or lacks an explicit due-date label.',
      });
      issues.push({
        code: 'unverified_due_date',
        severity: 'warning',
        field: 'due_date',
        message: 'The due date line could not be verified as an unconditional due date and is withheld.',
      });
      continue;
    }

    if (lookup.missingBoxes) {
      issues.push({
        code: 'missing_ocr_boxes',
        severity: 'warning',
        field,
        message: `OCR line boxes did not cover ${fieldLabel(field)}; text match is preserved without image bounds.`,
        span: lookup.anchor.contextSpan,
      });
    }

    provisional.push({
      id: nextId(field),
      documentId,
      field,
      status: 'anchored',
      rawValue: lookup.valueExcerpt,
      labelQuote,
      typedValue,
      anchor: lookup.anchor,
    });
  }

  // Deduplicate identical anchored typed values for the same field, and detect
  // within-page contradictions where two distinct anchored values appear.
  const facts: CaseFact[] = [];
  const anchoredByField = new Map<CaseFactField, CaseFact[]>();
  for (const fact of provisional) {
    if (fact.status === 'anchored' && fact.typedValue) {
      const list = anchoredByField.get(fact.field) ?? [];
      list.push(fact);
      anchoredByField.set(fact.field, list);
    }
  }

  const droppedDuplicateIds = new Set<string>();
  const conflictingFields = new Set<CaseFactField>();

  for (const line of ocrText.split(LINE_BREAK)) {
    for (const cell of line.split(FIELD_SEPARATOR)) {
      const colon = cell.indexOf(':');
      const statusStatement = /^(?:(?:bank )?(?:payment|transfer|transaction)\b.*\b)?(?:not completed|reversed|returned|refunded|cancelled|canceled|failed|declined|pending|voided)\b/i.test(cell.trim());
      if (colon < 1 && !statusStatement) continue;
      const label = colon < 0 ? 'status' : cell.slice(0, colon).trim().replace(/\s+/g, ' ');
      const value = cell.slice(colon + 1).trim();
      for (const [field, list] of anchoredByField) {
        if (!CONTRADICTION_FIELDS.has(field) || !FIELD_LABELS[field]?.test(label)) continue;
        const printed = parseByField(field, value);
        if (printed && list.some(fact => typedValueKey(fact.typedValue!) === typedValueKey(printed))) continue;
        if (conflictingFields.has(field)) continue;
        conflictingFields.add(field);
        issues.push({
          code: 'contradictory_within_page', severity: 'error', field,
          message: `Another printed ${fieldLabel(field)} needs review before drafting.`,
        });
      }
    }
  }

  for (const [field, list] of anchoredByField.entries()) {
    if (list.length <= 1) continue;
    const byKey = new Map<string, CaseFact>();
    for (const fact of list) {
      const key = typedValueKey(fact.typedValue!);
      if (byKey.has(key)) {
        // Exact same typed value repeated on the page (e.g. header & summary); keep first.
        droppedDuplicateIds.add(fact.id);
      } else {
        byKey.set(key, fact);
      }
    }
    if (byKey.size > 1 && CONTRADICTION_FIELDS.has(field)) {
      conflictingFields.add(field);
      const values = [...byKey.values()].map((f) => f.rawValue).join(' and ');
      issues.push({
        code: 'contradictory_within_page',
        severity: 'error',
        field,
        message: `This page prints conflicting values for ${fieldLabel(field)} (${values}).`,
      });
    }
  }

  // Re-index final facts cleanly per field so IDs stay contiguous (`:0`, `:1`, ...).
  const finalCounts = new Map<CaseFactField, number>();
  for (const fact of provisional) {
    if (droppedDuplicateIds.has(fact.id)) continue;
    const idx = finalCounts.get(fact.field) ?? 0;
    finalCounts.set(fact.field, idx + 1);
    const id = `${documentId}:${fact.field}:${idx}`;
    if (fact.status === 'anchored' && conflictingFields.has(fact.field)) {
      facts.push({
        ...fact,
        id,
        status: 'conflicting',
        note: `Conflicting ${fieldLabel(fact.field)} values appear on the same page.`,
      });
    } else {
      facts.push({ ...fact, id });
    }
  }

  return { facts, issues };
}
