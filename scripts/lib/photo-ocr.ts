/**
 * Server-side photo intake: byte/header limits, bounded macOS Vision OCR,
 * temporary-file cleanup, and exact text + UTF-16 line geometry.
 *
 * Rejections never call the upstream extraction service. No raw image bytes,
 * OCR text, filenames, or identifiers are logged here.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { checkTextQuality } from '../../app/src/lib/intake.ts';
import { sanitizePhotoLines } from '../../app/src/lib/photo-geometry.ts';
import type { PhotoLine } from '../../app/src/lib/photo-geometry.ts';
import { HelperTimeoutError, HelperUnavailableError, ensureIntakeBinaryAsync, runHelperAsync } from './intake-helper.ts';
import type { HelperBuildOptions, HelperReply } from './intake-helper.ts';

export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
export const MAX_PHOTO_PIXELS = 24_000_000;
export const MAX_PHOTO_DIMENSION = 8192;
export const DEFAULT_OCR_TIMEOUT_MS = 15_000;

export type PhotoMime = 'image/jpeg' | 'image/png';

export type PhotoFailureCode =
  | 'unsupported_type'
  | 'too_large'
  | 'image_too_large'
  | 'empty_file'
  | 'image_unreadable'
  | 'ocr_empty'
  | 'garbled_text'
  | 'ocr_timeout'
  | 'ocr_failed'
  | 'text_too_long'
  | 'tool_unavailable';

export interface PhotoOcrSuccess {
  ok: true;
  text: string;
  width: number;
  height: number;
  lines: PhotoLine[];
  imageBase64: string;
  mimeType: 'image/png';
  averageConfidence?: number;
}

export interface PhotoOcrFailure {
  ok: false;
  code: PhotoFailureCode;
  message: string;
  recovery: string[];
  httpStatus: number;
}

export type PhotoOcrResult = PhotoOcrSuccess | PhotoOcrFailure;

export type PhotoOcrFn = (input: {
  buffer: Buffer;
  mime: PhotoMime;
  timeoutMs: number;
}) => Promise<PhotoOcrResult>;

export interface OcrPhotoOptions {
  timeoutMs?: number;
  tmpDir?: string;
  ocr?: PhotoOcrFn;
  helper?: (args: string[]) => Promise<HelperReply>;
  /** Optional internal seam for cold-start tests and alternate helper paths. */
  helperBuild?: HelperBuildOptions;
}

const BETTER_PHOTO = [
  'Take a new photo with the page flat, in good light, and the camera steady.',
  'Make sure the whole page is inside the frame.',
];

const TEXT_FALLBACK = 'Or paste the text or upload a .txt file.';

function failure(
  code: PhotoFailureCode,
  message: string,
  recovery: string[],
  httpStatus = 200,
): PhotoOcrFailure {
  return { ok: false, code, message, recovery, httpStatus };
}

export function unsupportedPhotoFailure(): PhotoOcrFailure {
  return failure(
    'unsupported_type',
    'This file isn’t a JPEG or PNG photo. Owly reads one page from a JPEG or PNG image.',
    ['Take a new photo or export the page as JPEG or PNG.', TEXT_FALLBACK],
    415,
  );
}

export function requestTooLargeFailure(): PhotoOcrFailure {
  return failure(
    'too_large',
    'This photo is larger than 10 MB. Owly only accepts photos up to 10 MB.',
    ['Take a new photo at a lower resolution or compress it.', TEXT_FALLBACK],
    413,
  );
}

export function imageTooLargeFailure(): PhotoOcrFailure {
  return failure(
    'image_too_large',
    'This image is too large to process safely (maximum 24 megapixels and 8,192 pixels per side).',
    ['Take a new photo at a lower resolution.', TEXT_FALLBACK],
    413,
  );
}

export function emptyFileFailure(): PhotoOcrFailure {
  return failure(
    'empty_file',
    'This photo file is empty. Nothing was read.',
    ['Choose another JPEG or PNG photo.', 'Take a new photo of the full page.'],
    400,
  );
}

function unreadableImageFailure(): PhotoOcrFailure {
  return failure(
    'image_unreadable',
    'This JPEG or PNG could not be opened. It may be damaged or incomplete.',
    ['Take a new photo or export the page again.', 'Try a different JPEG or PNG file.', TEXT_FALLBACK],
  );
}

function ocrEmptyFailure(): PhotoOcrFailure {
  return failure(
    'ocr_empty',
    'No text was detected in this photo. It may be blank, too dark, or out of focus.',
    ['Take a new photo that fills the frame with the page.', ...BETTER_PHOTO],
  );
}

