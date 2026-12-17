/**
 * Browser client for V3 Case Investigation photo reads (`POST /api/case/read`).
 *
 * Validates photo files locally before sending raw bytes to the loopback proxy,
 * honors `AbortSignal` cancellation, defensively sanitizes every wire field and
 * span offset against `ocr.text`, checks PNG/JPEG magic bytes before creating a
 * Blob URL, and revokes any created Blob URL on error or via
 * `releaseCaseDocumentMedia`.
 */
import { photoMimeOf, validatePhotoFile } from '../photo.ts';
import { sanitizePhotoLines, validPhotoDimensions } from '../photo-geometry.ts';
import type { PhotoRect } from '../photo-geometry.ts';
import type { AnchoredSpan, InjectionSpan, SkepticFinding, SkepticResult } from '../types.ts';
import {
  CASE_CONTRACT_VERSION,
  CASE_DETECTED_ROLES,
  CASE_DOCUMENT_ISSUE_CODES,
  CASE_DOCUMENT_ROLES,
  CASE_EXTRACTOR_STATUSES,
  CASE_FACT_FIELDS,
  CASE_FACT_STATUSES,
  CASE_PAYMENT_STATUS_VALUES,
  CASE_READ_ENDPOINT,
  CASE_READ_FAILURE_CODES,
  CASE_READ_STATUSES,
  CASE_ROLE_HEADER,
} from './types.ts';
import type {
  CaseDetectedRole,
  CaseDocument,
  CaseDocumentImage,
  CaseDocumentIssue,
  CaseDocumentIssueCode,
  CaseDocumentRole,
  CaseExtractionReceipt,
  CaseExtractorStatus,
  CaseFact,
  CaseFactAnchor,
  CaseFactField,
  CaseFactStatus,
  CaseFactTypedValue,
  CaseLiveIntake,
  CasePaymentStatusValue,
  CaseReadClientOptions,
  CaseReadClientResult,
  CaseReadError,
  CaseReadFailureCode,
  CaseReadStatus,
  ReadCaseDocumentFn,
  ReleaseCaseDocumentMediaFn,
} from './types.ts';

const ROLE_SET = new Set<string>(CASE_DOCUMENT_ROLES);
const DETECTED_ROLE_SET = new Set<string>(CASE_DETECTED_ROLES);
const READ_STATUS_SET = new Set<string>(CASE_READ_STATUSES);
const FAILURE_CODE_SET = new Set<string>(CASE_READ_FAILURE_CODES);
const EXTRACTOR_STATUS_SET = new Set<string>(CASE_EXTRACTOR_STATUSES);
const ISSUE_CODE_SET = new Set<string>(CASE_DOCUMENT_ISSUE_CODES);
const FACT_FIELD_SET = new Set<string>(CASE_FACT_FIELDS);
const FACT_STATUS_SET = new Set<string>(CASE_FACT_STATUSES);
const PAYMENT_STATUS_SET = new Set<string>(CASE_PAYMENT_STATUS_VALUES);
const SKEPTIC_STATUS_SET = new Set<string>(['completed', 'timeout', 'error', 'invalid', 'skipped']);
const SKEPTIC_FINDING_KIND_SET = new Set<string>(['contradiction', 'hidden_trap', 'manipulation', 'other']);
const LANGUAGE_SET = new Set<string>(['en', 'es', 'el', 'other']);

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonNegativeFiniteOrNull(value: unknown): value is number | null {
  return value === null || (typeof value === 'number' && Number.isFinite(value) && value >= 0);
}

function defaultRevoke(url: string): void {
  if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    URL.revokeObjectURL(url);
  }
}

function defaultCreateObjectURL(blob: Blob): string {
  return URL.createObjectURL(blob);
}

function makeClientError(
  code: CaseReadFailureCode,
  message: string,
  recovery: string[],
  retryable: boolean,
  httpStatus?: number,
): CaseReadError {
  return {
    code,
    message,
    recovery,
    retryable,
    ...(httpStatus !== undefined ? { httpStatus } : {}),
  };
}

