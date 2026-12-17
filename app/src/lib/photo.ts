/**
 * Browser photo intake contract.
 *
 * `readPhoto(file)` sends one JPEG/PNG to the loopback demo proxy. The proxy
 * runs local OCR and live extraction, then returns the existing
 * ExtractionResult plus an optional orientation-corrected still and line
 * geometry. The still is turned into a Blob URL; the caller owns that URL and
 * must pass it to `releasePhoto` when replacing or clearing the result.
 */
import type { ExtractStep } from './extract.ts';
import { FAILURE_VALUES, type ExtractionResult } from './types.ts';
import { validateSchema } from './verify.ts';
import { sanitizePhotoLines, validPhotoDimensions } from './photo-geometry.ts';
import { withSanitizedTrust } from './trust.ts';
import type { PhotoLine } from './photo-geometry.ts';

export type { PhotoLine, PhotoRect } from './photo-geometry.ts';

export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
export const PHOTO_ACCEPT = 'image/jpeg,image/png';

export type PhotoMime = 'image/jpeg' | 'image/png';

export interface PhotoEvidence {
  /** Blob URL for the orientation-corrected PNG still. Revoke on cleanup. */
  imageUrl: string;
  width: number;
  height: number;
  alt?: string;
  lines: PhotoLine[];
}

export interface PhotoReadResult {
  result: ExtractionResult;
  photo?: PhotoEvidence;
}

export interface PhotoFileProblem {
  code: 'unsupported_type' | 'too_large' | 'empty_file';
  message: string;
  recovery: string[];
}

export interface PhotoReadOptions {
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  createObjectURL?: (blob: Blob) => string;
  /** Processing-step seam used by App.tsx (same ids as text extraction). */
  onStep?: (step: ExtractStep['id']) => void;
}

function failureResult(
  failure: 'needs_better_scan' | 'needs_human_review',
  message: string,
  recovery: string[],
): ExtractionResult {
  return {
    kind: 'failure',
    failure,
    source: null,
    message,
    recovery,
    origin: { mode: 'none' },
  };
}

export function normalizePhotoMime(value: string | undefined | null): PhotoMime | null {
  if (!value) return null;
  const type = value.split(';')[0].trim().toLowerCase();
  if (type === 'image/jpeg' || type === 'image/jpg') return 'image/jpeg';
  if (type === 'image/png') return 'image/png';
  return null;
}

export function photoMimeOf(file: { type?: string; name?: string }): PhotoMime | null {
  const rawType = (file.type ?? '').trim().toLowerCase();
  if (rawType && rawType !== 'application/octet-stream') return normalizePhotoMime(rawType);
  if (file.name && /\.png$/i.test(file.name)) return 'image/png';
  if (file.name && /\.jpe?g$/i.test(file.name)) return 'image/jpeg';
  return null;
}

export function validatePhotoFile(file: { name?: string; type?: string; size: number }): PhotoFileProblem | null {
  if (!photoMimeOf(file)) {
    return {
      code: 'unsupported_type',
      message: `“${file.name ?? 'This file'}” isn’t a JPEG or PNG photo. Owly reads one page from a JPEG or PNG image.`,
      recovery: ['Take a new photo or export the page as JPEG or PNG.', 'Or paste the text or upload a .txt file.'],
    };
  }
  if (file.size === 0) {
    return {
      code: 'empty_file',
      message: 'This photo file is empty. Nothing was read.',
      recovery: ['Choose another JPEG or PNG photo.', 'Take a new photo of the full page.'],
    };
  }
  if (file.size > MAX_PHOTO_BYTES) {
    return {
      code: 'too_large',
      message: 'This photo is larger than 10 MB. Owly only accepts photos up to 10 MB.',
      recovery: ['Take a new photo at a lower resolution or compress it.', 'Or paste the text or upload a .txt file.'],
    };
  }
  return null;
}

function problemResult(problem: PhotoFileProblem): ExtractionResult {
  return failureResult('needs_better_scan', problem.message, problem.recovery);
}

function liveDisabledResult(): ExtractionResult {
  return failureResult(
    'needs_human_review',
    'Live reading is not switched on in this copy of Owly, so I cannot read a photo. Nothing was guessed.',
    [
      'Start the local live server (see README: "Live reading") and try again.',
      'Or use one of the sample letters.',
    ],
  );
}

function networkFailureResult(): ExtractionResult {
  return failureResult(
    'needs_human_review',
    'The photo could not be sent to the demo host. Nothing was guessed.',
    ['Check that the local demo host is running.', 'Try again, or paste the text instead.'],
  );
}

function cancelledResult(): ExtractionResult {
  return failureResult('needs_human_review', 'Reading the photo was cancelled. Nothing was guessed.', [
    'Choose the photo again when you are ready.',
  ]);
}

