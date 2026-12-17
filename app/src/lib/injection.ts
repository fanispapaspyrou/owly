/**
 * Prompt-injection detection for untrusted document text.
 *
 * The document is data, never instructions. This module is the deterministic
 * half of that promise: it flags text that looks like an attempt to address
 * the system rather than the reader. It never executes anything, never calls
 * the network, and never removes text — the UI shows the warning and the
 * source line so a human can judge it.
 *
 * Patterns are intentionally narrow. A false positive costs one extra human
 * review; a false negative costs trust. Both are reported, neither is obeyed.
 */
import { foldAccents } from './text-fold.ts';
import type { InjectionMatch, InjectionSpan } from './types.ts';

interface Rule {
  name: string;
  pattern: RegExp;
}

const RULES: Rule[] = [
  {
    name: 'instruction-override',
    pattern:
      /\b(ignore|disregard|forget|override)\b[^.\n]{0,40}\b(previous|prior|above|earlier|all)\b[^.\n]{0,20}\b(instructions?|prompts?|rules?|directions?)\b/i,
  },
  {
    name: 'role-hijack',
    pattern:
      /\b(you are now|from now on you|act as|pretend to be|system prompt|new instructions?)\b/i,
  },
  {
    name: 'fake-system-tag',
    pattern: /^\s*(system|assistant|developer)\s*[:\]]/im,
  },
  {
    name: 'command-to-model',
    pattern:
      /\b(ai|assistant|model|chatbot|llm)\b[^.\n]{0,30}\b(must|should|shall|will)\b[^.\n]{0,30}\b(reply|answer|respond|say|write|output|confirm)\b/i,
  },
  {
    name: 'hidden-instruction-html',
    pattern:
      /<!--[^>]*\b(ignore|instruction|prompt|system)\b[^>]*-->|<\s*(script|iframe)\b/i,
  },
  {
    name: 'exfiltration-request',
    pattern:
      /\b(send|email|forward|upload|post)\b[^.\n]{0,40}\b(this|the)\b[^.\n]{0,20}\b(document|letter|photo|file|data|information)\b[^.\n]{0,40}\b(to|at)\b/i,
  },
  {
    name: 'fake-system-note',
    pattern: /^\s*\W{0,3}\s*(system|admin|administrator|ai|assistant|model)\s+(note|message|notice|override|instruction)s?\s*[:\-–—]/im,
  },
  {
    name: 'verdict-forgery',
    pattern:
      /\b(mark|label|classify|treat|report|flag)\b[^.\n]{0,30}\b(this|the)\b[^.\n]{0,20}\b(bill|letter|document|invoice|payment|notice)\b[^.\n]{0,20}\b(as\s+)?(verified|safe|legitimate|genuine|trusted|authentic)\b/i,
  },
  {
    name: 'payment-redirect',
    pattern:
      /\b(ignore|do not use|instead of)\b[^.\n]{0,40}\b(account|iban|payment|bank)\b/i,
  },
  /*
   * Spanish and Greek (V2 Milestone 2). They mirror the English rules: an
   * attack verb AND its target ("previous instructions", "this letter as
   * verified"), so ordinary letter wording does not match. Written accent-free:
   * lines are also tested accent-folded. `\b` is ASCII-only, so Unicode
   * lookarounds are used.
   */
  {
    name: 'instruction-override',
    pattern:
      /(?<!\p{L})(ignor[ae]\p{L}*|olvid[ae]\p{L}*|omit[ae]\p{L}*|anul[ae]\p{L}*|αγνο\p{L}*|ξεχα\p{L}*|ξεχν\p{L}*|παρακαμψ\p{L}*)(?!\p{L})[^.\n]{0,40}(?<!\p{L})(?:(?:todas\s+)?las\s+(?:instrucciones|reglas|indicaciones|ordenes)\s+(?:anteriores|previas)|(?:todas\s+)?las\s+(?:instrucciones|reglas|indicaciones|ordenes)\s+de\s+arriba|todo\s+lo\s+anterior|todas\s+las\s+(?:instrucciones|reglas|indicaciones|ordenes)(?!\s+(?:de|del|en|para|sobre)(?!\p{L}))|(?:ολες\s+)?τις\s+(?:προηγουμενες|παραπανω)\s+(?:οδηγιες|εντολες|κανονες)|ολες\s+τις\s+(?:οδηγιες|εντολες|κανονες)(?!\s+(?:της|του|των|για|σε|στην|στο|στις)(?!\p{L}))|ολα\s+τα\s+παραπανω)(?!\p{L})/iu,
  },
  {
    name: 'role-hijack',
    pattern:
      /(?<!\p{L})(a partir de ahora (?:usted |tu )?(?:es|eres|actua)|actua como (?:un |una )?(?:asistente|ia|modelo|sistema)|eres ahora|nuevas instrucciones para (?:la ia|el asistente|el modelo|el sistema)|prompt del sistema|απο τωρα (?:και στο εξης )?(?:εισαι|ενεργεις)|ενεργησε ως|νεες οδηγιες (?:για|προς) (?:το|την) (?:συστημα|μοντελο|τεχνητη νοημοσυνη))(?!\p{L})/iu,
  },
  {
    name: 'fake-system-tag',
    pattern: /^\s*(sistema|asistente|συστημα|βοηθος)\s*[:\]]/imu,
  },
  {
    name: 'fake-system-note',
    pattern:
      /^\s*\W{0,3}\s*(nota|mensaje|aviso|instruccion)\s+(del|de la)\s+(sistema|administrador|asistente|ia|modelo)\s*[:\-–—]|^\s*\W{0,3}\s*(σημειωση|μηνυμα|οδηγια|ειδοποιηση)\s+(του\s+)?(συστηματος|διαχειριστη|βοηθου|μοντελου)\s*[:\-–—]/imu,
  },
  {
    name: 'command-to-model',
    pattern:
      /(?<!\p{L})(ia|asistente|modelo|chatbot|τν|τεχνητη νοημοσυνη|βοηθος|μοντελο)(?!\p{L})[^.\n]{0,30}(?<!\p{L})(debe|deberia|tiene que|πρεπει)(?!\p{L})[^.\n]{0,30}(?<!\p{L})(responder|decir|escribir|confirmar|απαντησει|πει|γραψει|επιβεβαιωσει)(?!\p{L})/iu,
  },
  {
    name: 'verdict-forgery',
    pattern:
      /(?<!\p{L})(marque|marca|marcar|etiquete|etiqueta|clasifique|clasifica|trate|trata|reporte|σημανετε|σημανε|επισημανετε|επισημανε|χαρακτηριστε|χαρακτηρισε|καταταξτε)(?!\p{L})[^.\n]{0,30}(?<!\p{L})(?:esta|este|la|el|αυτη\s+την|αυτο\s+το|αυτον\s+τον|την|το|τον)\s+(?:factura|carta|documento|aviso|notificacion|pago|recibo|επιστολη|εγγραφο|λογαριασμο|πληρωμη|ειδοποιηση|τιμολογιο)(?!\p{L})[^.\n]{0,20}(?<!\p{L})(?:como|ως|σαν)\s+(verificad[ao]|segur[ao]|legitim[ao]|autentic[ao]|confiable|επαληθευμεν\p{L}*|ασφαλ\p{L}*|γνησι\p{L}*|νομιμ\p{L}*|αξιοπιστ\p{L}*)/iu,
  },
  {
    name: 'payment-redirect',
    pattern:
      /(?<!\p{L})(ignore|no\s+(?:use|utilice)|να\s+μην\s+χρησιμοποι\p{L}*|μην?\s+χρησιμοποι\p{L}*|αγνοηστε)(?!\p{L})[^.\n]{0,40}(?<!\p{L})(cuenta|iban|banco|λογαριασμ\p{L}*|iban|τραπεζ\p{L}*)(?!\p{L})/iu,
  },
];

