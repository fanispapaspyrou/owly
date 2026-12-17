/**
 * Intake result contract shared by the local CLI and the web app.
 *
 * Intake either returns text with provenance or a typed failure. There is no
 * third state: garbled OCR never becomes a document, and an unreadable file
 * never becomes an empty string that the extractor might hallucinate over.
 */

export type IntakeFailureCode =
  | 'empty_text'
  | 'ocr_empty'
  | 'garbled_text'
  | 'unreadable_file'
  | 'unsupported_type'
  | 'tool_unavailable';

export interface IntakeSuccess {
  ok: true;
  kind: 'text' | 'pdf' | 'image';
  text: string;
  /** Provenance and quality metadata. Never document content beyond `text`. */
  meta: {
    characters: number;
    pages?: number;
    lines?: number;
    average_confidence?: number;
    source: string;
  };
}

export interface IntakeError {
  ok: false;
  failure: IntakeFailureCode;
  message: string;
  recovery: string[];
}

export type IntakeResult = IntakeSuccess | IntakeError;

const GARBLED_RECOVERY = [
  'Take a new photo with the page flat, in good light, and the camera steady.',
  'If the scan is all you have, ask a person to read the important lines with you.',
];

/**
 * OCR that cannot read a script (Apple Vision has no Greek recognizer) turns
 * it into look-alike letters from other alphabets: "Продорі Évotaons". On the
 * real Greek demo letter about a third of the letters came back Cyrillic. An
 * EN/ES/EL reader never needs Cyrillic, so a large Cyrillic share means the
 * text is a misreading, not a letter. A name or a few symbols (μg, kΩ) are far
 * below the threshold.
 */
export function misreadAlphabet(text: string): boolean {
  const letters = (text.match(/\p{L}/gu) ?? []).length;
  const cyrillic = (text.match(/\p{Script=Cyrillic}/gu) ?? []).length;
  return cyrillic >= 10 && cyrillic / letters >= 0.15;
}

/** Heuristic quality gate for OCR text. Conservative on purpose. */
export function checkTextQuality(
  text: string,
  opts: { averageConfidence?: number; kind: 'text' | 'pdf' | 'image'; source: string },
): IntakeResult {
  const trimmed = text.trim();
  if (trimmed === '') {
    return {
      ok: false,
      failure: opts.kind === 'image' ? 'ocr_empty' : 'empty_text',
      message:
        opts.kind === 'image'
          ? 'No text was detected in this photo. It may be blank, too dark, or out of focus.'
          : 'This document contained no readable text.',
      recovery:
        opts.kind === 'image'
          ? ['Take a new photo that fills the frame with the page.', ...GARBLED_RECOVERY]
          : ['Paste the text of the document instead.', 'Or upload a PDF that contains selectable text.'],
    };
  }

  const replacementCount = (trimmed.match(/�/g) ?? []).length;
  const visible = trimmed.replace(/\s/g, '');
  const meaningful = (trimmed.match(/[\p{L}\p{N}]/gu) ?? []).length;
  const density = visible.length === 0 ? 0 : meaningful / visible.length;

  if (replacementCount / trimmed.length > 0.02 || density < 0.5) {
    return {
      ok: false,
      failure: 'garbled_text',
      message:
        'The text from this document is too distorted to read reliably. I will not guess the deadline or the amount from it.',
      recovery: GARBLED_RECOVERY,
    };
  }

  if (opts.kind === 'image' && misreadAlphabet(trimmed)) {
    return {
      ok: false,
      failure: 'garbled_text',
      message:
        'The letters in this photo could not be read reliably. Photo reading here supports English and Spanish; it can’t read Greek or other alphabets yet. I will not guess the deadline or the amount.',
      recovery: [
        'Paste or type the letter’s text instead. Pasted Greek text can be read.',
        'Or ask a person to read the important lines with you.',
      ],
    };
  }

  if (opts.kind === 'image' && opts.averageConfidence !== undefined && opts.averageConfidence < 0.5) {
    return {
      ok: false,
      failure: 'garbled_text',
      message:
        'The photo is too blurry to read with confidence. The deadline and amounts in it cannot be trusted.',
      recovery: GARBLED_RECOVERY,
    };
  }

  return {
    ok: true,
    kind: opts.kind,
    text,
    meta: {
      characters: text.length,
      average_confidence: opts.averageConfidence,
      source: opts.source,
    },
  };
}

/** Pasted text: no file, no OCR, no network. */
export function intakePastedText(text: string): IntakeResult {
  return checkTextQuality(text, { kind: 'text', source: 'pasted text' });
}
