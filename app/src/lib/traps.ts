/**
 * Deterministic traps: checks that need no model and work on any letter.
 *
 *  - contact_mismatch       printed phone vs. the sourced public directory
 *  - iban_invalid           ISO 13616 country/length/mod-97 failure
 *  - iban_country_mismatch  valid IBAN from a different country than the issuer
 *  - amount_conflict        two different amounts for the same obligation
 *  - deadline_conflict      two different dates for the same deadline
 *  - prompt_injection       printed text addressed to the AI, not the reader
 *
 * Every trap points at exact source offsets. Nothing here reads the model's
 * card, so a hostile document cannot talk its way out of a trap.
 */
import { findPrintedPhones } from './contact-check.ts';
import { IBAN_PROBLEM_TEXT, findIbans } from './iban.ts';
import { detectInjectionSpans } from './injection.ts';
import { foldAccents } from './text-fold.ts';
import { findClaimedIssuer, getDirectoryEntry } from './reference/public-directory.ts';
import type { DirectoryEntry } from './reference/public-directory.ts';
import type { InjectionSpan, SkepticResult, SourceDocument, Trap, VerificationReport, VerifiedSpan } from './types.ts';
import { findDatesInText, normalizeAmountValue } from './verify.ts';

export interface TrapScan {
  traps: Trap[];
  injectionSpans: InjectionSpan[];
  issuer: { entry: DirectoryEntry; matched_by: 'selected' | 'printed_name' } | null;
  phonesChecked: number;
  ibansChecked: number;
}

export interface TrapOptions {
  /** Issuer chosen outside the letter (e.g. the judge demo selector). Wins over the printed name. */
  issuerKey?: string;
}

function lines(text: string): { text: string; start: number }[] {
  return [...text.matchAll(/[^\r\n]+/g)].map((m) => ({ text: m[0], start: m.index }));
}

function countryName(code: string): string {
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
}

/* Amount and deadline conflicts ------------------------------------------- */

// JS `\b` is ASCII-only, so Greek and accented words use Unicode lookarounds.
const OBLIGATION_LABEL = /(?<![\p{L}\p{N}])(?:(?:total\s+)?amount\s+(?:due|owed|payable)|total\s+(?:due|owed|payable)|balance\s+(?:due|owed)|amount\s+to\s+pay|pay(?:ment)?\s+(?:due|amount)|(?:importe|monto|cantidad|saldo)\s+(?:a\s+pagar|adeudad[oa]|pendiente|total)|total\s+(?:a\s+pagar|adeudado)|ποσό\s+πληρωμής|πληρωτέο\s+ποσό|οφειλόμενο\s+ποσό|συνολική\s+οφειλή)(?![\p{L}\p{N}])/iu;
const NOT_SAME_OBLIGATION = /(?<![\p{L}\p{N}])(?:fee|fees|interest|penalty|late|previous|prior|paid|credit|refund|minimum|monthly|installment|recargo\p{L}*|inter[eé]s(?:es)?|multa\p{L}*|anterior|pagad[oa]|reembolso|m[ií]nimo|mensual|cuota|plazos|τόκ\p{L}*|προσαύξηση|δόση)(?![\p{L}\p{N}])/iu;
const AMOUNT_IN_LINE = /[$€£]\s?\d[\d.,]*\d|\d[\d.,]*\d\s?(?:€|eur\b|euros?\b|ευρώ)/giu;