function timeoutFailure(): PhotoOcrFailure {
  return failure(
    'ocr_timeout',
    'Reading this photo took too long. Nothing was sent for live extraction.',
    ['Try again with a smaller, well-lit photo.', 'If it still times out, use desktop upload or paste the text.'],
  );
}

function ocrFailedFailure(): PhotoOcrFailure {
  return failure(
    'ocr_failed',
    'The local OCR helper could not read this photo. Nothing was sent for live extraction.',
    ['Try a new photo or a different JPEG or PNG file.', 'On a non-macOS host, paste the text instead.'],
  );
}

function toolUnavailableFailure(reason?: HelperUnavailableError['reason']): PhotoOcrFailure {
  if (reason === 'build_timeout') {
    return failure(
      'tool_unavailable',
      'Local OCR could not start in time. Nothing was sent for live extraction.',
      ['Try again once the demo host finishes preparing OCR.', 'Or paste the text instead.'],
    );
  }
  return failure(
    'tool_unavailable',
    'Local OCR is not available on this host. Nothing was sent for live extraction.',
    ['Run the demo on the macOS host.', 'Or paste the text instead.'],
  );
}

export function normalizePhotoMime(value: string | undefined | null): PhotoMime | null {
  if (!value) return null;
  const type = value.split(';')[0].trim().toLowerCase();
  if (type === 'image/jpeg' || type === 'image/jpg') return 'image/jpeg';
  if (type === 'image/png') return 'image/png';
  return null;
}

export interface ImageHeader {
  mime: PhotoMime;
  width: number;
  height: number;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

function hasPngSignature(buffer: Buffer): boolean {
  return buffer.length >= PNG_SIGNATURE.length && PNG_SIGNATURE.every((byte, i) => buffer[i] === byte);
}

function hasJpegSignature(buffer: Buffer): boolean {
  return buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xd8;
}

/** Read only the image header; never decode pixel data here. */
export function inspectImageHeader(buffer: Buffer): ImageHeader | null {
  if (hasPngSignature(buffer)) {
    if (buffer.length < 24) return null;
    const width = buffer.readUInt32BE(16);
    const height = buffer.readUInt32BE(20);
    return { mime: 'image/png', width, height };
  }

  if (hasJpegSignature(buffer)) {
    let offset = 2;
    while (offset + 4 <= buffer.length) {
      if (buffer[offset] !== 0xff) {
        offset++;
        continue;
      }
      while (offset < buffer.length && buffer[offset] === 0xff) offset++;
      if (offset >= buffer.length) break;
      const marker = buffer[offset++];
      if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (offset + 2 > buffer.length) break;
      const length = buffer.readUInt16BE(offset);
      if (length < 2 || offset + length > buffer.length) break;
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isSof) {
        if (offset + 7 > buffer.length) break;
        const height = buffer.readUInt16BE(offset + 3);
        const width = buffer.readUInt16BE(offset + 5);
        return { mime: 'image/jpeg', width, height };
      }
      if (marker === 0xda) break;
      offset += length;
    }
    return null;
  }

  return null;
}

type InspectedPhoto =
  | { ok: true; mime: PhotoMime; width: number; height: number }
  | { ok: false; failure: PhotoOcrFailure };

export function inspectPhotoBuffer(buffer: Buffer, contentType: string | undefined | null): InspectedPhoto {
  const declared = normalizePhotoMime(contentType);
  if (!declared) return { ok: false, failure: unsupportedPhotoFailure() };
  if (buffer.length === 0) return { ok: false, failure: emptyFileFailure() };
  if (buffer.length > MAX_PHOTO_BYTES) return { ok: false, failure: requestTooLargeFailure() };

  const header = inspectImageHeader(buffer);
  if (!header) {
    if (hasPngSignature(buffer) || hasJpegSignature(buffer)) {
      return { ok: false, failure: unreadableImageFailure() };
    }
    return { ok: false, failure: unsupportedPhotoFailure() };
  }
  if (header.width <= 0 || header.height <= 0) {
    return { ok: false, failure: unreadableImageFailure() };
  }
  if (
    header.width > MAX_PHOTO_DIMENSION ||
    header.height > MAX_PHOTO_DIMENSION ||
    header.width * header.height > MAX_PHOTO_PIXELS
  ) {
    return { ok: false, failure: imageTooLargeFailure() };
  }
  return { ok: true, mime: header.mime, width: header.width, height: header.height };
}

class OcrTimeoutError extends Error {}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new OcrTimeoutError()), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function finalizePhotoOcr(result: PhotoOcrResult): PhotoOcrResult {
  if (!result.ok) return result;
  if (typeof result.text !== 'string') return ocrFailedFailure();

