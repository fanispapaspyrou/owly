/**
 * Cross-language Ink Lock (V2 Milestone 2). Shared by the proxy and the browser.
 *
 * A translation may change only the human-readable copy of a verified card:
 * the summary, document type, next steps, warnings, questions, uncertainties
 * and trap titles/details. It can never touch dates, amounts, evidence quotes,
 * confidence, urgency, failure state, or any trap kind/span/offset.
 *
 * This holds by construction: the model only ever sees a flat map of those
 * strings, and the translated card is rebuilt from a clone of the verified
 * source. `checkTranslationLocked` then proves it byte-for-byte, and every
 * translated string must keep the exact numbers and currency symbols of its
 * source string. A string that fails keeps its original wording.
 */
import type { ActionCard, Trap, Urgency } from './types.ts';
import { TRAP_KINDS } from './types.ts';
import { findDatesInText, findDayMonths, findMonthNames, foldAccents } from './verify.ts';

export const CARD_LANGUAGES = ['en', 'es', 'el'] as const;
export type CardLanguage = (typeof CARD_LANGUAGES)[number];
/** Verified cards are written in English (see the extractor prompt). */
export const SOURCE_CARD_LANGUAGE: CardLanguage = 'en';

export const LANGUAGE_NAMES: Record<CardLanguage, { english: string; native: string; short: string }> = {
  en: { english: 'English', native: 'English', short: 'EN' },
  es: { english: 'Spanish', native: 'Español', short: 'ES' },
  el: { english: 'Greek', native: 'Ελληνικά', short: 'ΕΛ' },
};

export function isCardLanguage(value: unknown): value is CardLanguage {
  return typeof value === 'string' && (CARD_LANGUAGES as readonly string[]).includes(value);
}

/** Fixed urgency copy per language. Deterministic, never model-written. */
export const URGENCY_COPY_BY_LANGUAGE: Record<CardLanguage, Record<Urgency, { label: string; sub: string }>> = {
  en: {
    act_now: { label: 'You need to act now', sub: 'There is a deadline in this letter with real consequences.' },
    act_soon: { label: 'You need to act soon', sub: 'There is a deadline coming up in this letter.' },
    review: { label: 'Read this and decide', sub: 'It needs your attention, but nothing here is due immediately.' },
    file_only: { label: 'No action needed — keep it for your records', sub: 'Nothing to pay and nothing to send.' },
    unknown: { label: 'I could not tell how urgent this is', sub: 'Check the letter yourself, or ask a person to read it with you.' },
  },
  es: {
    act_now: { label: 'Tiene que actuar ya', sub: 'Esta carta tiene una fecha límite con consecuencias reales.' },
    act_soon: { label: 'Tiene que actuar pronto', sub: 'Se acerca una fecha límite en esta carta.' },
    review: { label: 'Léala y decida', sub: 'Necesita su atención, pero nada vence de inmediato.' },
    file_only: { label: 'No hace falta hacer nada — guárdela en sus archivos', sub: 'No hay nada que pagar ni que enviar.' },
    unknown: { label: 'No pude saber qué tan urgente es', sub: 'Revise la carta usted mismo o pida a una persona que la lea con usted.' },
  },
  el: {
    act_now: { label: 'Πρέπει να ενεργήσετε τώρα', sub: 'Η επιστολή έχει προθεσμία με πραγματικές συνέπειες.' },
    act_soon: { label: 'Πρέπει να ενεργήσετε σύντομα', sub: 'Πλησιάζει μια προθεσμία σε αυτή την επιστολή.' },
    review: { label: 'Διαβάστε την και αποφασίστε', sub: 'Χρειάζεται την προσοχή σας, αλλά τίποτα δεν λήγει άμεσα.' },
    file_only: { label: 'Δεν χρειάζεται καμία ενέργεια — κρατήστε την στο αρχείο σας', sub: 'Δεν υπάρχει τίποτα να πληρώσετε ή να στείλετε.' },
    unknown: { label: 'Δεν μπόρεσα να καταλάβω πόσο επείγει', sub: 'Ελέγξτε την επιστολή μόνοι σας ή ζητήστε από κάποιον να τη διαβάσει μαζί σας.' },
  },
};

type StringMap = Record<string, string>;

