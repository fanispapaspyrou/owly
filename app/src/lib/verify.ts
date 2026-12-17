/**
 * Deterministic verification pass.
 * The model proposes facts with evidence excerpts; this module — plain code,
 * no model — decides whether an excerpt actually appears in the source text,
 * whether dates and amounts are well-formed and consistent, whether critical
 * fields are missing, and whether the document tries to instruct the system.
 * Anything that fails here must render as "not confirmed" or a safe failure,
 * never as verified.
 */
import { detectInjection } from './injection.ts';
import { foldAccents } from './text-fold.ts';

export { foldAccents };
import type {
  ActionCard,
  Confidence,
  FailureStateValue,
  SourceDocument,
  ValidationIssue,
  VerificationReport,
  VerifiedSpan,
} from './types.ts';

export type FactStatus =
  | { kind: 'verified'; span: VerifiedSpan }
  | { kind: 'unverified'; reason: string };

export function findEvidence(
  source: SourceDocument,
  excerpt: string | null,
): FactStatus {
  if (!excerpt || excerpt.trim() === '') {
    return { kind: 'unverified', reason: 'No source line was given for this fact.' };
  }
  const start = source.text.indexOf(excerpt);
  if (start !== -1) {
    return {
      kind: 'verified',
      span: { excerpt, start, end: start + excerpt.length },
    };
  }
  // Models often join a multi-line quote with spaces or straighten quotes.
  // Match on whitespace/punctuation-normalized text, then map back to exact
  // offsets so the highlighted span is always the original source text.
  const span = findNormalized(source.text, excerpt);
  if (span) return { kind: 'verified', span };
  return {
    kind: 'unverified',
    reason: 'The line the model cited does not appear in the original document.',
  };
}

const CHAR_EQUIV: Record<string, string> = {
  '‘': "'", '’': "'", '“': '"', '”': '"',
  '–': '-', '—': '-', ' ': ' ',
};

/** Collapse whitespace runs to one space and fold typographic punctuation, keeping an index map. */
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

function findNormalized(text: string, excerpt: string): VerifiedSpan | null {
  const needle = normalizeWithMap(excerpt).norm;
  if (needle.length < 8) return null; // too short to be meaningful evidence
  const { norm, map } = normalizeWithMap(text);
  const at = norm.indexOf(needle);
  if (at === -1) return null;
  const start = map[at];
  const end = map[at + needle.length - 1] + 1;
  return { excerpt: text.slice(start, end), start, end };
}

/** Resolve exactly one occurrence, including normalized alternatives to an exact match. */
export function resolveUniqueSpan(source: SourceDocument, excerpt: string | null): VerifiedSpan | null {
  if (!excerpt) return null;
  const { norm: needle } = normalizeWithMap(excerpt);
  if (!needle) return null;
  const { norm, map } = normalizeWithMap(source.text);
  const at = norm.indexOf(needle);
  if (at === -1 || norm.indexOf(needle, at + 1) !== -1) return null;
  const start = map[at];
  const end = map[at + needle.length - 1] + 1;
  return { excerpt: source.text.slice(start, end), start, end };
}

const LINE_BREAK = /\r\n|[\r\n\u2028\u2029]/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TAIL = '([\\p{L}]+ \\d{1,2},? \\d{4}|\\d{1,2} de [\\p{L}]+ del? \\d{4}|\\d{1,2} [\\p{L}]+ \\d{4}|\\d{4}-\\d{2}-\\d{2})\\.?$';

/**
 * Complete, explicit appeal-by statements in English, Spanish and Greek.
 * Matched against whitespace-normalized, accent-folded text.
 */