  const quality = checkTextQuality(result.text, {
    kind: 'image',
    source: 'photo',
    averageConfidence: result.averageConfidence,
  });
  if (!quality.ok) {
    if (quality.failure === 'ocr_empty') return ocrEmptyFailure();
    return failure('garbled_text', quality.message, quality.recovery);
  }

  if (
    !Number.isInteger(result.width) ||
    !Number.isInteger(result.height) ||
    result.width <= 0 ||
    result.height <= 0 ||
    result.mimeType !== 'image/png' ||
    typeof result.imageBase64 !== 'string' ||
    result.imageBase64.length === 0
  ) {
    return ocrFailedFailure();
  }

  let png: Buffer;
  try {
    png = Buffer.from(result.imageBase64, 'base64');
  } catch {
    return ocrFailedFailure();
  }
  if (!hasPngSignature(png)) return ocrFailedFailure();

  return {
    ok: true,
    text: result.text,
    width: result.width,
    height: result.height,
    lines: sanitizePhotoLines(result.text, result.lines),
    imageBase64: result.imageBase64,
    mimeType: 'image/png',
    ...(typeof result.averageConfidence === 'number' && Number.isFinite(result.averageConfidence)
      ? { averageConfidence: result.averageConfidence }
      : {}),
  };
}

function mapHelperFailure(reply: HelperReply): PhotoOcrFailure {
  if (reply.error === 'ocr_empty') return ocrEmptyFailure();
  if (reply.error === 'image_unreadable') return unreadableImageFailure();
  if (reply.error === 'ocr_failed' || reply.error === 'image_encode_failed') return ocrFailedFailure();
  if (reply.error === 'tool_unavailable' || reply.error === 'helper_failed') return toolUnavailableFailure();
  return ocrFailedFailure();
}

async function defaultVisionOcr(
  buffer: Buffer,
  mime: PhotoMime,
  timeoutMs: number,
  opts: OcrPhotoOptions,
): Promise<PhotoOcrResult> {
  let dir: string | null = null;
  try {
    // Wait for the helper before creating a temporary input. Compilation has
    // its own bounded timeout; the OCR timeout starts once the helper is ready.
    if (!opts.helper) await ensureIntakeBinaryAsync(opts.helperBuild);
    const baseTmp = opts.tmpDir ?? tmpdir();
    dir = await mkdtemp(join(baseTmp, 'plainpaper-photo-'));
    const file = join(dir, `upload.${mime === 'image/png' ? 'png' : 'jpg'}`);
    await writeFile(file, buffer, { mode: 0o600 });
    const helper =
      opts.helper ??
      ((args: string[]) => runHelperAsync(args, { timeoutMs, ...opts.helperBuild }));
    const reply = opts.helper
      ? await withTimeout(helper(['photo', file]), timeoutMs)
      : await helper(['photo', file]);
    if (reply.ok !== true || typeof reply.text !== 'string') return mapHelperFailure(reply);
    return finalizePhotoOcr({
      ok: true,
      text: reply.text,
      width: Number(reply.width),
      height: Number(reply.height),
      lines: Array.isArray(reply.lines) ? (reply.lines as PhotoLine[]) : [],
      imageBase64: typeof reply.image_base64 === 'string' ? reply.image_base64 : '',
      mimeType: 'image/png',
      averageConfidence: typeof reply.average_confidence === 'number' ? reply.average_confidence : undefined,
    });
  } catch (error) {
    if (error instanceof HelperTimeoutError || error instanceof OcrTimeoutError) return timeoutFailure();
    if (error instanceof HelperUnavailableError) return toolUnavailableFailure(error.reason);
    return ocrFailedFailure();
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true });
  }
}

export async function ocrPhotoBuffer(
  buffer: Buffer,
  contentType: string | undefined | null,
  opts: OcrPhotoOptions = {},
): Promise<PhotoOcrResult> {
  const checked = inspectPhotoBuffer(buffer, contentType);
  if (!checked.ok) return checked.failure;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_OCR_TIMEOUT_MS;

  if (opts.ocr) {
    try {
      const result = await withTimeout(
        opts.ocr({ buffer, mime: checked.mime, timeoutMs }),
        timeoutMs,
      );
      return finalizePhotoOcr(result);
    } catch (error) {
      if (error instanceof OcrTimeoutError || error instanceof HelperTimeoutError) return timeoutFailure();
      if (error instanceof HelperUnavailableError) return toolUnavailableFailure(error.reason);
      return toolUnavailableFailure();
    }
  }

  return defaultVisionOcr(buffer, checked.mime, timeoutMs, opts);
}