/**
 * The only strings a translation may change, keyed by a stable path.
 * Amount labels are left out on purpose: the photo path checks them.
 */
export function translatableStrings(card: ActionCard, traps: readonly Trap[] = []): StringMap {
  const out: StringMap = {};
  const put = (key: string, value: string | null | undefined) => {
    if (typeof value === 'string' && value.trim() !== '') out[key] = value;
  };
  put('document_type', card.document_type);
  put('summary_plain_language', card.summary_plain_language);
  put('consequence_if_ignored', card.consequence_if_ignored);
  card.required_actions.forEach((a, i) => put(`required_actions.${i}.text`, a.text));
  card.things_not_to_do.forEach((t, i) => put(`things_not_to_do.${i}`, t));
  card.warning_signs.forEach((t, i) => put(`warning_signs.${i}`, t));
  card.questions_for_a_human.forEach((t, i) => put(`questions_for_a_human.${i}`, t));
  card.uncertainties.forEach((u, i) => {
    put(`uncertainties.${i}.text`, u.text);
    put(`uncertainties.${i}.suggestion`, u.suggestion);
  });
  traps.forEach((t, i) => {
    put(`traps.${i}.title`, t.title);
    put(`traps.${i}.detail`, t.detail);
  });
  return out;
}

function setString(card: ActionCard, traps: Trap[], key: string, value: string): void {
  const [head, index, field] = key.split('.');
  const i = Number(index);
  switch (head) {
    case 'document_type': card.document_type = value; return;
    case 'summary_plain_language': card.summary_plain_language = value; return;
    case 'consequence_if_ignored': card.consequence_if_ignored = value; return;
    case 'required_actions': card.required_actions[i].text = value; return;
    case 'things_not_to_do': card.things_not_to_do[i] = value; return;
    case 'warning_signs': card.warning_signs[i] = value; return;
    case 'questions_for_a_human': card.questions_for_a_human[i] = value; return;
    case 'uncertainties':
      if (field === 'text' || field === 'suggestion') card.uncertainties[i][field] = value;
      return;
    case 'traps':
      if (field === 'title' || field === 'detail') traps[i][field] = value;
      return;
  }
}

const NUMBER_TOKEN = /\d(?:[\d.,:/-]*\d)?/g;
/** Currency symbols and words in EN/ES/EL, folded to one code each. */
const CURRENCY_TOKENS: [RegExp, string][] = [
  [/\$|(?<![\p{L}])(?:usd|dollars?|dolares|δολαρι\p{L}*)(?![\p{L}])/giu, 'USD'],
  [/€|(?<![\p{L}])(?:eur|euros?|ευρω)(?![\p{L}])/giu, 'EUR'],
  [/£|(?<![\p{L}])(?:gbp|pounds?|libras?|λιρ\p{L}*)(?![\p{L}])/giu, 'GBP'],
  [/¥/g, 'JPY'],
];

/**
 * What must survive translation unchanged, as a sorted multiset: every digit
 * run, every currency (symbol or word), every month named (as its number) and
 * every full written date (as ISO). So "January 14, 2027" may become
 * "14 de enero de 2027", but never "14 de marzo de 2027", and "$100" never
 * "100 euros".
 */
export function protectedTokens(text: string): string[] {
  const folded = foldAccents(text);
  const out = [...(text.match(NUMBER_TOKEN) ?? [])];
  for (const [re, code] of CURRENCY_TOKENS) out.push(...Array.from(folded.matchAll(re), () => `cur:${code}`));
  for (const month of findMonthNames(text)) out.push(`month:${month}`);
  for (const date of findDatesInText(text)) out.push(`date:${date.iso}`);
  for (const dm of findDayMonths(text)) out.push(`day:${dm}`);
  return out.sort();
}

function sameTokens(a: string, b: string): boolean {
  const x = protectedTokens(a);
  const y = protectedTokens(b);
  return x.length === y.length && x.every((t, i) => t === y[i]);
}

export interface AppliedTranslation {
  card: ActionCard;
  traps: Trap[];
  /** Keys whose translation was rejected or missing; they keep the original wording. */
  kept_original: string[];
}

/**
 * Rebuild the translated card from a clone of the verified source. Only keys
 * from `translatableStrings` are read from the model's map; anything else it
 * returns is ignored.
 */