function cancelledError(): CaseReadError {
  return makeClientError(
    'cancelled',
    'Reading this photo was cancelled.',
    ['Choose the photo again when you are ready.'],
    true,
  );
}

function networkError(httpStatus?: number): CaseReadError {
  return makeClientError(
    'network_error',
    'Could not reach the local reading service. Nothing was guessed.',
    ['Check that the local Owly live server is running, then try again.'],
    true,
    httpStatus,
  );
}

function liveDisabledError(): CaseReadError {
  return makeClientError(
    'live_disabled',
    'Live reading is not switched on in this copy of Owly, so photos cannot be read.',
    ['Start the local live server with FIREWORKS_API_KEY set, then try again.'],
    false,
    503,
  );
}

function malformedError(): CaseReadError {
  return makeClientError(
    'malformed_response',
    'The reading service returned a response Owly could not verify, so nothing was accepted.',
    ['Try reading the photo again in a moment.'],
    true,
  );
}

function isAbortError(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (typeof DOMException !== 'undefined' && error instanceof DOMException && error.name === 'AbortError') {
    return true;
  }
  return isRecord(error) && error.name === 'AbortError';
}

/* ------------------------------------------------------------------------- */
/* Magic-byte image decoding                                                 */
/* ------------------------------------------------------------------------- */