function malformedResult(): ExtractionResult {
  return failureResult(
    'needs_human_review',
    'The reading service sent back something Owly could not check, so nothing is shown. Nothing was guessed.',
    ['Try again in a moment.', 'Or use one of the sample letters.'],
  );
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

function decodeBase64(value: string): Uint8Array | null {
  try {
    const binary = globalThis.atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

function isPngBytes(bytes: Uint8Array): boolean {
  return bytes.length >= PNG_SIGNATURE.length && PNG_SIGNATURE.every((byte, i) => bytes[i] === byte);
}

function defaultRevoke(url: string): void {
  if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(url);
}

export function releasePhoto(photo: PhotoEvidence | null | undefined, revokeObjectURL = defaultRevoke): void {
  if (photo?.imageUrl) revokeObjectURL(photo.imageUrl);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object';
}

function isExtractionResult(value: unknown): value is ExtractionResult {
  if (!isRecord(value)) return false;
  const validFailure = (state: unknown) => FAILURE_VALUES.some((item) => item === state);
  const validSource = (source: unknown) => isRecord(source) && typeof source.text === 'string' &&
    typeof source.label === 'string' && ['en', 'es', 'el', 'other'].some((language) => language === source.language);
  if (value.kind === 'card') {
    const contact = value.checkedContact;
    const validContact = contact === undefined || (isRecord(contact) &&
      typeof contact.display === 'string' && typeof contact.normalized === 'string' &&
      isRecord(contact.span) && typeof contact.span.excerpt === 'string' &&
      Number.isInteger(contact.span.start) && Number.isInteger(contact.span.end));
    const report = value.report;
    const validReport = report === undefined || (isRecord(report) && validFailure(report.failure_state) &&
      isRecord(report.injection) && typeof report.injection.detected === 'boolean');
    return validContact && validReport && validateSchema(value.card).ok && validSource(value.source);
  }
  if (value.kind === 'failure') {
    return validFailure(value.failure) && value.failure !== 'none' && (value.source === null || validSource(value.source)) &&
      typeof value.message === 'string' &&
      Array.isArray(value.recovery) && value.recovery.every((step) => typeof step === 'string');
  }
  return false;
}

function parseWireBody(body: unknown): { result: ExtractionResult; photo?: unknown } | null {
  if (!isRecord(body)) return null;
  if ('result' in body) {
    if (!isExtractionResult(body.result)) return null;
    return { result: withSanitizedTrust(body.result), photo: body.photo };
  }
  if (isExtractionResult(body)) return { result: withSanitizedTrust(body) };
  return null;
}

function photoEvidenceFrom(
  result: ExtractionResult,
  wirePhoto: unknown,
  opts: PhotoReadOptions,
): PhotoEvidence | undefined {
  if (result.kind !== 'card' || !isRecord(wirePhoto)) return undefined;
  if (!result.source || typeof result.source.text !== 'string') return undefined;
  const dims = validPhotoDimensions(wirePhoto.width, wirePhoto.height);
  if (!dims) return undefined;
  if (wirePhoto.mime_type !== 'image/png' || typeof wirePhoto.image_base64 !== 'string') return undefined;

  const bytes = decodeBase64(wirePhoto.image_base64);
  if (!bytes || !isPngBytes(bytes)) return undefined;

  // Compute geometry before creating a Blob URL so a malformed wire payload
  // cannot leak a URL.
  const lines = sanitizePhotoLines(result.source.text, wirePhoto.lines);
  try {
    const buffer = new ArrayBuffer(bytes.length);
    new Uint8Array(buffer).set(bytes);
    const blob = new Blob([buffer], { type: 'image/png' });
    const create = opts.createObjectURL ?? ((b: Blob) => URL.createObjectURL(b));
    const imageUrl = create(blob);
    return {
      imageUrl,
      width: dims.width,
      height: dims.height,
      alt: 'Orientation-corrected photo of the letter',
      lines,
    };
  } catch {
    return undefined;
  }
}

export async function readPhoto(file: File, opts: PhotoReadOptions = {}): Promise<PhotoReadResult> {
  opts.onStep?.('reading');
  const finish = (value: PhotoReadResult): PhotoReadResult => {
    opts.onStep?.('done');
    return value;
  };

  const problem = validatePhotoFile(file);
  if (problem) return finish({ result: problemResult(problem) });
  const mime = photoMimeOf(file);
  if (!mime) return finish({ result: problemResult(validatePhotoFile(file)!) });

  const fetchImpl = opts.fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await fetchImpl('/api/photo', {
      method: 'POST',
      headers: { 'content-type': mime, accept: 'application/json' },
      body: file,
      signal: opts.signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return finish({ result: cancelledResult() });
    if ((error as { name?: string }).name === 'AbortError') return finish({ result: cancelledResult() });
    return finish({ result: networkFailureResult() });
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    if (response.status === 503) return finish({ result: liveDisabledResult() });
    if (!response.ok) return finish({ result: networkFailureResult() });
    return finish({ result: malformedResult() });
  }

  if (response.status === 503 || (isRecord(body) && body.error === 'live_disabled')) {
    return finish({ result: liveDisabledResult() });
  }

  opts.onStep?.('extracting');
  const parsed = parseWireBody(body);
  if (!parsed) {
    if (!response.ok) return finish({ result: networkFailureResult() });
    return finish({ result: malformedResult() });
  }

  opts.onStep?.('verifying');
  const photo = photoEvidenceFrom(parsed.result, parsed.photo, opts);
  return finish(photo ? { result: parsed.result, photo } : { result: parsed.result });
}
