/** Accent folding shared by the multilingual checks. */

/**
 * Strip accents one UTF-16 unit at a time, keeping the length, so offsets in
 * the folded text are offsets in the original. "Ιανουαρίου" → "Ιανουαριου".
 */
export function foldAccents(text: string): string {
  let out = '';
  for (const ch of text) {
    const base = ch.normalize('NFD').replace(/\p{M}/gu, '');
    out += base.length === ch.length ? base : ch;
  }
  return out;
}