function decodeBase64(value: string): Uint8Array | null {
  if (!value || value.length % 4 === 1) return null;
  try {
    const binary = globalThis.atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

function hasValidMagicBytes(bytes: Uint8Array, mime: 'image/png' | 'image/jpeg'): boolean {
  if (mime === 'image/png') {
    return bytes.length >= PNG_SIGNATURE.length && PNG_SIGNATURE.every((b, i) => bytes[i] === b);
  }
  return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

/* ------------------------------------------------------------------------- */
/* Defensive wire sanitization                                               */
/* ------------------------------------------------------------------------- */

function cleanRect(v: unknown): PhotoRect | null {
  if (!isRecord(v)) return null;
  const { x, y, width, height } = v;
  if (![x, y, width, height].every((n) => typeof n === 'number' && Number.isFinite(n))) return null;
  const r = { x: x as number, y: y as number, width: width as number, height: height as number };
  if (r.x < 0 || r.y < 0 || r.width <= 0 || r.height <= 0 || r.x + r.width > 1.000001 || r.y + r.height > 1.000001) {
    return null;
  }
  return r;
}

function cleanAnchoredSpan(v: unknown, ocrText: string): AnchoredSpan | null {
  if (!isRecord(v)) return null;
  const { start, end, excerpt } = v;
  if (!Number.isInteger(start) || !Number.isInteger(end) || typeof excerpt !== 'string') return null;
  const s = start as number;
  const e = end as number;
  if (s < 0 || e <= s || e > ocrText.length) return null;
  if (ocrText.slice(s, e) !== excerpt) return null;
  if (v.bounds === undefined) return { excerpt, start: s, end: e };
  if (v.bounds === null) return { excerpt, start: s, end: e, bounds: null };
  const bounds = cleanRect(v.bounds);
  return { excerpt, start: s, end: e, bounds };
}

function sanitizeTypedValue(v: unknown): CaseFactTypedValue | null {
  if (!isRecord(v) || typeof v.kind !== 'string') return null;
  switch (v.kind) {
    case 'party':
      if (typeof v.display === 'string' && typeof v.normalized === 'string' && v.display.length > 0 && v.normalized.length > 0) {
        return { kind: 'party', display: v.display, normalized: v.normalized };
      }
      return null;
    case 'money':
      if (
        typeof v.minorUnits === 'number' &&
        Number.isSafeInteger(v.minorUnits) &&
        v.minorUnits > 0 &&
        typeof v.currency === 'string' &&
        /^[A-Z]{3}$/.test(v.currency) &&
        typeof v.formatted === 'string' &&
        v.formatted.length > 0
      ) {
        return { kind: 'money', minorUnits: v.minorUnits, currency: v.currency, formatted: v.formatted };
      }
      return null;
    case 'reference':
      if (typeof v.verbatim === 'string' && v.verbatim.length > 0) {
        return { kind: 'reference', verbatim: v.verbatim };
      }
      return null;
    case 'date':
      if (typeof v.iso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.iso)) {
        return { kind: 'date', iso: v.iso };
      }
      return null;
    case 'payment_status':
      if (typeof v.state === 'string' && PAYMENT_STATUS_SET.has(v.state)) {
        return { kind: 'payment_status', state: v.state as CasePaymentStatusValue };
      }
      return null;
    default:
      return null;
  }
}

function sanitizeAnchor(v: unknown, ocrText: string): CaseFactAnchor | null {
  if (!isRecord(v)) return null;
  const valueSpan = cleanAnchoredSpan(v.valueSpan, ocrText);
  const contextSpan = cleanAnchoredSpan(v.contextSpan, ocrText);
  if (!valueSpan || !contextSpan) return null;
  if (valueSpan.start < contextSpan.start || valueSpan.end > contextSpan.end) return null;
  const bounds = v.bounds === null ? null : cleanRect(v.bounds);
  if (v.bounds !== null && bounds === null) return null;
  const lines = sanitizePhotoLines(ocrText, v.lines);
  return { valueSpan, contextSpan, bounds, lines };
}

function sanitizeReceipt(v: unknown, ocrText: string): CaseExtractionReceipt | null {
  if (!isRecord(v)) return null;
  if (
    !isNonNegativeFiniteOrNull(v.ocr_ms) ||
    !isNonNegativeFiniteOrNull(v.extract_ms) ||
    !isNonNegativeFiniteOrNull(v.skeptic_ms) ||
    !isNonNegativeFiniteOrNull(v.verify_ms) ||
    !isNonNegativeFiniteOrNull(v.cost_usd) ||
    typeof v.total_ms !== 'number' ||
    !Number.isFinite(v.total_ms) ||
    v.total_ms < 0
  ) {
    return null;
  }
  if ((v.extract_model !== null && typeof v.extract_model !== 'string') ||
      (v.skeptic_model !== null && typeof v.skeptic_model !== 'string')) {
    return null;
  }
  if (typeof v.retries !== 'number' || !Number.isInteger(v.retries) || v.retries < 0) return null;
  if (typeof v.extractorStatus !== 'string' || !EXTRACTOR_STATUS_SET.has(v.extractorStatus)) return null;
  if (!isRecord(v.skeptic) || typeof v.skeptic.status !== 'string' || !SKEPTIC_STATUS_SET.has(v.skeptic.status)) {
    return null;
  }
  if (!Array.isArray(v.skeptic.findings)) return null;

  const findings: SkepticFinding[] = [];
  for (const item of v.skeptic.findings) {
    if (!isRecord(item) || typeof item.explanation !== 'string' || typeof item.kind !== 'string' || !SKEPTIC_FINDING_KIND_SET.has(item.kind)) {
      continue;
    }
    const span = item.span === null ? null : cleanAnchoredSpan(item.span, ocrText);
    if (item.span !== null && span === null) continue;
    findings.push({
      kind: item.kind as SkepticFinding['kind'],
      explanation: item.explanation,
      span,
    });
  }

  const skeptic: SkepticResult = {
    status: v.skeptic.status as SkepticResult['status'],
    findings,
    ...(typeof v.skeptic.detail === 'string' ? { detail: v.skeptic.detail } : {}),
  };

  return {
    ocr_ms: v.ocr_ms,
    extract_ms: v.extract_ms,
    skeptic_ms: v.skeptic_ms,
    verify_ms: v.verify_ms,
    total_ms: v.total_ms,
    extract_model: v.extract_model as string | null,
    skeptic_model: v.skeptic_model as string | null,
    cost_usd: v.cost_usd,
    retries: v.retries,
    extractorStatus: v.extractorStatus as CaseExtractorStatus,
    skeptic,
  };
}

function sanitizeWireError(v: unknown, httpStatus: number): CaseReadError | null {
  if (!isRecord(v)) return null;
  if (typeof v.code !== 'string' || !FAILURE_CODE_SET.has(v.code)) return null;
  if (typeof v.message !== 'string' || v.message.length === 0) return null;
  if (!Array.isArray(v.recovery) || !v.recovery.every((r) => typeof r === 'string')) return null;
  if (typeof v.retryable !== 'boolean') return null;
  return {
    code: v.code as CaseReadFailureCode,
    message: v.message,
    recovery: [...v.recovery],
    retryable: v.retryable,
    httpStatus: typeof v.httpStatus === 'number' && Number.isInteger(v.httpStatus) ? v.httpStatus : httpStatus,
  };
}

function sanitizeDocumentImage(
  wireImage: unknown,
  role: CaseDocumentRole,
  createObjectURL: (blob: Blob) => string,
): CaseDocumentImage | null {
  if (wireImage === null || wireImage === undefined) return null;
  if (!isRecord(wireImage)) return null;
  const mimeType = wireImage.mime_type;
  if (mimeType !== 'image/png' && mimeType !== 'image/jpeg') return null;
  const dims = validPhotoDimensions(wireImage.width, wireImage.height);
  if (!dims) return null;
  if (typeof wireImage.image_base64 !== 'string' || wireImage.image_base64.length === 0) return null;

  const bytes = decodeBase64(wireImage.image_base64);
  if (!bytes || !hasValidMagicBytes(bytes, mimeType)) return null;

  const buffer = new ArrayBuffer(bytes.length);
  new Uint8Array(buffer).set(bytes);
  const blob = new Blob([buffer], { type: mimeType });
  const imageUrl = createObjectURL(blob);
  return {
    imageUrl,
    mimeType,
    width: dims.width,
    height: dims.height,
    alt: role === 'bill' ? 'Orientation-corrected photo of the bill' : 'Orientation-corrected photo of the receipt',
  };
}

function sanitizeCaseDocument(
  raw: unknown,
  expectedRole: CaseDocumentRole,
  intake: CaseLiveIntake,
  options: { createObjectURL: (blob: Blob) => string; revokeObjectURL: (url: string) => void; signal?: AbortSignal },
): CaseDocument | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.id !== 'string' || raw.id.length === 0) return null;
  if (typeof raw.contentDigest !== 'string' || !/^[0-9a-f]{64}$/.test(raw.contentDigest)) return null;
  if (raw.role !== expectedRole) return null;
  if (typeof raw.detectedRole !== 'string' || !DETECTED_ROLE_SET.has(raw.detectedRole)) return null;
  if (typeof raw.sourceLabel !== 'string' || raw.sourceLabel.length === 0) return null;
  if (typeof raw.readStatus !== 'string' || !READ_STATUS_SET.has(raw.readStatus)) return null;
  if (!isRecord(raw.origin) || raw.origin.mode !== 'live') return null;

  // OCR payload
  if (!isRecord(raw.ocr) || typeof raw.ocr.text !== 'string') return null;
  if (typeof raw.ocr.language !== 'string' || !LANGUAGE_SET.has(raw.ocr.language)) return null;
  const ocrText = raw.ocr.text;
  const ocrLines = sanitizePhotoLines(ocrText, raw.ocr.lines);
  const averageConfidence =
    typeof raw.ocr.averageConfidence === 'number' && Number.isFinite(raw.ocr.averageConfidence)
      ? raw.ocr.averageConfidence
      : undefined;

  // Receipt
  const receipt = sanitizeReceipt(raw.receipt, ocrText);
  if (!receipt) return null;

  // Facts (strict verbatim span + typedValue enforcement)
  if (!Array.isArray(raw.facts)) return null;
  const facts: CaseFact[] = [];
  for (const item of raw.facts) {
    if (!isRecord(item)) return null;
    if (typeof item.id !== 'string' || item.id.length === 0) return null;
    if (item.documentId !== raw.id) return null;
    if (typeof item.field !== 'string' || !FACT_FIELD_SET.has(item.field)) return null;
    if (typeof item.status !== 'string' || !FACT_STATUS_SET.has(item.status)) return null;
    if (typeof item.rawValue !== 'string') return null;
    if (item.labelQuote !== null && typeof item.labelQuote !== 'string') return null;
    if (item.note !== undefined && typeof item.note !== 'string') return null;

    const status = item.status as CaseFactStatus;
    if (status === 'anchored' || status === 'conflicting') {
      const anchor = sanitizeAnchor(item.anchor, ocrText);
      const typedValue = sanitizeTypedValue(item.typedValue);
      if (!anchor || !typedValue) return null;
      facts.push({
        id: item.id,
        documentId: raw.id,
        field: item.field as CaseFactField,
        status,
        rawValue: item.rawValue,
        labelQuote: item.labelQuote,
        typedValue,
        anchor,
        ...(item.note ? { note: item.note } : {}),
      });
    } else {
      // Contract invariant: ambiguous/unresolved facts never carry anchor or typedValue.
      facts.push({
        id: item.id,
        documentId: raw.id,
        field: item.field as CaseFactField,
        status,
        rawValue: item.rawValue,
        labelQuote: item.labelQuote,
        typedValue: null,
        anchor: null,
        ...(item.note ? { note: item.note } : {}),
      });
    }
  }

  // Issues
  if (!Array.isArray(raw.issues)) return null;
  const issues: CaseDocumentIssue[] = [];
  for (const item of raw.issues) {
    if (!isRecord(item)) return null;
    if (typeof item.code !== 'string' || !ISSUE_CODE_SET.has(item.code)) return null;
    if (item.severity !== 'error' && item.severity !== 'warning') return null;
    if (typeof item.message !== 'string') return null;
    const field =
      item.field !== undefined && typeof item.field === 'string' && FACT_FIELD_SET.has(item.field)
        ? (item.field as CaseFactField)
        : undefined;
    const span = item.span === undefined || item.span === null ? undefined : cleanAnchoredSpan(item.span, ocrText);
    issues.push({
      code: item.code as CaseDocumentIssueCode,
      severity: item.severity,
      ...(field ? { field } : {}),
      message: item.message,
      ...(span ? { span } : {}),
    });
  }

  // Injection spans (drop any whose offsets do not match ocr.text verbatim)
  if (!Array.isArray(raw.injectionSpans)) return null;
  const injectionSpans: InjectionSpan[] = [];
  for (const item of raw.injectionSpans) {
    if (!isRecord(item) || typeof item.pattern !== 'string') continue;
    const span = cleanAnchoredSpan(item, ocrText);
    if (span) injectionSpans.push({ ...span, pattern: item.pattern });
  }

  // Create Blob URL ONLY AFTER all structural validations succeed so a malformed
  // payload never leaks an Object URL. Revoke immediately on any subsequent error
  // or cancellation.
  let image: CaseDocumentImage | null = null;
  try {
    image = sanitizeDocumentImage(raw.image, expectedRole, options.createObjectURL);
    if (options.signal?.aborted) {
      if (image?.imageUrl) options.revokeObjectURL(image.imageUrl);
      return null;
    }
  } catch {
    if (image?.imageUrl) options.revokeObjectURL(image.imageUrl);
    return null;
  }

  return {
    id: raw.id,
    contentDigest: raw.contentDigest,
    role: expectedRole,
    detectedRole: raw.detectedRole as CaseDetectedRole,
    sourceLabel: raw.sourceLabel,
    origin: { mode: 'live', intake },
    readStatus: raw.readStatus as CaseReadStatus,
    ocr: {
      text: ocrText,
      lines: ocrLines,
      language: raw.ocr.language as CaseDocument['ocr']['language'],
      ...(averageConfidence !== undefined ? { averageConfidence } : {}),
    },
    image,
    facts,
    issues,
    injectionSpans,
    receipt,
  };
}