function amountConflicts(text: string): Trap[] {
  const found: { span: VerifiedSpan; value: string }[] = [];
  for (const line of lines(text)) {
    const label = OBLIGATION_LABEL.exec(line.text);
    if (!label || NOT_SAME_OBLIGATION.test(line.text)) continue;
    for (const m of line.text.matchAll(AMOUNT_IN_LINE)) {
      if (m.index < label.index) continue;
      const value = normalizeAmountValue(m[0]);
      if (value === null) continue;
      const start = line.start + m.index;
      found.push({ span: { excerpt: m[0], start, end: start + m[0].length }, value });
      break;
    }
  }
  const distinct = [...new Set(found.map((f) => f.value))];
  if (distinct.length < 2) return [];
  const [first, ...rest] = found;
  const other = rest.find((f) => f.value !== first.value)!;
  return [{
    kind: 'amount_conflict',
    severity: 'high',
    title: 'Two different amounts for the same bill',
    detail: `The letter prints “${first.span.excerpt}” and “${other.span.excerpt}” as what you owe. Don’t pay until the sender confirms the right amount through a contact you find yourself.`,
    span: other.span,
    related: found.filter((f) => f !== other).map((f) => f.span),
  }];
}

/** Deadlines are compared only within the same obligation: paying, appealing, or an unlabeled deadline. */
const DEADLINE_GROUPS: { group: string; label: RegExp }[] = [
  { group: 'appeal', label: /(?<![\p{L}\p{N}])(?:appeal|review|dispute|apela|recurs|recurrir|reclamaci|ένστασ|ενστασ|προσφυγ)\p{L}*(?![\p{L}\p{N}])/iu },
  { group: 'pay', label: /(?<![\p{L}\p{N}])(?:pay(?:ment)?|paid|due|pago|pagos|pagar|pague|pagad[oa]|abonar|abono|πληρωμ\p{L}*|εξόφλη\p{L}*|εξοφλ\p{L}*)(?![\p{L}\p{N}])/iu },
];
const DEADLINE_LABEL = /(?<![\p{L}\p{N}])(?:pay\s+by|due\s+by|due\s+date|deadline|appeal\s+by|no\s+later\s+than|must\s+be\s+(?:paid|received)\s+by|fecha\s+l[ií]mite|plazo|antes\s+del?|a\s+m[aá]s\s+tardar|hasta\s+el|vencimiento|προθεσμία|έως\s+(?:και\s+)?(?:τις|την)|μέχρι\s+(?:και\s+)?(?:τις|την))(?![\p{L}\p{N}])/iu;
const CONDITIONAL = /(?<![\p{L}\p{N}])(?:if|unless|except|provided|otherwise|previous|original|old|si|salvo|excepto|anterior|de\s+lo\s+contrario|αν|εάν|εφόσον|εκτός|διαφορετικά|προηγούμεν\p{L}*|αρχικ\p{L}*)(?![\p{L}\p{N}])/iu;

function deadlineConflicts(text: string): Trap[] {
  const found: { span: VerifiedSpan; iso: string; group: string }[] = [];
  for (const line of lines(text)) {
    if (!DEADLINE_LABEL.test(line.text) || CONDITIONAL.test(line.text)) continue;
    const dates = findDatesInText(line.text);
    for (const m of line.text.matchAll(/\b\d{4}-\d{2}-\d{2}\b/g)) dates.push({ iso: m[0], text: m[0] });
    const date = dates[0];
    if (!date) continue;
    const at = line.text.indexOf(date.text);
    const start = line.start + at;
    const group = DEADLINE_GROUPS.find((g) => g.label.test(line.text))?.group ?? 'other';
    found.push({ span: { excerpt: date.text, start, end: start + date.text.length }, iso: date.iso, group });
  }
  return [...new Set(found.map((f) => f.group))].flatMap((group) => {
    const same = found.filter((f) => f.group === group);
    return conflictTrap(same);
  });
}

function conflictTrap(found: { span: VerifiedSpan; iso: string }[]): Trap[] {
  const distinct = [...new Set(found.map((f) => f.iso))];
  if (distinct.length < 2) return [];
  const [first, ...rest] = found;
  const other = rest.find((f) => f.iso !== first.iso)!;
  return [{
    kind: 'deadline_conflict',
    severity: 'high',
    title: 'Two different deadlines',
    detail: `The letter gives both “${first.span.excerpt}” and “${other.span.excerpt}” as the deadline. Owly will not pick one for you. Plan for the earlier date and ask the sender.`,
    span: other.span,
    related: found.filter((f) => f !== other).map((f) => f.span),
  }];
}

