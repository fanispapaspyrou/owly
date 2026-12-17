/**
 * Deterministic language detection for letter text (V2 Milestone 2).
 * Supported: English, Spanish, Greek. Anything else is 'other'.
 * No model is involved; this only picks the reading rules for the photo path.
 */
import type { SourceDocument } from './types.ts';

export type LetterLanguage = SourceDocument['language'];

/** Common Spanish function words that rarely appear in English letters. */
const SPANISH_WORDS = /(?<![\p{L}])(?:el|la|los|las|del|de|que|por|para|con|una|usted|su|sus|fecha|pago|plazo|debe|antes|recibido|solicitud|apelar|apelación|importe|cuenta)(?![\p{L}])/giu;
const ENGLISH_WORDS = /(?<![\p{L}])(?:the|and|of|to|you|your|for|with|by|this|is|are|must|date|payment|deadline|appeal|amount|account)(?![\p{L}])/giu;

export function detectLanguage(text: string): LetterLanguage {
  const greek = (text.match(/[Ͱ-Ͽἀ-῿]/g) ?? []).length;
  const latin = (text.match(/[A-Za-zÀ-ɏ]/g) ?? []).length;
  if (greek === 0 && latin === 0) return 'other';
  if (greek > latin) return 'el';
  const spanishMarks = (text.match(/[ñÑ¿¡áéíóúÁÉÍÓÚ]/g) ?? []).length;
  const es = (text.match(SPANISH_WORDS) ?? []).length + spanishMarks;
  const en = (text.match(ENGLISH_WORDS) ?? []).length;
  return es > en ? 'es' : 'en';
}