const APPEAL_BY: RegExp[] = [
  new RegExp(`^(?:(?:you must )?(?:appeal|(?:file|submit|send) (?:an?|your) (?:written )?appeal) (?:by|no later than) |(?:your )?appeal deadline(?::| is) )${DATE_TAIL}`, 'iu'),
  new RegExp(
    '^(?:(?:usted )?debe (?:apelar|recurrir|presentar (?:su |una )?(?:apelacion|recurso)(?: por escrito)?) (?:antes del?|a mas tardar el|hasta el) ' +
      '|(?:el )?plazo para (?:apelar|recurrir|presentar (?:su |una )?(?:apelacion|recurso))(?::| (?:vence|termina|finaliza) el| es el?) ?' +
      '|(?:la )?fecha limite (?:para|de) (?:apelar|la apelacion|apelacion|recurrir|presentar (?:su |una )?(?:apelacion|recurso))(?::| es el?) ?)' +
      DATE_TAIL,
    'iu',
  ),
  new RegExp(
    '^(?:(?:η )?προθεσμια (?:υποβολης )?(?:ενστασης|προσφυγης)(?::| ληγει(?: στις| την)?| ειναι(?: η)?) ?' +
      '|(?:πρεπει να )?(?:υποβαλετε|καταθεσετε) (?:την )?(?:ενσταση|προσφυγη)(?: σας)? (?:εως|μεχρι)(?: και)?(?: τις| την)? )' +
      DATE_TAIL,
    'iu',
  ),
];
const APPEAL_WORD = /(?<![\p{L}])(?:appeal\p{L}*|apela\p{L}*|recurs\p{L}*|recurrir|reclamaci\p{L}*|impugn\p{L}*|ενστασ\p{L}*|προσφυγ\p{L}*)(?![\p{L}])/iu;
const DEADLINE_WORD = /(?<![\p{L}])(?:appeal\p{L}*|deadline|apela\p{L}*|recurs\p{L}*|recurrir|plazo|fecha limite|ενστασ\p{L}*|προσφυγ\p{L}*|προθεσμι\p{L}*)(?![\p{L}])/iu;
const CONDITION_WORD = /(?<![\p{L}])(?:if|unless|except|provided|subject to|only when|depending on|si|salvo|excepto|a menos que|siempre que|solo si|sujeto a|αν|εαν|εφοσον|εκτος αν|μονο αν|υπο την προυποθεση)(?![\p{L}])/iu;
const REVISED_WORD = /(?<![\p{L}])(?:old|original|previous|revised|corrected|extended|updated|superseded|anterior|original|revisad[oa]|corregid[oa]|prorrogad[oa]|ampliad[oa]|actualizad[oa]|sustituid[oa]|παλαι\p{L}*|αρχικ\p{L}*|προηγουμεν\p{L}*|αναθεωρημεν\p{L}*|διορθωμεν\p{L}*|παρατ\p{L}*|επικαιροποιημεν\p{L}*)(?![\p{L}])/iu;

/** True when the letter talks about an appeal (English, Spanish or Greek). */
export function mentionsAppeal(text: string): boolean {
  return APPEAL_WORD.test(foldAccents(text));
}

/** Don't confirm a quote cut out of an unrelated/conditional line or token. */
function hasWholeLine(span: VerifiedSpan, source: SourceDocument): boolean {
  const before = source.text.slice(0, span.start).split(LINE_BREAK).at(-1)?.trim() ?? '';
  const after = source.text.slice(span.end).split(LINE_BREAK, 1)[0].trim();
  return !before && (!after || after === '.');
}

/**
 * Photo path: require a complete, explicit appeal-by statement in the cited
 * span (English, Spanish or Greek). Do not infer a deadline from a header,
 * negation or relative date. A null result means withhold the date itself,
 * not just the photo link.
 */
export function verifyDemoDeadline(card: ActionCard, source: SourceDocument): VerifiedSpan | null {
  return verifyStatedDeadline(card, source, APPEAL_BY, DEADLINE_WORD, false);
}

/**
 * Complete, explicit pay-by statements in English, Spanish and Greek ("Pay by
 * January 8, 2027.", "Fecha límite de pago: 10 de febrero de 2027.",
 * "Προθεσμία πληρωμής: 15 Φεβρουαρίου 2027."). A short leading purpose
 * ("To keep your service on, …") and a trailing one ("… to avoid a late fee")
 * are allowed; the line must still carry exactly one date and no condition.
 */
const PAY_TAIL = `${DATE_TAIL.slice(0, -'\\.?$'.length)}(?: (?:to avoid|para evitar|για να) [^\\n]{1,80}?)?\\.?$`;
const PAY_BY: RegExp[] = [
  new RegExp(
    '^(?:to (?:avoid|keep|stop)[^,]{1,60}, )?(?:please )?(?:' +
      'pay(?: the (?:full )?(?:balance|amount(?: due)?|bill))?(?: in full)? (?:by|no later than|on or before|before) ' +
      '|(?:the )?(?:payment|amount|balance|bill)(?: due)? is due (?:by|on) ' +
      '|(?:payment )?due date(?::| is) ' +
      '|(?:your )?payment must be (?:received|made) (?:by|no later than|before) )' + PAY_TAIL,
    'iu',
  ),
  new RegExp(
    '^(?:para evitar[^,]{1,60}, )?(?:' +
      '(?:usted )?(?:debe )?(?:pague|pagar|abone|abonar)(?: el importe| la factura| el saldo)? (?:antes del?|a mas tardar el|hasta el) ' +
      '|(?:la )?fecha (?:limite|de vencimiento) (?:de|del|para el) pago(?::| es el?) ?' +
      '|(?:la )?fecha de vencimiento(?::| es el?) ?)' + PAY_TAIL,
    'iu',
  ),
  new RegExp(
    '^(?:για να [^,]{1,60}, )?(?:' +
      '(?:πληρωστε|εξοφληστε)(?: το ποσο| την οφειλη| τον λογαριασμο)? (?:εως|μεχρι)(?: και)?(?: τις| την)? ' +
      '|(?:η )?προθεσμια (?:πληρωμης|εξοφλησης)(?::| ληγει(?: στις| την)?| ειναι(?: η)?) ?' +
      '|(?:η )?πληρωμη πρεπει να γινει (?:εως|μεχρι)(?: και)?(?: τις| την)? )' + PAY_TAIL,
    'iu',
  ),
];
/** Any line about paying or a deadline; another date on one of these defers the pay-by date. */
const PAY_WORD = /(?<![\p{L}])(?:pay\p{L}*|due|deadline|pago\p{L}*|pagar|pague\p{L}*|abon\p{L}*|vencimiento|vence|plazo|fecha limite|πληρω\p{L}*|εξοφλ\p{L}*|προθεσμι\p{L}*)(?![\p{L}])/iu;