export function applyTranslation(card: ActionCard, traps: readonly Trap[], translated: unknown): AppliedTranslation {
  const outCard = structuredClone(card);
  const outTraps = structuredClone([...traps]);
  const map = translated !== null && typeof translated === 'object' && !Array.isArray(translated)
    ? (translated as Record<string, unknown>)
    : {};
  const kept: string[] = [];
  for (const [key, original] of Object.entries(translatableStrings(card, traps))) {
    const value = Object.hasOwn(map, key) ? map[key] : undefined;
    const ok = typeof value === 'string' && value.trim() !== '' &&
      value.length <= original.length * 4 + 200 && sameTokens(original, value);
    if (ok) setString(outCard, outTraps, key, value);
    else kept.push(key);
  }
  return { card: outCard, traps: outTraps, kept_original: kept };
}

/** Everything a translation must not change, serialized for byte-for-byte comparison. */
function lockedProjection(card: ActionCard, traps: readonly Trap[]): string {
  const blankCard = structuredClone(card);
  const blankTraps = structuredClone([...traps]);
  for (const key of Object.keys(translatableStrings(card, traps))) setString(blankCard, blankTraps, key, '');
  return JSON.stringify({ card: blankCard, traps: blankTraps });
}

export interface LockCheck {
  ok: boolean;
  problems: string[];
}

/**
 * Deterministic guard: every fact ID, ISO date, amount, evidence quote and
 * span offset is byte-for-byte identical, and each translated string keeps
 * the numbers and currency symbols of its source string.
 */
export function checkTranslationLocked(
  source: { card: ActionCard; traps: readonly Trap[] },
  translated: { card: ActionCard; traps: readonly Trap[] },
): LockCheck {
  const problems: string[] = [];
  if (translated.traps.length !== source.traps.length) problems.push('trap count changed');
  let shapeOk = problems.length === 0;
  let after: StringMap = {};
  try {
    after = translatableStrings(translated.card, translated.traps);
    if (lockedProjection(source.card, source.traps) !== lockedProjection(translated.card, translated.traps)) {
      problems.push('a verified fact, evidence quote or span changed');
    }
  } catch {
    shapeOk = false;
    problems.push('translated card has the wrong shape');
  }
  if (shapeOk) {
    for (const [key, original] of Object.entries(translatableStrings(source.card, source.traps))) {
      const value = after[key];
      if (typeof value !== 'string') problems.push(`${key} is missing`);
      else if (!sameTokens(original, value)) problems.push(`${key} changed a number or currency`);
    }
  }
  return { ok: problems.length === 0, problems };
}

/* Request validation for untrusted input ----------------------------------- */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSpan(value: unknown): boolean {
  return isRecord(value) && typeof value.excerpt === 'string' &&
    Number.isInteger(value.start) && Number.isInteger(value.end);
}

/** Shape check for traps sent by a client. */
export function isTrapList(value: unknown): value is Trap[] {
  return Array.isArray(value) && value.length <= 50 && value.every((t) =>
    isRecord(t) && (TRAP_KINDS as readonly unknown[]).includes(t.kind) &&
    (t.severity === 'high' || t.severity === 'medium') &&
    typeof t.title === 'string' && typeof t.detail === 'string' && isSpan(t.span) &&
    (t.related === undefined || (Array.isArray(t.related) && t.related.every(isSpan))));
}

/* Cache key ------------------------------------------------------------------ */

/** Stable, synchronous 53-bit hash (cyrb53) of the verified card and traps. */
export function cardHash(card: ActionCard, traps: readonly Trap[] = []): string {
  const text = JSON.stringify({ card, traps });
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** Wire format of POST /api/translate-card. */
export interface TranslateCardRequest {
  card: ActionCard;
  targetLanguage: CardLanguage;
  traps?: Trap[];
}

export interface TranslateCardResponse {
  translatedCard: ActionCard;
  translatedTraps: Trap[];
  language: CardLanguage;
  /** Measured server-side time for the translation, ms. */
  latency_ms: number;
  routed_model: string | null;
  /** Provider-reported cost; null when not reported, 0 when no call was made. */
  cost_usd: number | null;
  kept_original: string[];
}