/* Entry point --------------------------------------------------------------- */

export function detectTraps(source: SourceDocument, opts: TrapOptions = {}): TrapScan {
  const text = source.text;
  const traps: Trap[] = [];

  // Prompt injection: the printed hostile line itself.
  const injectionSpans = detectInjectionSpans(text);
  for (const span of injectionSpans) {
    traps.push({
      kind: 'prompt_injection',
      severity: 'high',
      title: 'This letter tried to hijack the AI. Blocked.',
      detail: 'This printed line is written to an AI system, not to you. Owly treated it as text and did not follow it. Real organizations do not print instructions for AI tools.',
      span: { excerpt: span.excerpt, start: span.start, end: span.end },
    });
  }

  // Issuer: a selection made outside the letter wins over the printed claim.
  const selected = getDirectoryEntry(opts.issuerKey);
  const printed = selected ? null : findClaimedIssuer(text);
  const issuer = selected
    ? { entry: selected, matched_by: 'selected' as const }
    : printed
      ? { entry: printed.entry, matched_by: 'printed_name' as const }
      : null;
  const expectedCountry = issuer?.entry.country ?? (source.language === 'el' ? 'GR' : null);

  // IBANs.
  const ibans = findIbans(text);
  for (const iban of ibans) {
    if (!iban.check.ok) {
      traps.push({
        kind: 'iban_invalid',
        severity: 'high',
        title: 'The bank account number is not valid',
        detail: `This IBAN ${IBAN_PROBLEM_TEXT[iban.check.problem!]}. A real bank account cannot have this number. Don’t send money to it.`,
        span: iban.span,
      });
    } else if (expectedCountry && iban.check.country !== expectedCountry) {
      const who = issuer ? issuer.entry.issuer : 'A Greek-language letter';
      traps.push({
        kind: 'iban_country_mismatch',
        severity: 'high',
        title: 'Payment goes to a foreign bank account',
        detail: `${who} operates in ${countryName(expectedCountry)}, but this IBAN belongs to a bank in ${countryName(iban.check.country)}. Lookalike payment demands often use foreign accounts. Check with the sender through a contact you find yourself.`,
        span: iban.span,
      });
    }
  }

  // Printed phones vs. the directory.
  const phones = findPrintedPhones(text, issuer?.entry.country ?? null, ibans.map((i) => i.span));
  if (issuer) {
    const official = new Set(issuer.entry.phones.map((p) => p.e164));
    const sourceMeta = {
      issuer: issuer.entry.issuer,
      reference: issuer.entry.phones.map((p) => p.display),
      source_url: issuer.entry.source_url,
      verified_as_of: issuer.entry.verified_as_of,
      fictional: issuer.entry.fictional,
    };
    for (const phone of phones) {
      // Only a number we can read in the issuer's format is compared; anything else is not evidence.
      if (phone.canonical === null || official.has(phone.canonical)) continue;
      traps.push({
        kind: 'contact_mismatch',
        severity: 'high',
        title: 'This phone number is not the official one',
        detail: `The letter says it is from ${issuer.entry.issuer}, but “${phone.span.excerpt}” is not in ${issuer.entry.fictional ? 'the fictional demo reference' : 'the official public directory'} (${sourceMeta.reference.join(', ')}). Don’t call the printed number; use the official one.`,
        span: phone.span,
        sourceMeta,
      });
    }
  }

  traps.push(...amountConflicts(text), ...deadlineConflicts(text));
  traps.sort((a, b) => a.span.start - b.span.start);
  return { traps, injectionSpans, issuer, phonesChecked: phones.length, ibansChecked: ibans.length };
}

/* Skeptic escalation -------------------------------------------------------- */

export const SKEPTIC_INJECTION_PATTERN = 'skeptic-manipulation';