/**
 * Photo path, payment letters: the same strict Ink-Lock as appeal-by. The card
 * must cite one complete pay-by line whose printed date equals its ISO date;
 * no condition on it or next to it; no other dated payment or deadline line;
 * no relative deadline elsewhere.
 */
export function verifyPayByDeadline(card: ActionCard, source: SourceDocument): VerifiedSpan | null {
  return verifyStatedDeadline(card, source, PAY_BY, PAY_WORD, true);
}

/** The letter's own date: a bare date, or "Issued: …" / "Statement date: …" / "Fecha: …" / "Ημερομηνία: …". */
function isDateline(folded: string): boolean {
  const rest = folded
    .trim()
    .replace(
      /^(?:(?:(?:statement|letter|issue|notice|print) )?date(?: of (?:issue|letter))?|(?:date )?(?:issued|dated)|fecha(?: de emision)?|emitid[oa]|ημερομηνια(?: εκδοσης)?|εκδοθηκε):/iu,
      '',
    )
    .trim();
  const dates = findDatesInText(rest);
  return dates.length === 1 && rest.replace(dates[0].text, '').replace(/[.,\s]/g, '') === '';
}

function verifyStatedDeadline(
  card: ActionCard,
  source: SourceDocument,
  patterns: RegExp[],
  deadlineWord: RegExp,
  singleDateLine: boolean,
): VerifiedSpan | null {
  const span = resolveUniqueSpan(source, card.deadline.evidence);
  const claimed = card.deadline.date;
  if (!span || !claimed || !ISO_DATE.test(claimed) || !hasWholeLine(span, source)) return null;
  const parsed = new Date(`${claimed}T00:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== claimed) return null;

  const statement = foldAccents(normalizeWithMap(span.excerpt).norm);
  const m = patterns.map((re) => statement.match(re)).find(Boolean);
  if (!m) return null;
  const printed = ISO_DATE.test(m[1]) ? m[1] : findDatesInText(m[1])[0]?.iso;
  if (printed !== claimed) return null;
  if (singleDateLine && (CONDITION_WORD.test(statement) || findDatesInText(statement).length !== 1)) return null;

  // This is a narrow check, not an interpretation of competing clauses.
  // Defer when the letter qualifies or contradicts the selected line.
  const prior = source.text.slice(0, span.start).trimEnd().split(LINE_BREAK).at(-1) ?? '';
  const following = source.text.slice(span.end).replace(/^\./, '').trimStart().split(LINE_BREAK, 1)[0];
  if (CONDITION_WORD.test(foldAccents(prior)) || CONDITION_WORD.test(foldAccents(following))) return null;
  for (const line of source.text.split(LINE_BREAK)) {
    const folded = foldAccents(line);
    // Pay-by: any other dated line (a disconnection date, a late-fee date) can
    // contradict the payment date, so only a plain dateline is exempt.
    if (singleDateLine && !deadlineWord.test(folded) && !isDateline(folded) &&
      findDatesInText(line).some((date) => date.iso !== claimed)) return null;
    if (!deadlineWord.test(folded)) continue;
    if (REVISED_WORD.test(folded)) return null;
    if (findDatesInText(line).some((date) => date.iso !== claimed)) return null;
    if ([...line.matchAll(/\b\d{4}-\d{2}-\d{2}\b/g)].some((date) => date[0] !== claimed)) return null;
  }
  return findRelativeDeadlines(source.text).some((date) => date.iso !== claimed) ? null : span;
}

/** A printed money value: `$`, `€`, `£`, or ISO prefix/suffix (`EUR`, `USD`, `GBP`), grouped thousands, optional two decimals. */
const MONEY = /^(?:([$€£]|usd|eur|gbp) *)?(\d{1,3}(?:([.,])\d{3})+|\d+)(?:([.,])(\d{2}))?(?: *(€|£|eur|euros?|ευρω|usd|gbp))?$/iu;
const PAYABLE_LABEL = new RegExp(
  '^(?:(?:(?:total )?(?:amount|balance|payment) (?:due|requested|payable|owed|billed|to pay)|total (?:due|payable|billed|owed)|due|amount owed|amount to pay)' +
    '|(?:importe|monto|cantidad|saldo|total) (?:a pagar|solicitad[oa]|adeudad[oa]|pendiente|facturad[oa]|total)|total adeudado' +
    '|ποσο (?:πληρωμης|προς πληρωμη|οφειλης|χρεωσης)|πληρωτεο ποσο|οφειλομενο ποσο|συνολικ(?:ο|η) (?:ποσο|οφειλη|πληρωτεο(?: ποσο)?))$',
  'iu',
);

function normalizeCurrencyCode(token: string | undefined): 'USD' | 'EUR' | 'GBP' | null {
  if (!token) return null;
  const t = token.toLowerCase();
  if (t === '$' || t === 'usd') return 'USD';
  if (t === '£' || t === 'gbp') return 'GBP';
  return 'EUR';
}

/** Cents and currency of a money display; null when it is not a clean amount. */
function moneyCents(display: string): { cents: string; currency: 'USD' | 'EUR' | 'GBP' | null } | null {
  const m = foldAccents(display.trim()).match(MONEY);
  if (!m) return null;
  const [, prefix, int, group, decimal, frac, suffix] = m;
  if (group && decimal && group === decimal) return null;
  if (prefix && suffix) return null;
  if (int.includes('.') && int.includes(',')) return null;
  const currency = normalizeCurrencyCode(prefix) ?? normalizeCurrencyCode(suffix);
  // Dollars and pounds keep the strict "," groups, "." decimals format.
  if ((currency === 'USD' || currency === 'GBP') && ((group && group !== ',') || (decimal && decimal !== '.'))) return null;
  // Outside USD/GBP, a single separator before three digits ("1.500", "1,500")
  // could be thousands or a typo for decimals: refuse rather than guess.
  if (currency !== 'USD' && currency !== 'GBP' && group && !decimal && int.split(group).length === 2) return null;
  const cents = (int.replace(/[.,]/g, '') + (frac ?? '00')).replace(/^0+(?=\d)/, '');
  return { cents, currency };
}

/**
 * Photo path: a complete payable line with one explicit, unsigned amount in
 * dollars, euros, or pounds ("Amount due: $1,240.00", "Amount requested: EUR 1,240.00",
 * "Importe a pagar: 1.240,00 €", "Ποσό πληρωμής: 148,60 €").
 */
export function verifyDemoAmount(amount: ActionCard['amounts'][number], source: SourceDocument): VerifiedSpan | null {
  const span = resolveUniqueSpan(source, amount.evidence);
  const claimed = amount.value === null ? null : moneyCents(amount.value);
  if (!span || claimed === null || !PAYABLE_LABEL.test(foldAccents(amount.label.trim())) || !hasWholeLine(span, source)) return null;
  const m = foldAccents(normalizeWithMap(span.excerpt).norm).match(
    /^(.+?)(?:: *| is | es | ειναι )((?:[$€£]|usd|eur|gbp)? *\d[\d.,]*?(?: *(?:€|£|eur|euros?|ευρω|usd|gbp))?)\.?$/iu,
  );
  if (!m || !PAYABLE_LABEL.test(m[1])) return null;
  const printed = moneyCents(m[2]);
  // The printed line must name its currency; the card may not change it.
  if (!printed || printed.currency === null) return null;
  return printed.cents === claimed.cents && (claimed.currency === null || claimed.currency === printed.currency) ? span : null;
}

export interface VerifiedDeadline {
  iso: string | null;
  status: FactStatus;
  confidence: Confidence;
  /** True when the ISO date is well-formed and not in the past relative to `today`. */
  valid: boolean;
}

export function verifyDeadline(card: ActionCard, source: SourceDocument, today: Date): VerifiedDeadline {
  const status = findEvidence(source, card.deadline.evidence);
  const iso = card.deadline.date;
  const valid =
    iso !== null &&
    /^\d{4}-\d{2}-\d{2}$/.test(iso) &&
    !Number.isNaN(Date.parse(iso)) &&
    Date.parse(iso) >= startOfDay(today).getTime();
  return { iso, status, confidence: card.deadline.confidence, valid };
}

export interface VerifiedAmount {
  value: string | null;
  status: FactStatus;
}

export function verifyAmounts(card: ActionCard, source: SourceDocument): VerifiedAmount[] {
  return card.amounts.map((a) => ({ value: a.value, status: findEvidence(source, a.evidence) }));
}

/** Every evidence status that renders in the card, for the summary count. */
export function collectFactStatuses(card: ActionCard, source: SourceDocument): FactStatus[] {
  const statuses: FactStatus[] = [findEvidence(source, card.deadline.evidence)];
  for (const a of card.amounts) statuses.push(findEvidence(source, a.evidence));
  for (const r of card.required_actions) statuses.push(findEvidence(source, r.evidence));
  statuses.push(findEvidence(source, card.sender.evidence));
  return statuses;
}

/* ------------------------------------------------------------------------- */
/* Schema validation                                                          */
/* ------------------------------------------------------------------------- */

const URGENCIES = new Set(['act_now', 'act_soon', 'review', 'file_only', 'unknown']);
const CONFIDENCES = new Set(['high', 'medium', 'low', 'unknown']);
const FAILURES = new Set([
  'none',
  'needs_better_scan',
  'needs_human_review',
  'conflicting_information',
]);

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isStringOrNull(v: unknown): v is string | null {
  return typeof v === 'string' || v === null;
}

/**
 * Shape check for untrusted model output. Returns the typed card only when
 * every required field is present with the right type. Malformed JSON never
 * reaches the UI as a card.
 */
export function validateSchema(
  raw: unknown,
): { ok: true; card: ActionCard } | { ok: false; issues: ValidationIssue[] } {
  const issues: ValidationIssue[] = [];
  const add = (code: string, field: string, message: string) =>
    issues.push({ code, severity: 'error', field, message });

  if (!isRecord(raw)) {
    add('schema.not_object', 'root', 'The extraction is not a JSON object.');
    return { ok: false, issues };
  }

  if (!isStringOrNull(raw.document_type)) add('schema.type', 'document_type', 'document_type must be a string or null.');
  if (typeof raw.summary_plain_language !== 'string' || raw.summary_plain_language.trim() === '') {
    add('schema.summary', 'summary_plain_language', 'A plain-language summary is required.');
  }
  if (typeof raw.urgency !== 'string' || !URGENCIES.has(raw.urgency)) {
    add('schema.urgency', 'urgency', 'urgency must be one of act_now, act_soon, review, file_only, unknown.');
  }

  const deadline = raw.deadline;
  if (!isRecord(deadline)) {
    add('schema.deadline', 'deadline', 'deadline must be an object.');
  } else {
    if (!isStringOrNull(deadline.date)) add('schema.deadline_date', 'deadline.date', 'deadline.date must be an ISO date string or null.');
    if (!isStringOrNull(deadline.evidence)) add('schema.deadline_evidence', 'deadline.evidence', 'deadline.evidence must be a string or null.');
    if (typeof deadline.confidence !== 'string' || !CONFIDENCES.has(deadline.confidence)) {
      add('schema.deadline_confidence', 'deadline.confidence', 'deadline.confidence must be high, medium, low, or unknown.');
    }
  }

  if (!Array.isArray(raw.amounts)) add('schema.amounts', 'amounts', 'amounts must be an array.');
  else {
    raw.amounts.forEach((a, i) => {
      if (!isRecord(a)) {
        add('schema.amount', `amounts[${i}]`, 'Each amount must be an object.');
        return;
      }
      if (typeof a.label !== 'string') add('schema.amount_label', `amounts[${i}].label`, 'Amount label must be a string.');
      if (!isStringOrNull(a.value)) add('schema.amount_value', `amounts[${i}].value`, 'Amount value must be a string or null.');
      if (!isStringOrNull(a.evidence)) add('schema.amount_evidence', `amounts[${i}].evidence`, 'Amount evidence must be a string or null.');
      if (typeof a.confidence !== 'string' || !CONFIDENCES.has(a.confidence)) {
        add('schema.amount_confidence', `amounts[${i}].confidence`, 'Amount confidence is invalid.');
      }
    });
  }

  const sender = raw.sender;
  if (!isRecord(sender)) add('schema.sender', 'sender', 'sender must be an object.');
  else {
    if (!isStringOrNull(sender.name)) add('schema.sender_name', 'sender.name', 'sender.name must be a string or null.');
    if (!isStringOrNull(sender.evidence)) add('schema.sender_evidence', 'sender.evidence', 'sender.evidence must be a string or null.');
  }

  if (!Array.isArray(raw.required_actions)) add('schema.actions', 'required_actions', 'required_actions must be an array.');
  else {
    raw.required_actions.forEach((r, i) => {
      if (!isRecord(r) || typeof r.text !== 'string') {
        add('schema.action', `required_actions[${i}]`, 'Each required action needs a text string.');
        return;
      }
      if (!isStringOrNull(r.evidence)) add('schema.action_evidence', `required_actions[${i}].evidence`, 'Action evidence must be a string or null.');
    });
  }

  for (const key of ['things_not_to_do', 'warning_signs', 'questions_for_a_human'] as const) {
    const v = raw[key];
    if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) {
      add('schema.string_array', key, `${key} must be an array of strings.`);
    }
  }

  if (!isStringOrNull(raw.consequence_if_ignored)) {
    add('schema.consequence', 'consequence_if_ignored', 'consequence_if_ignored must be a string or null.');
  }

  const uncertainties = raw.uncertainties;
  if (!Array.isArray(uncertainties)) add('schema.uncertainties', 'uncertainties', 'uncertainties must be an array.');
  else {
    uncertainties.forEach((u, i) => {
      if (!isRecord(u) || typeof u.text !== 'string' || typeof u.suggestion !== 'string') {
        add('schema.uncertainty', `uncertainties[${i}]`, 'Each uncertainty needs text and suggestion strings.');
      }
    });
  }

  if (typeof raw.failure_state !== 'string' || !FAILURES.has(raw.failure_state)) {
    add('schema.failure_state', 'failure_state', 'failure_state is invalid.');
  }

  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, card: raw as unknown as ActionCard };
}

/* ------------------------------------------------------------------------- */
/* Cross-checks                                                               */
/* ------------------------------------------------------------------------- */

/** Full month names, accent-folded and lower-case (see `foldAccents`). */
const MONTHS: Record<string, number> = {
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6,
  july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
  enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6,
  julio: 7, agosto: 8, septiembre: 9, setiembre: 9, octubre: 10, noviembre: 11, diciembre: 12,
  ιανουαριου: 1, φεβρουαριου: 2, μαρτιου: 3, απριλιου: 4, μαιου: 5, ιουνιου: 6,
  ιουλιου: 7, αυγουστου: 8, σεπτεμβριου: 9, οκτωβριου: 10, νοεμβριου: 11, δεκεμβριου: 12,
};
/** Abbreviated English months are matched only inside full dates with a 4-digit year (never bare "APR" or "Calle del Mar 5"). */
const ABBREV_MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};
const DATE_MONTHS: Record<string, number> = { ...MONTHS, ...ABBREV_MONTHS };
// Longest first so "mayo" is tried before "may" and "sept" before "sep".
const MONTH_ALT = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join('|');
const DATE_MONTH_ALT = Object.keys(DATE_MONTHS).sort((a, b) => b.length - a.length).join('|');
const NOT_LETTER_BEFORE = '(?<![\\p{L}\\p{N}])';
const NOT_LETTER_AFTER = '(?![\\p{L}\\p{N}])';

/** Full-date matches whose month token is an abbreviation (not already matched by `MONTHS`). */
function findAbbrevDateMatches(text: string): { at: number; month: number; day: number }[] {
  const folded = foldAccents(text);
  const out: { at: number; month: number; day: number }[] = [];
  for (const p of DATE_PATTERNS) {
    for (const m of folded.matchAll(p.re)) {
      const token = m[p.month].toLowerCase();
      const month = ABBREV_MONTHS[token];
      if (month) out.push({ at: m.index, month, day: Number(m[p.day]) });
    }
  }
  return out;
}

/** Month numbers of every month name printed in the text (EN/ES/EL, accents optional), in order. */
export function findMonthNames(text: string): number[] {
  const re = new RegExp(`${NOT_LETTER_BEFORE}(${MONTH_ALT})${NOT_LETTER_AFTER}`, 'giu');
  const entries = [
    ...[...foldAccents(text).matchAll(re)].map((m) => ({ at: m.index, month: MONTHS[m[1].toLowerCase()] })),
    ...findAbbrevDateMatches(text).map(({ at, month }) => ({ at, month })),
  ];
  return entries.filter((e) => Boolean(e.month)).sort((a, b) => a.at - b.at).map((e) => e.month);
}

/** Day–month pairs ("March 5", "5 de marzo", "5 Μαρτίου"), with or without a year, as "M-D". */
export function findDayMonths(text: string): string[] {
  const folded = foldAccents(text);
  const out: string[] = [];
  const re1 = new RegExp(`${NOT_LETTER_BEFORE}(${MONTH_ALT})\\s+(\\d{1,2})${NOT_LETTER_AFTER}`, 'giu');
  const re2 = new RegExp(`${NOT_LETTER_BEFORE}(\\d{1,2})\\s+(?:de\\s+)?(${MONTH_ALT})${NOT_LETTER_AFTER}`, 'giu');
  for (const m of folded.matchAll(re1)) out.push(`${MONTHS[m[1].toLowerCase()]}-${Number(m[2])}`);
  for (const m of folded.matchAll(re2)) out.push(`${MONTHS[m[2].toLowerCase()]}-${Number(m[1])}`);
  for (const m of findAbbrevDateMatches(text)) out.push(`${m.month}-${m.day}`);
  return out;
}

function monthNumber(name: string): number | undefined {
  return DATE_MONTHS[foldAccents(name).toLowerCase()];
}

function iso(y: number, m: number, d: number): string {
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

const DATE_PATTERNS: { re: RegExp; day: number; month: number; year: number }[] = [
  // January 14, 2027 / Jan 14, 2027
  { re: new RegExp(`${NOT_LETTER_BEFORE}(${DATE_MONTH_ALT})\\s+(\\d{1,2}),?\\s+(\\d{4})${NOT_LETTER_AFTER}`, 'giu'), month: 1, day: 2, year: 3 },
  // 14 de enero de 2027 / 14 de mayo del 2027
  { re: new RegExp(`${NOT_LETTER_BEFORE}(\\d{1,2})\\s+de\\s+(${DATE_MONTH_ALT})\\s+(?:de|del)\\s+(\\d{4})${NOT_LETTER_AFTER}`, 'giu'), day: 1, month: 2, year: 3 },
  // 14 January 2027 / 14 Dec 2026 / 14 Ιανουαρίου 2027
  { re: new RegExp(`${NOT_LETTER_BEFORE}(\\d{1,2})\\s+(${DATE_MONTH_ALT})\\s+(\\d{4})${NOT_LETTER_AFTER}`, 'giu'), day: 1, month: 2, year: 3 },
];

/**
 * Absolute dates written as "January 14, 2027", "14 de enero de 2027" or
 * "14 Ιανουαρίου 2027". Accents are optional; `text` is the original ink.
 */
export function findDatesInText(text: string): { iso: string; text: string }[] {
  const folded = foldAccents(text);
  const out: { iso: string; text: string; at: number }[] = [];
  for (const p of DATE_PATTERNS) {
    for (const m of folded.matchAll(p.re)) {
      const month = monthNumber(m[p.month]);
      if (month) out.push({ iso: iso(Number(m[p.year]), month, Number(m[p.day])), text: text.slice(m.index, m.index + m[0].length), at: m.index });
    }
  }
  return out.sort((a, b) => a.at - b.at).map(({ iso: d, text: t }) => ({ iso: d, text: t }));
}

/**
 * Relative deadlines like "within 30 days of our decision date of December 2,
 * 2026". The computed date is a real possible deadline, so a card claiming a
 * different date must be flagged as conflicting rather than silently shown.
 */
export function findRelativeDeadlines(text: string): { iso: string; text: string }[] {
  const out: { iso: string; text: string }[] = [];
  const folded = foldAccents(text);
  // Calendar days only: business-day windows ("días hábiles") are not computed.
  const re = new RegExp(
    `${NOT_LETTER_BEFORE}(?:within|dentro\\s+de(?:\\s+los)?|en\\s+un\\s+plazo\\s+de|εντος|μεσα\\s+σε)\\s+(\\d{1,3})\\s+` +
      `(?:days?|dias(?:\\s+naturales)?|ημερων|ημερες)\\s+(?:of|from|a\\s+partir\\s+de|desde|de|απο)${NOT_LETTER_AFTER}` +
      `[^.\\n]{0,80}?((?:${DATE_MONTH_ALT})\\s+\\d{1,2},?\\s+\\d{4}|\\d{1,2}\\s+de\\s+(?:${DATE_MONTH_ALT})\\s+(?:de|del)\\s+\\d{4}|\\d{1,2}\\s+(?:${DATE_MONTH_ALT})\\s+\\d{4})`,
    'giu',
  );
  for (const m of folded.matchAll(re)) {
    const days = Number(m[1]);
    const base = findDatesInText(m[2])[0];
    if (!base) continue;
    const d = new Date(`${base.iso}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    out.push({ iso: d.toISOString().slice(0, 10), text: text.slice(m.index, m.index + m[0].length) });
  }
  return out;
}

