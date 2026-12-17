/**
 * IBAN checks (ISO 13616): country code, registry length and the mod-97
 * check digits. Plain code, no network, no model. Works on any letter.
 *
 * Detection is deliberately narrow: a candidate must start with a registry
 * country code and have the registry length, or sit on a line that says
 * "IBAN". Every result carries exact UTF-16 offsets into the source text.
 */
import type { VerifiedSpan } from './types.ts';

/** ISO 13616 registry lengths (SWIFT IBAN registry). */
export const IBAN_LENGTHS: Record<string, number> = {
  AD: 24, AE: 23, AL: 28, AT: 20, AZ: 28, BA: 20, BE: 16, BG: 22, BH: 22, BR: 29,
  BY: 28, CH: 21, CR: 22, CY: 28, CZ: 24, DE: 22, DK: 18, DO: 28, EE: 20, EG: 29,
  ES: 24, FI: 18, FO: 18, FR: 27, GB: 22, GE: 22, GI: 23, GL: 18, GR: 27, GT: 28,
  HR: 21, HU: 28, IE: 22, IL: 23, IQ: 23, IS: 26, IT: 27, JO: 30, KW: 30, KZ: 20,
  LB: 28, LC: 32, LI: 21, LT: 20, LU: 20, LV: 21, MC: 27, MD: 24, ME: 22, MK: 19,
  MR: 27, MT: 31, MU: 30, NL: 18, NO: 15, PK: 24, PL: 28, PS: 29, PT: 25, QA: 29,
  RO: 24, RS: 22, SA: 24, SC: 31, SE: 24, SI: 19, SK: 24, SM: 27, ST: 25, SV: 28,
  TL: 23, TN: 24, TR: 26, UA: 29, VA: 22, VG: 24, XK: 20,
};

export type IbanProblem = 'unknown_country' | 'wrong_length' | 'bad_characters' | 'checksum';

export interface IbanCheck {
  ok: boolean;
  country: string;
  compact: string;
  problem: IbanProblem | null;
}

/** ISO 7064 mod 97-10 over the rearranged IBAN. */
export function ibanMod97(compact: string): number {
  const rearranged = compact.slice(4) + compact.slice(0, 4);
  let remainder = 0;
  for (const ch of rearranged) {
    const code = ch.charCodeAt(0);
    const value = code >= 65 && code <= 90 ? String(code - 55) : ch;
    for (const digit of value) remainder = (remainder * 10 + Number(digit)) % 97;
  }
  return remainder;
}

export function validateIban(input: string): IbanCheck {
  const compact = input.replace(/[\s -]/g, '').toUpperCase();
  const country = compact.slice(0, 2);
  const fail = (problem: IbanProblem): IbanCheck => ({ ok: false, country, compact, problem });
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(compact)) return fail('bad_characters');
  const length = IBAN_LENGTHS[country];
  if (length === undefined) return fail('unknown_country');
  if (compact.length !== length) return fail('wrong_length');
  if (ibanMod97(compact) !== 1) return fail('checksum');
  return { ok: true, country, compact, problem: null };
}

export interface FoundIban {
  span: VerifiedSpan;
  check: IbanCheck;
}

const CANDIDATE = /\b[A-Z]{2}\d{2}(?:[ \t ]?[A-Z0-9]{1,4})+/g;

/** Find IBAN-like printed sequences and check each one. */
export function findIbans(text: string): FoundIban[] {
  const out: FoundIban[] = [];
  for (const m of text.matchAll(CANDIDATE)) {
    const start = m.index;
    const raw = m[0];
    const country = raw.slice(0, 2);
    const lineStart = text.lastIndexOf('\n', start) + 1;
    const lineEndAt = text.indexOf('\n', start);
    const line = text.slice(lineStart, lineEndAt === -1 ? text.length : lineEndAt);
    const labelled = /\bIBAN\b/i.test(line);
    const expected = IBAN_LENGTHS[country];

    // Trim greedy matches (e.g. "... 695 BIC") back to the registry length,
    // ending only on a printed group boundary.
    let end = start + raw.length;
    if (expected !== undefined) {
      let count = 0;
      let cut = -1;
      for (let i = 0; i < raw.length; i++) {
        if (/[A-Z0-9]/.test(raw[i])) count++;
        if (count === expected) {
          cut = i + 1;
          break;
        }
      }
      if (cut !== -1 && (cut === raw.length || /[ \t ]/.test(raw[cut]))) end = start + cut;
    }
    const excerpt = text.slice(start, end);
    const compactLength = excerpt.replace(/[\s ]/g, '').length;
    if (compactLength < 15) continue;
    if (!labelled && (expected === undefined || compactLength !== expected)) continue;
    out.push({ span: { excerpt, start, end }, check: validateIban(excerpt) });
  }
  return out;
}

export const IBAN_PROBLEM_TEXT: Record<IbanProblem, string> = {
  unknown_country: 'starts with a country code that does not issue IBANs',
  wrong_length: 'has the wrong number of characters for its country',
  bad_characters: 'contains characters an IBAN cannot have',
  checksum: 'fails the ISO 13616 mod-97 check digits, so at least one character is wrong',
};