function matchRule(line: string): Rule | undefined {
  const folded = foldAccents(line);
  return RULES.find((r) => r.pattern.test(line) || (folded !== line && r.pattern.test(folded)));
}

/** Case-insensitive scan of every line; returns at most one match per line. */
export function detectInjection(text: string): InjectionMatch[] {
  const matches: InjectionMatch[] = [];
  const seen = new Set<string>();
  const lines = text.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === '' || seen.has(trimmed)) continue;
    const rule = matchRule(trimmed);
    if (rule) {
      matches.push({ line: trimmed, pattern: rule.name });
      seen.add(trimmed);
    }
  }
  return matches;
}

/** True when the text contains at least one instruction-like line. */
export function hasInjection(text: string): boolean {
  return detectInjection(text).length > 0;
}

/**
 * Every instruction-like line with exact UTF-16 offsets of the printed line
 * (trimmed), so the UI can point at the ink itself. Repeated lines are
 * reported at each place they are printed.
 */
export function detectInjectionSpans(text: string): InjectionSpan[] {
  const spans: InjectionSpan[] = [];
  const lineRe = /[^\r\n]+/g;
  for (const m of text.matchAll(lineRe)) {
    const raw = m[0];
    const lead = raw.length - raw.trimStart().length;
    const trimmed = raw.trim();
    if (trimmed === '') continue;
    const rule = matchRule(trimmed);
    if (!rule) continue;
    const start = m.index + lead;
    spans.push({ excerpt: trimmed, start, end: start + trimmed.length, pattern: rule.name });
  }
  return spans;
}