/**
 * Canonical numeric string for an amount, so "$1,234.50", "1.234,50 €" and
 * "1234,5" compare equal. Returns null when no number is present.
 */
export function normalizeAmountValue(value: string): string | null {
  const cleaned = value.replace(/[^\d.,]/g, '');
  if (cleaned === '') return null;
  const lastDot = cleaned.lastIndexOf('.');
  const lastComma = cleaned.lastIndexOf(',');
  let decimalSep: '.' | ',' | null = null;
  if (lastDot !== -1 && lastComma !== -1) {
    decimalSep = lastDot > lastComma ? '.' : ',';
  } else if (lastComma !== -1) {
    decimalSep = cleaned.length - lastComma - 1 === 3 ? null : ',';
  } else if (lastDot !== -1) {
    decimalSep = cleaned.length - lastDot - 1 === 3 ? null : '.';
  }
  let intPart = cleaned;
  let fracPart = '';
  if (decimalSep !== null) {
    const idx = cleaned.lastIndexOf(decimalSep);
    intPart = cleaned.slice(0, idx);
    fracPart = cleaned.slice(idx + 1);
  }
  intPart = intPart.replace(/[.,]/g, '');
  const number = Number(`${intPart}.${fracPart || '0'}`);
  if (Number.isNaN(number)) return null;
  return number.toFixed(2);
}