/* ------------------------------------------------------------------------- */
/* Public exports                                                            */
/* ------------------------------------------------------------------------- */

export function releaseCaseDocumentMedia(
  doc: CaseDocument | null | undefined,
  revokeObjectURL: (url: string) => void = defaultRevoke,
): void {
  if (doc?.image?.imageUrl) {
    revokeObjectURL(doc.image.imageUrl);
  }
}

// Type check that our function satisfies the frozen M0 signature.
const _assertReleaseSignature: ReleaseCaseDocumentMediaFn = releaseCaseDocumentMedia;
void _assertReleaseSignature;

export const readCaseDocument: ReadCaseDocumentFn = async (
  file: Blob | File,
  role: CaseDocumentRole,
  options: CaseReadClientOptions = {},
): Promise<CaseReadClientResult> => {
  if (!ROLE_SET.has(role)) {
    return {
      ok: false,
      error: makeClientError(
        'invalid_role',
        'Document role must be either "bill" or "receipt".',
        ['Choose whether this photo is the bill or the receipt, then try again.'],
        false,
      ),
    };
  }

  const fileMeta = {
    name: 'name' in file && typeof file.name === 'string' ? file.name : undefined,
    type: file.type,
    size: file.size,
  };
  const problem = validatePhotoFile(fileMeta);
  if (problem) {
    return {
      ok: false,
      error: makeClientError(problem.code, problem.message, problem.recovery, false),
    };
  }
  const mime = photoMimeOf(fileMeta);
  if (!mime) {
    return {
      ok: false,
      error: makeClientError(
        'unsupported_type',
        'This file isn’t a JPEG or PNG photo. Owly reads one page from a JPEG or PNG image.',
        ['Take a new photo or export the page as JPEG or PNG.'],
        false,
      ),
    };
  }

  if (options.signal?.aborted) {
    return { ok: false, error: cancelledError() };
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const createObjectURL = options.createObjectURL ?? defaultCreateObjectURL;
  const intake: CaseLiveIntake = options.intake ?? 'photo';

  let response: Response;
  try {
    response = await fetchImpl(CASE_READ_ENDPOINT, {
      method: 'POST',
      headers: {
        'content-type': mime,
        accept: 'application/json',
        [CASE_ROLE_HEADER]: role,
      },
      body: file,
      signal: options.signal,
    });
  } catch (error) {
    if (isAbortError(error, options.signal)) return { ok: false, error: cancelledError() };
    return { ok: false, error: networkError() };
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch (error) {
    if (isAbortError(error, options.signal)) return { ok: false, error: cancelledError() };
    if (response.status === 503) return { ok: false, error: liveDisabledError() };
    if (response.status === 429) {
      return {
        ok: false,
        error: makeClientError(
          'rate_limited',
          'Too many document reads are already in progress. Please wait a moment and try again.',
          ['Wait a few seconds for the current read to finish, then try again.'],
          true,
          429,
        ),
      };
    }
    if (!response.ok) return { ok: false, error: networkError(response.status) };
    return { ok: false, error: malformedError() };
  }

  if (options.signal?.aborted) {
    return { ok: false, error: cancelledError() };
  }

  if (response.status === 503 && isRecord(body) && body.error === 'live_disabled') {
    return { ok: false, error: liveDisabledError() };
  }

  if (!isRecord(body) || body.contract_version !== CASE_CONTRACT_VERSION || typeof body.ok !== 'boolean') {
    return { ok: false, error: malformedError() };
  }

  if (body.ok === true) {
    const doc = sanitizeCaseDocument(body.document, role, intake, {
      createObjectURL,
      revokeObjectURL: defaultRevoke,
      signal: options.signal,
    });
    if (options.signal?.aborted) {
      releaseCaseDocumentMedia(doc);
      return { ok: false, error: cancelledError() };
    }
    if (!doc) {
      return { ok: false, error: malformedError() };
    }
    return { ok: true, document: doc };
  }

  const wireError = sanitizeWireError(body.error, response.status);
  if (!wireError) {
    return { ok: false, error: malformedError() };
  }

  let attachedDoc: CaseDocument | null = null;
  if (body.document !== undefined && body.document !== null) {
    attachedDoc = sanitizeCaseDocument(body.document, role, intake, {
      createObjectURL,
      revokeObjectURL: defaultRevoke,
      signal: options.signal,
    });
    if (options.signal?.aborted) {
      releaseCaseDocumentMedia(attachedDoc);
      return { ok: false, error: cancelledError() };
    }
  }

  return {
    ok: false,
    error: wireError,
    ...(attachedDoc ? { document: attachedDoc } : {}),
  };
};