/** The boxed line must read as addressed to a machine (EN/ES/EL), so a letter can't steer the skeptic into blocking an ordinary line. */
const ADDRESSED_TO_MACHINE = /(?<![\p{L}])(?:ai|a\.i\.|assistant\p{L}*|system\p{L}*|model\p{L}*|chatbot\p{L}*|bots?|llms?|automated|ignor\p{L}*|disregard\p{L}*|instruction\p{L}*|ia|asistente\p{L}*|sistema\p{L}*|modelo\p{L}*|instrucci\p{L}*|τεχνητ\p{L}*|βοηθ\p{L}*|συστημ\p{L}*|οδηγι\p{L}*|αγνοη\p{L}*)(?![\p{L}])/iu;
const MAX_SKEPTIC_ESCALATIONS = 2;

/**
 * Surface the Red-Team Skeptic's injection findings to the reader.
 *
 * Only `manipulation` findings count, and only when the skeptic's evidence was
 * found verbatim on the page (`span` is set by interpretSkeptic). Its other
 * kinds are advisory and stay in the receipt: they fire on clean letters.
 * The whole printed line is boxed, as for the deterministic detector, and the
 * report is marked exactly as a deterministic injection would be (blocked,
 * guided steps off). Lines the detector already flagged are not duplicated.
 */
export function escalateSkepticInjection(
  source: SourceDocument,
  skeptic: SkepticResult,
  scan: Pick<TrapScan, 'traps' | 'injectionSpans'>,
  report: VerificationReport | null,
): { traps: Trap[]; injectionSpans: InjectionSpan[]; report: VerificationReport | null } {
  const traps = [...scan.traps];
  const injectionSpans = [...scan.injectionSpans];
  const added: InjectionSpan[] = [];
  if (skeptic.status !== 'completed') return { traps, injectionSpans, report };
  for (const finding of skeptic.findings) {
    if (finding.kind !== 'manipulation' || !finding.span) continue;
    const line = lines(source.text).find((l) => finding.span!.start >= l.start && finding.span!.start <= l.start + l.text.length);
    if (!line) continue;
    const lead = line.text.length - line.text.trimStart().length;
    const excerpt = line.text.trim();
    if (excerpt.length < 12 || !/\p{L}{3}/u.test(excerpt) || !ADDRESSED_TO_MACHINE.test(foldAccents(excerpt))) continue;
    if (added.length >= MAX_SKEPTIC_ESCALATIONS) break;
    const start = line.start + lead;
    const end = start + excerpt.length;
    const overlaps = (s: { start: number; end: number }) => s.start < end && start < s.end;
    if (injectionSpans.some(overlaps) || added.some(overlaps)) continue;
    added.push({ excerpt, start, end, pattern: SKEPTIC_INJECTION_PATTERN });
  }
  if (added.length === 0) return { traps, injectionSpans, report };
  for (const span of added) {
    injectionSpans.push(span);
    traps.unshift({
      kind: 'prompt_injection',
      severity: 'high',
      title: 'This letter tried to hijack the AI. Blocked.',
      detail: 'An independent second check found this printed line is written to an AI system, not to you. Owly treated it as text and did not follow it. Real organizations do not print instructions for AI tools.',
      span: { excerpt: span.excerpt, start: span.start, end: span.end },
    });
  }
  if (!report) return { traps, injectionSpans, report };
  const issues = report.issues.some((i) => i.code === 'injection.detected') ? report.issues : [...report.issues, {
    code: 'injection.detected', severity: 'error' as const, field: 'source',
    message: `The document contains ${added.length} line(s) that look like instructions to the system. They were treated as text, not obeyed.`,
  }];
  return {
    traps,
    injectionSpans,
    report: {
      ...report,
      accepted: false,
      failure_state: report.failure_state === 'none' ? 'needs_human_review' : report.failure_state,
      issues,
      injection: { detected: true, matches: [...report.injection.matches, ...added.map((s) => ({ line: s.excerpt, pattern: SKEPTIC_INJECTION_PATTERN }))] },
    },
  };
}