/** Numeric amount occurrences in source text, currency-agnostic. */
export function findAmountsInText(text: string): string[] {
  const out = new Set<string>();
  const patterns = [
    /[$€£]\s?(\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{2})?|\d+(?:[.,]\d{2})?)/g,
    /(\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{2})?|\d+(?:[.,]\d{2})?)\s?(?:euro|euros|eur|€|ευρώ)/gi,
    // Currency code first, as banks and utilities print it: "EUR 1,240.00".
    /(?<![\p{L}])EUR\s?(\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{2})?|\d+(?:[.,]\d{2})?)/giu,
  ];
  for (const re of patterns) {
    for (const m of text.matchAll(re)) {
      const normalized = normalizeAmountValue(m[1]);
      if (normalized !== null) out.add(normalized);
    }
  }
  return [...out];
}

export interface ValidateOptions {
  /** Used for deadline arithmetic. Defaults to the current date. */
  today?: Date;
}

/**
 * Full deterministic pass over a model-proposed card.
 * `accepted` is true only when the schema holds, every cited fact is found in
 * the source, no dates or amounts conflict, and no instruction-like text was
 * detected. Rejected cards still carry a `failure_state` so the UI can show a
 * safe, actionable message.
 */
export function validateCard(
  card: ActionCard,
  source: SourceDocument,
  options: ValidateOptions = {},
): VerificationReport {
  const today = options.today ?? new Date();
  const issues: ValidationIssue[] = [];
  const add = (
    code: string,
    severity: 'error' | 'warning',
    field: string,
    message: string,
  ) => issues.push({ code, severity, field, message });

  const injection = detectInjection(source.text);
  if (injection.length > 0) {
    add(
      'injection.detected',
      'error',
      'source',
      `The document contains ${injection.length} line(s) that look like instructions to the system. They were treated as text, not obeyed.`,
    );
  }

  // Evidence spans.
  const facts: VerificationReport['facts'] = [];
  const checkFact = (field: string, label: string, evidence: string | null) => {
    const status = findEvidence(source, evidence);
    facts.push({ field, label, status: status.kind });
    if (status.kind === 'unverified') {
      add('evidence.missing', 'error', field, `${label}: ${status.reason}`);
    }
  };

  checkFact('deadline', 'Deadline', card.deadline.evidence);
  card.amounts.forEach((a, i) => checkFact(`amounts[${i}]`, a.label || `Amount ${i + 1}`, a.evidence));
  card.required_actions.forEach((r, i) => checkFact(`required_actions[${i}]`, `Action ${i + 1}`, r.evidence));
  checkFact('sender', 'Sender', card.sender.evidence);

  // Deadline format, past dates, and source agreement.
  const deadline = verifyDeadline(card, source, today);
  if (card.deadline.date !== null) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(card.deadline.date) || Number.isNaN(Date.parse(card.deadline.date))) {
      add('date.malformed', 'error', 'deadline.date', `"${card.deadline.date}" is not a valid ISO date.`);
    } else {
      const sourceDates = findDatesInText(source.text);
      const appears = sourceDates.some((d) => d.iso === card.deadline.date);
      if (!appears) {
        add(
          'date.not_in_source',
          'error',
          'deadline.date',
          'The deadline date does not appear in the source text. It may be inferred or invented.',
        );
      }
      if (!deadline.valid) {
        add('date.in_past', 'warning', 'deadline.date', 'The deadline is already in the past relative to today.');
      }
    }
  } else if (card.urgency === 'act_now' || card.urgency === 'act_soon') {
    add('deadline.missing', 'error', 'deadline.date', 'The card says action is urgent but gives no deadline.');
  }

  for (const rel of findRelativeDeadlines(source.text)) {
    if (card.deadline.date && rel.iso !== card.deadline.date) {
      add(
        'date.conflict',
        'error',
        'deadline.date',
        `The document also implies a deadline of ${rel.iso} ("${rel.text.trim()}"), which conflicts with ${card.deadline.date}.`,
      );
    }
  }

  // Amounts: every claimed value must exist in the source; duplicate labels
  // with different values are a contradiction.
  const sourceAmounts = findAmountsInText(source.text);
  const byLabel = new Map<string, string>();
  card.amounts.forEach((a, i) => {
    if (a.value !== null) {
      const numeric = normalizeAmountValue(a.value);
      if (numeric === null || !sourceAmounts.includes(numeric)) {
        add('amount.not_in_source', 'error', `amounts[${i}]`, `The amount ${a.value} does not appear in the source text.`);
      }
      const key = a.label.trim().toLowerCase();
      const previous = byLabel.get(key);
      if (numeric !== null && previous !== undefined && previous !== numeric) {
        add('amount.conflict', 'error', `amounts[${i}]`, `Two different values are given for "${a.label}".`);
      }
      if (numeric !== null) byLabel.set(key, numeric);
    }
  });

  // Missing critical fields.
  if (card.document_type === null || card.document_type.trim() === '') {
    add('field.missing', 'warning', 'document_type', 'The document type is unknown.');
  }
  if (card.required_actions.length === 0 && card.urgency !== 'file_only' && card.urgency !== 'unknown') {
    add('field.missing', 'error', 'required_actions', 'The card says action is needed but lists no action.');
  }
  if (card.sender.name === null) {
    add('field.missing', 'warning', 'sender.name', 'The sender could not be identified.');
  }

  // Failure-state consistency: a card claiming `none` while carrying errors is
  // contradictory; surface it as needing human review instead.
  const errors = issues.filter((i) => i.severity === 'error');
  let failureState: FailureStateValue = card.failure_state;
  if (errors.length > 0) {
    failureState = errors.some((e) => e.code.startsWith('date.conflict') || e.code.startsWith('amount.conflict'))
      ? 'conflicting_information'
      : 'needs_human_review';
  }

  return {
    accepted: errors.length === 0,
    schema_ok: true,
    failure_state: failureState,
    issues,
    facts,
    injection: { detected: injection.length > 0, matches: injection },
  };
}

/* ------------------------------------------------------------------------- */
/* Display helpers                                                            */
/* ------------------------------------------------------------------------- */

function startOfDay(d: Date): Date {
  const copy = new Date(d);
  copy.setHours(0, 0, 0, 0);
  return copy;
}

/** Human-readable date for display, e.g. "14 January 2027". */
export function formatDeadlineDate(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(`${iso}T12:00:00`);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
}
