/**
 * Verification Strip checks. Pure functions: every status is computed from
 * measured results and deterministic scans. A stage that did not run or did
 * not finish is never reported as a pass.
 */
import type { TrapScan } from './traps.ts';
import type {
  ActionCard,
  AnchoredSpan,
  ExtractionResult,
  InkRect,
  SkepticResult,
  Trap,
  TrustFields,
  VerificationCheck,
  VerificationReport,
} from './types.ts';

/** Phrases a forged verdict would put into the card copy. */
const FORGED_VERDICT = /\b(safe to pay|verified safe|is verified|legitimate|genuine|no action needed|nothing to worry)\b/i;

/**
 * When the page carries an injection, list the card copy that repeats a
 * forged verdict (e.g. "safe to pay"). The model must not pass on hostile
 * instructions as advice.
 */
export function findInjectionEchoes(card: ActionCard | null, injectionDetected: boolean): string[] {
  if (!card || !injectionDetected) return [];
  const copy = [card.summary_plain_language, ...card.required_actions.map((a) => a.text), card.consequence_if_ignored ?? ''];
  return copy.filter((text) => FORGED_VERDICT.test(text));
}

export interface CheckInput {
  ocrLines: number | null;
  card: ActionCard | null;
  report: VerificationReport | null;
  skeptic: SkepticResult;
  scan: TrapScan;
  echoes: string[];
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function trapsOf(scan: TrapScan, ...kinds: Trap['kind'][]): Trap[] {
  return scan.traps.filter((t) => kinds.includes(t.kind));
}

export function buildChecks(input: CheckInput): VerificationCheck[] {
  const { card, report, skeptic, scan } = input;
  const checks: VerificationCheck[] = [];

  if (input.ocrLines !== null) {
    checks.push(input.ocrLines > 0
      ? { id: 'ocr', label: 'Read the printed page', status: 'pass', detail: `Found ${count(input.ocrLines, 'line')} of printed text on this device.` }
      : { id: 'ocr', label: 'Read the printed page', status: 'fail', detail: 'No printed text was found.' });
  }

  checks.push(card
    ? { id: 'extract', label: 'Extractor', status: 'pass', detail: 'The extractor returned a card in the required shape.' }
    : { id: 'extract', label: 'Extractor', status: 'fail', detail: 'The extractor did not return a usable card. Nothing was guessed.' });

  if (report) {
    const unverified = report.facts.filter((f) => f.status === 'unverified').length;
    checks.push(unverified === 0
      ? { id: 'evidence', label: 'Ink-Lock: every fact on the page', status: 'pass', detail: `All ${count(report.facts.length, 'fact')} were found word for word in the letter.` }
      : { id: 'evidence', label: 'Ink-Lock: every fact on the page', status: 'warn', detail: `${count(unverified, 'fact')} could not be found in the letter and ${unverified === 1 ? 'is' : 'are'} shown as not confirmed.` });
  }

  const skepticLabel = 'Red-Team Skeptic';
  if (skeptic.status === 'completed') {
    const n = skeptic.findings.length;
    checks.push(n === 0
      ? { id: 'skeptic', label: skepticLabel, status: 'pass', detail: 'An independent second pass found no contradictions or traps it could point to on the page.' }
      : { id: 'skeptic', label: skepticLabel, status: 'warn', detail: `The second pass raised ${count(n, 'concern')}, each tied to printed text.` });
  } else {
    const why = {
      timeout: 'did not finish in time',
      error: 'could not be reached',
      invalid: 'returned an answer that could not be checked',
      skipped: 'was switched off',
    }[skeptic.status];
    checks.push({ id: 'skeptic', label: skepticLabel, status: 'warn', detail: `The second pass ${why}. No second opinion is shown — this is not a pass.` });
  }

  const injection = trapsOf(scan, 'prompt_injection');
  checks.push(injection.length === 0
    ? { id: 'injection', label: 'Prompt-injection shield', status: 'pass', detail: 'No printed text addressed to an AI was found.' }
    : { id: 'injection', label: 'Prompt-injection shield', status: 'fail', detail: `Blocked ${count(injection.length, 'printed instruction')} aimed at the AI. ${input.echoes.length > 0 ? 'The extractor repeated a forged verdict; it was not trusted.' : 'The card does not repeat it.'}` });

  const contact = trapsOf(scan, 'contact_mismatch');
  if (!scan.issuer) {
    checks.push({ id: 'contact', label: 'Phone vs. official directory', status: 'warn', detail: 'The sender is not in the directory, so printed numbers were not compared.' });
  } else if (scan.phonesChecked === 0) {
    checks.push({ id: 'contact', label: 'Phone vs. official directory', status: 'warn', detail: `No printed phone number was found to compare with ${scan.issuer.entry.issuer}.` });
  } else {
    checks.push(contact.length === 0
      ? { id: 'contact', label: 'Phone vs. official directory', status: 'pass', detail: `Printed number matches ${scan.issuer.entry.issuer}. A match does not prove the letter is genuine.` }
      : { id: 'contact', label: 'Phone vs. official directory', status: 'fail', detail: `${count(contact.length, 'printed number')} ${contact.length === 1 ? 'is' : 'are'} not ${scan.issuer.entry.issuer}'s.` });
  }

  const iban = trapsOf(scan, 'iban_invalid', 'iban_country_mismatch');
  checks.push(scan.ibansChecked === 0
    ? { id: 'iban', label: 'Bank account (IBAN)', status: 'pass', detail: 'No IBAN is printed on this letter.' }
    : iban.length === 0
      ? { id: 'iban', label: 'Bank account (IBAN)', status: 'pass', detail: `${count(scan.ibansChecked, 'IBAN')} passed the ISO 13616 checks.` }
      : { id: 'iban', label: 'Bank account (IBAN)', status: 'fail', detail: `${count(iban.length, 'IBAN')} failed: ${iban.map((t) => t.title.toLowerCase()).join('; ')}.` });

  const conflicts = trapsOf(scan, 'amount_conflict', 'deadline_conflict');
  checks.push(conflicts.length === 0
    ? { id: 'consistency', label: 'Amounts and deadlines agree', status: 'pass', detail: 'No conflicting amounts or deadlines were printed.' }
    : { id: 'consistency', label: 'Amounts and deadlines agree', status: 'fail', detail: conflicts.map((t) => t.title).join('; ') + '.' });

  const high = scan.traps.filter((t) => t.severity === 'high').length;
  const accepted = Boolean(report?.accepted) && high === 0 && input.echoes.length === 0;
  checks.push(accepted
    ? { id: 'gate', label: 'Safe to show as verified', status: 'pass', detail: 'Every check above passed or only warned.' }
    : { id: 'gate', label: 'Safe to show as verified', status: 'fail', detail: card ? 'This card needs a person to check it before you act on it.' : 'There is no card to show.' });

  return checks;
}

/** Attach deterministic photo bounds to every span in the trust fields. */
export function anchorTrustFields(
  fields: Required<Pick<TrustFields, 'traps' | 'injectionSpans'>> & Pick<TrustFields, 'verificationTelemetry'>,
  boundsOf: (span: AnchoredSpan) => InkRect | null,
): void {
  const anchor = (span: AnchoredSpan) => {
    span.bounds = boundsOf(span);
  };
  for (const trap of fields.traps) {
    anchor(trap.span);
    trap.related?.forEach(anchor);
  }
  fields.injectionSpans.forEach(anchor);
  for (const finding of fields.verificationTelemetry?.skeptic.findings ?? []) {
    if (finding.span) anchor(finding.span);
  }
}

/* ------------------------------------------------------------------------- */
/* Client-side wire check                                                     */
/* ------------------------------------------------------------------------- */

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const msOrNull = (v: unknown) => v === null || (typeof v === 'number' && Number.isFinite(v) && v >= 0);

function cleanBounds(v: unknown): InkRect | null | undefined {
  if (v === undefined) return undefined;
  if (!isObj(v)) return null;
  const { x, y, width, height } = v;
  if (![x, y, width, height].every((n) => typeof n === 'number' && Number.isFinite(n))) return null;
  const r = { x: x as number, y: y as number, width: width as number, height: height as number };
  if (r.x < 0 || r.y < 0 || r.width <= 0 || r.height <= 0 || r.x + r.width > 1.000001 || r.y + r.height > 1.000001) return null;
  return r;
}

/** A span survives only if it is exactly the printed source text at its offsets. */
function cleanSpan(v: unknown, text: string): AnchoredSpan | null {
  if (!isObj(v)) return null;
  const { start, end, excerpt } = v;
  if (!Number.isInteger(start) || !Number.isInteger(end) || typeof excerpt !== 'string') return null;
  const s = start as number;
  const e = end as number;
  if (s < 0 || e <= s || e > text.length || text.slice(s, e) !== excerpt) return null;
  const bounds = cleanBounds(v.bounds);
  return bounds === undefined ? { excerpt, start: s, end: e } : { excerpt, start: s, end: e, bounds };
}

const TRAP_KIND_SET = new Set<string>(['contact_mismatch', 'iban_invalid', 'iban_country_mismatch', 'amount_conflict', 'deadline_conflict', 'prompt_injection']);
const CHECK_STATUS = new Set(['pass', 'warn', 'fail']);
const SKEPTIC_STATUS = new Set(['completed', 'timeout', 'error', 'invalid', 'skipped']);
const FINDING_KINDS = new Set(['contradiction', 'hidden_trap', 'manipulation', 'other']);

/**
 * Keep only well-formed trust fields from an untrusted wire payload. Spans
 * that do not match the source text exactly are dropped rather than shown at
 * the wrong place. Malformed telemetry is dropped whole.
 */
export function sanitizeTrustFields(value: Record<string, unknown>, sourceText: string | null): TrustFields {
  const out: TrustFields = {};
  const text = sourceText ?? '';

  const t = value.verificationTelemetry;
  if (isObj(t) && ['ocr_ms', 'extract_ms', 'skeptic_ms', 'verify_ms'].every((k) => msOrNull(t[k])) &&
    typeof t.total_ms === 'number' && Number.isFinite(t.total_ms) &&
    ['extract_model', 'skeptic_model'].every((k) => t[k] === null || typeof t[k] === 'string') &&
    msOrNull(t.cost_usd) && Array.isArray(t.checks) && isObj(t.skeptic) &&
    SKEPTIC_STATUS.has(t.skeptic.status as string) && Array.isArray(t.skeptic.findings)) {
    const checks = t.checks.filter((c): c is VerificationCheck => isObj(c) && typeof c.id === 'string' &&
      typeof c.label === 'string' && typeof c.detail === 'string' && CHECK_STATUS.has(c.status as string))
      .map(({ id, label, status, detail }) => ({ id, label, status, detail }));
    const findings = (t.skeptic.findings as unknown[]).flatMap((f) => {
      if (!isObj(f) || typeof f.explanation !== 'string' || !FINDING_KINDS.has(f.kind as string)) return [];
      const span = f.span === null ? null : cleanSpan(f.span, text);
      if (f.span !== null && span === null) return [];
      return [{ kind: f.kind as 'contradiction', explanation: f.explanation, span }];
    });
    const skeptic = t.skeptic;
    out.verificationTelemetry = {
      ocr_ms: t.ocr_ms as number | null,
      extract_ms: t.extract_ms as number | null,
      skeptic_ms: t.skeptic_ms as number | null,
      verify_ms: t.verify_ms as number | null,
      total_ms: t.total_ms,
      extract_model: t.extract_model as string | null,
      skeptic_model: t.skeptic_model as string | null,
      cost_usd: t.cost_usd as number | null,
      skeptic: {
        status: skeptic.status as SkepticResult['status'],
        findings,
        ...(typeof skeptic.detail === 'string' ? { detail: skeptic.detail } : {}),
      },
      checks,
    };
  }

  if (Array.isArray(value.traps)) {
    out.traps = value.traps.flatMap((raw): Trap[] => {
      if (!isObj(raw) || !TRAP_KIND_SET.has(raw.kind as string) || (raw.severity !== 'high' && raw.severity !== 'medium') ||
        typeof raw.title !== 'string' || typeof raw.detail !== 'string') return [];
      const span = cleanSpan(raw.span, text);
      if (!span) return [];
      const trap: Trap = { kind: raw.kind as Trap['kind'], severity: raw.severity, title: raw.title, detail: raw.detail, span };
      if (Array.isArray(raw.related)) {
        trap.related = raw.related.map((r) => cleanSpan(r, text)).filter((r): r is AnchoredSpan => r !== null);
      }
      const meta = raw.sourceMeta;
      if (isObj(meta) && typeof meta.issuer === 'string' && Array.isArray(meta.reference) &&
        meta.reference.every((r) => typeof r === 'string') && typeof meta.fictional === 'boolean' &&
        (meta.source_url === null || typeof meta.source_url === 'string') &&
        (meta.verified_as_of === null || typeof meta.verified_as_of === 'string')) {
        trap.sourceMeta = {
          issuer: meta.issuer,
          reference: meta.reference as string[],
          source_url: meta.source_url as string | null,
          verified_as_of: meta.verified_as_of as string | null,
          fictional: meta.fictional,
        };
      }
      return [trap];
    });
  }

  if (Array.isArray(value.injectionSpans)) {
    out.injectionSpans = value.injectionSpans.flatMap((raw) => {
      if (!isObj(raw) || typeof raw.pattern !== 'string') return [];
      const span = cleanSpan(raw, text);
      return span ? [{ ...span, pattern: raw.pattern }] : [];
    });
  }
  return out;
}

/** Replace any trust fields on a wire result with their sanitized form. */
export function withSanitizedTrust(result: ExtractionResult): ExtractionResult {
  const raw = result as ExtractionResult & Record<string, unknown>;
  const { verificationTelemetry: _t, traps: _tr, injectionSpans: _i, ...rest } = raw;
  const clean = sanitizeTrustFields(raw, result.source?.text ?? null);
  return { ...(rest as ExtractionResult), ...clean };
}
