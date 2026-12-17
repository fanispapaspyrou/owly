/**
 * Local live-reading proxy — issue #22 plus the judge-demo photo lane.
 *
 * Holds FIREWORKS_API_KEY server-side and exposes endpoints on 127.0.0.1 only.
 * The Vite dev server proxies `/api` here, so browser code never sees the key.
 *
 *   GET  /api/health   → { live: boolean, model }
 *   POST /api/extract  { text } → ExtractionResult (same shape as fixtures),
 *                                  labeled origin.mode = 'live'
 *   POST /api/photo    image/jpeg|image/png bytes (local judge opt-in only)
 *                      → { result: ExtractionResult, photo?: PhotoWire }
 *   POST /api/translate-card  { card, targetLanguage: 'en'|'es'|'el', traps? }
 *                      → TranslateCardResponse (V2 Milestone 2). Only the
 *                        human-readable copy changes; dates, amounts, evidence
 *                        and spans are locked by a deterministic guard.
 *
 * V2: both reading endpoints run the 3-pass trust engine (Extractor and
 * Red-Team Skeptic in parallel, then the deterministic Ink-Lock) and add
 * `verificationTelemetry`, `traps[]` and `injectionSpans[]` to the result.
 * Optional header `x-plainpaper-issuer: <directory key>` selects the issuer
 * outside the letter; otherwise the printed issuer name is used.
 *
 * Usage:  FIREWORKS_API_KEY=... node scripts/live-server.ts   (port 8787)
 * No key: the server still starts, /api/health reports live=false, and live
 * endpoints return 503 so the UI falls back to an honest refusal.
 *
 * Privacy: letter text and photos are held in memory (and a private temp file
 * for the local OCR helper) for one request. Logs contain sanitized metadata
 * only: no document text, hashes, trace IDs, filenames, or image bytes.
 */
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';

import { intakePastedText } from '../app/src/lib/intake.ts';
import { detectLanguage } from '../app/src/lib/language.ts';
import type { ExtractionResult, RunOrigin, SourceDocument } from '../app/src/lib/types.ts';
import { mapSpanToPhotoLines } from '../app/src/lib/photo-geometry.ts';
import type { PhotoLine } from '../app/src/lib/photo-geometry.ts';
import { anchorTrustFields } from '../app/src/lib/trust.ts';
import { isCardLanguage, isTrapList } from '../app/src/lib/card-translation.ts';
import type { TranslateCardResponse } from '../app/src/lib/card-translation.ts';
import { CASE_READ_ENDPOINT, CASE_ROLE_HEADER } from '../app/src/lib/case/types.ts';
import type { CaseReadApiResponse, CaseReadFailureCode } from '../app/src/lib/case/types.ts';
import { validateSchema } from '../app/src/lib/verify.ts';
import { DEFAULT_MODEL, MissingKeyError, runTrustEngine, translateCardLive } from './lib/live.ts';
import {
  CaseReadLimiter,
  caseErrorResponse,
  invalidRoleError,
  mapPhotoOcrError,
  parseCaseRole,
  readCasePhotoBuffer,
} from './lib/case-read.ts';
import type { CaseReadOptions, SanitizedCaseReadLog } from './lib/case-read.ts';
import {
  MAX_PHOTO_BYTES,
  emptyFileFailure,
  normalizePhotoMime,
  ocrPhotoBuffer,
  requestTooLargeFailure,
  unsupportedPhotoFailure,
} from './lib/photo-ocr.ts';
import type { OcrPhotoOptions, PhotoOcrFailure, PhotoOcrFn } from './lib/photo-ocr.ts';

const PORT = Number(process.env.PORT ?? 8787);
export const LIVE_HOST = '127.0.0.1';
const MAX_CHARS = 20000;

class RequestTooLargeError extends Error {}

function send(
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): void {
  res.writeHead(status, {
    'content-type': 'application/json',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...headers,
  });
  res.end(JSON.stringify(body));
}

function sendAndClose(res: ServerResponse, status: number, body: unknown): void {
  // `connection: close` ends the socket after the response is delivered. Do
  // not call socket.destroy() here: a client still uploading would receive a
  // reset instead of the actionable JSON error.
  send(res, status, body, { connection: 'close' });
}

function readBuffer(req: IncomingMessage, limit: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    let size = 0;
    let done = false;
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => {
      if (done) return;
      size += chunk.length;
      if (size > limit) {
        done = true;
        reject(new RequestTooLargeError());
        req.pause();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (done) return;
      done = true;
      resolve(Buffer.concat(chunks));
    });
    req.on('error', (error) => {
      if (done) return;
      done = true;
      reject(error);
    });
  });
}

export function photoFailureResult(failure: PhotoOcrFailure): ExtractionResult {
  return {
    kind: 'failure',
    failure: failure.code === 'tool_unavailable' ? 'needs_human_review' : 'needs_better_scan',
    source: null,
    message: failure.message,
    recovery: failure.recovery,
    origin: { mode: 'none' },
  };
}

function logExtraction(
  event: 'extract' | 'photo',
  ok: boolean,
  report: { accepted: boolean } | null,
  origin: RunOrigin,
): void {
  console.log(
    JSON.stringify({
      at: new Date().toISOString(),
      event,
      ok,
      accepted: report?.accepted ?? null,
      mode: origin.mode,
      routed_model: origin.routed_model ?? null,
      latency_ms: origin.latency_ms ?? null,
      cost_usd: origin.cost_usd ?? null,
      retries: origin.retries ?? 0,
    }),
  );
}

function logPhotoReject(code: string): void {
  console.log(JSON.stringify({ at: new Date().toISOString(), event: 'photo', ok: false, outcome: code }));
}

interface RunContext {
  startedAt: number;
  issuerKey?: string;
  ocrMs?: number | null;
  ocrLines?: PhotoLine[] | null;
}

async function runExtraction(source: SourceDocument, event: 'extract' | 'photo', ctx: RunContext): Promise<ExtractionResult> {
  const engine = await runTrustEngine(source, {
    checkContact: event === 'photo',
    issuerKey: ctx.issuerKey,
    ocrMs: ctx.ocrMs ?? null,
    ocrLines: ctx.ocrLines ? ctx.ocrLines.length : null,
    startedAt: ctx.startedAt,
  });
  const result = engine.live;
  const final = result.attempts[result.attempts.length - 1];
  const origin: RunOrigin = {
    mode: 'live',
    routed_model: final?.routed_model ?? null,
    latency_ms: result.attempts.reduce((s, a) => s + a.latency_ms, 0),
    cost_usd: typeof final?.usage?.cost === 'number' ? final.usage.cost : null,
    trace_id: final?.trace_id ?? null,
    retries: Math.max(0, result.attempts.length - 1),
  };
  logExtraction(event, result.ok, result.report, origin);
  const trust = {
    verificationTelemetry: engine.telemetry,
    traps: engine.traps,
    injectionSpans: engine.injectionSpans,
  };
  // Photo boxes come only from deterministic OCR line geometry, never a model.
  const lines = ctx.ocrLines;
  if (lines) {
    anchorTrustFields(trust, (span) => mapSpanToPhotoLines(span, lines, source.text)?.bounds ?? null);
  }
  if (!result.ok || !result.card || !result.report) {
    return {
      kind: 'failure',
      failure: 'needs_human_review',
      readingFailed: true,
      source,
      message: result.failure_message ?? 'The reading service did not return a usable answer. Nothing was guessed.',
      recovery: ['Try again in a moment.', 'Or ask a person to read the deadline and amount with you.'],
      origin,
      ...trust,
    };
  }
  return {
    kind: 'card',
    card: result.card,
    source,
    report: result.report,
    origin,
    ...(result.checkedContact ? { checkedContact: result.checkedContact } : {}),
    ...trust,
  };
}

/** Optional issuer chosen outside the letter (judge demo selector). Unknown keys are ignored. */
function issuerKeyFrom(value: string | string[] | undefined): string | undefined {
  const key = Array.isArray(value) ? value[0] : value;
  return key && /^[a-z0-9-]{1,40}$/.test(key) ? key : undefined;
}

export async function handleExtract(
  text: string,
  opts: { issuerKey?: string } = {},
): Promise<{ status: number; body: ExtractionResult | { error: string } }> {
  const startedAt = performance.now();
  if (!process.env.FIREWORKS_API_KEY) return { status: 503, body: { error: 'live_disabled' } };
  if (text.length > MAX_CHARS) {
    return {
      status: 200,
      body: {
        kind: 'failure',
        failure: 'needs_human_review',
        source: null,
        message: `This letter is longer than ${MAX_CHARS.toLocaleString('en')} characters. This prototype reads one letter of a few pages at most.`,
        recovery: ['Paste only the page with the deadline and the amount.', 'Or ask a person to help with the long document.'],
        origin: { mode: 'none' },
      },
    };
  }
  const intake = intakePastedText(text);
  if (!intake.ok) {
    return {
      status: 200,
      body: { kind: 'failure', failure: 'needs_better_scan', source: null, message: intake.message, recovery: intake.recovery, origin: { mode: 'none' } },
    };
  }
  const source: SourceDocument = { text, label: 'Your pasted letter', language: detectLanguage(text) };
  return { status: 200, body: await runExtraction(source, 'extract', { startedAt, issuerKey: opts.issuerKey }) };
}

const TRANSLATE_LIMIT = 256 * 1024;

/**
 * POST /api/translate-card. The card comes from the client, so it is
 * schema-checked again here; the response is rebuilt from it and passes the
 * Ink Lock before it leaves the server.
 */
export async function handleTranslateCard(
  body: unknown,
): Promise<{ status: number; body: TranslateCardResponse | { error: string; reason?: string; latency_ms?: number } }> {
  const req = body as { card?: unknown; targetLanguage?: unknown; traps?: unknown } | null;
  if (!req || typeof req !== 'object') return { status: 400, body: { error: 'bad_request' } };
  if (!isCardLanguage(req.targetLanguage)) return { status: 400, body: { error: 'unsupported_language' } };
  const schema = validateSchema(req.card);
  if (!schema.ok) return { status: 400, body: { error: 'invalid_card' } };
  const traps = req.traps ?? [];
  if (!isTrapList(traps)) return { status: 400, body: { error: 'invalid_traps' } };
  if (req.targetLanguage !== 'en' && !process.env.FIREWORKS_API_KEY) return { status: 503, body: { error: 'live_disabled' } };

  const outcome = await translateCardLive(schema.card, traps, req.targetLanguage);
  console.log(JSON.stringify({
    at: new Date().toISOString(),
    event: 'translate',
    language: outcome.language,
    ok: outcome.ok,
    outcome: outcome.ok ? 'ok' : outcome.error,
    routed_model: outcome.routed_model,
    latency_ms: outcome.latency_ms,
    cost_usd: outcome.cost_usd,
    kept_original: outcome.ok ? outcome.kept_original.length : null,
  }));
  if (!outcome.ok) {
    return {
      status: outcome.error === 'timeout' ? 504 : 502,
      body: { error: 'translation_failed', reason: outcome.error, latency_ms: outcome.latency_ms },
    };
  }
  const { ok: _ok, ...response } = outcome;
  return { status: 200, body: response };
}

export interface HandlePhotoOptions {
  ocr?: PhotoOcrFn;
  timeoutMs?: number;
  tmpDir?: string;
  helper?: OcrPhotoOptions['helper'];
  issuerKey?: string;
}

export async function handlePhoto(
  buffer: Buffer,
  contentType: string | undefined,
  opts: HandlePhotoOptions = {},
): Promise<{ status: number; body: unknown }> {
  if (!process.env.FIREWORKS_API_KEY) return { status: 503, body: { error: 'live_disabled' } };

  const startedAt = performance.now();
  const ocr = await ocrPhotoBuffer(buffer, contentType, {
    ocr: opts.ocr,
    timeoutMs: opts.timeoutMs,
    tmpDir: opts.tmpDir,
    helper: opts.helper,
  });
  const ocrMs = Math.round(performance.now() - startedAt);
  if (!ocr.ok) {
    logPhotoReject(ocr.code);
    return { status: ocr.httpStatus, body: { result: photoFailureResult(ocr) } };
  }

  if (ocr.text.length > MAX_CHARS) {
    logPhotoReject('text_too_long');
    return {
      status: 200,
      body: {
        result: photoFailureResult({
          ok: false,
          code: 'text_too_long',
          message: `The text detected in this photo is longer than ${MAX_CHARS.toLocaleString('en')} characters. Owly reads one letter of a few pages at most.`,
          recovery: [
            'Take a photo of only the page with the deadline and amount.',
            'Or paste only the important part of the letter.',
          ],
          httpStatus: 200,
        }),
      },
    };
  }

  const source: SourceDocument = {
    text: ocr.text,
    label: 'Your photo of a letter',
    language: detectLanguage(ocr.text),
  };
  const result = await runExtraction(source, 'photo', { startedAt, issuerKey: opts.issuerKey, ocrMs, ocrLines: ocr.lines });
  if (result.kind !== 'card') return { status: 200, body: { result } };
  return {
    status: 200,
    body: {
      result,
      photo: {
        image_base64: ocr.imageBase64,
        mime_type: 'image/png',
        width: ocr.width,
        height: ocr.height,
        lines: ocr.lines,
      },
    },
  };
}

export type HandleCaseReadOptions = CaseReadOptions;

export async function handleCaseRead(
  buffer: Buffer,
  contentType: string | undefined,
  roleHeader: string | string[] | undefined,
  opts: HandleCaseReadOptions = {},
): Promise<{ status: number; body: CaseReadApiResponse }> {
  return readCasePhotoBuffer(buffer, contentType, roleHeader, opts);
}

export interface LiveServerOptions {
  photoEnabled?: boolean;
  photoOcr?: PhotoOcrFn;
  photoTimeoutMs?: number;
  photoTmpDir?: string;
  caseMaxConcurrent?: number;
  caseReadOptions?: Omit<CaseReadOptions, 'ocr' | 'ocrTimeoutMs' | 'tmpDir' | 'limiter'>;
}

function logEarlyCaseReject(
  role: 'bill' | 'receipt' | null,
  outcome: CaseReadFailureCode,
  log?: (entry: SanitizedCaseReadLog) => void,
): void {
  const entry: SanitizedCaseReadLog = {
    at: new Date().toISOString(),
    event: 'case_read',
    role,
    ok: false,
    outcome,
    routed_model: null,
    latency_ms: 0,
    cost_usd: null,
    retries: 0,
  };
  if (log) log(entry);
  else console.log(JSON.stringify(entry));
}

export function createLiveServer(opts: LiveServerOptions = {}) {
  const envConcurrent = Number(process.env.PLAINPAPER_CASE_MAX_CONCURRENT);
  const maxConcurrent =
    opts.caseMaxConcurrent ?? (Number.isFinite(envConcurrent) && envConcurrent >= 1 ? Math.floor(envConcurrent) : 4);
  const caseLimiter = new CaseReadLimiter(maxConcurrent);
  return createServer(async (req, res) => {
    try {
      if (req.method === 'GET' && req.url === '/api/health') {
        send(res, 200, { live: Boolean(process.env.FIREWORKS_API_KEY), model: DEFAULT_MODEL });
        return;
      }
      if (req.method === 'POST' && req.url === '/api/extract') {
        const textLimit = MAX_CHARS * 4 + 1024;
        const contentLength = Number(req.headers['content-length']);
        if (Number.isFinite(contentLength) && contentLength > textLimit) {
          sendAndClose(res, 413, { error: 'too_large' });
          return;
        }
        let raw: string;
        try {
          raw = (await readBuffer(req, textLimit)).toString('utf8');
        } catch (error) {
          if (error instanceof RequestTooLargeError) {
            sendAndClose(res, 413, { error: 'too_large' });
            return;
          }
          send(res, 400, { error: 'bad_request' });
          return;
        }
        let text: unknown;
        try {
          text = (JSON.parse(raw) as { text?: unknown }).text;
        } catch {
          send(res, 400, { error: 'bad_json' });
          return;
        }
        if (typeof text !== 'string') {
          send(res, 400, { error: 'text_required' });
          return;
        }
        const { status, body } = await handleExtract(text, { issuerKey: issuerKeyFrom(req.headers['x-plainpaper-issuer']) });
        send(res, status, body);
        return;
      }
      if (req.method === 'POST' && req.url === '/api/translate-card') {
        const contentLength = Number(req.headers['content-length']);
        if (Number.isFinite(contentLength) && contentLength > TRANSLATE_LIMIT) {
          sendAndClose(res, 413, { error: 'too_large' });
          return;
        }
        let parsed: unknown;
        try {
          parsed = JSON.parse((await readBuffer(req, TRANSLATE_LIMIT)).toString('utf8'));
        } catch (error) {
          if (error instanceof RequestTooLargeError) {
            sendAndClose(res, 413, { error: 'too_large' });
            return;
          }
          send(res, 400, { error: 'bad_json' });
          return;
        }
        const { status, body } = await handleTranslateCard(parsed);
        send(res, status, body);
        return;
      }
      if (req.method === 'POST' && req.url === '/api/photo') {
        if (opts.photoEnabled !== true) {
          sendAndClose(res, 404, { error: 'not_found' });
          return;
        }
        const contentLength = Number(req.headers['content-length']);
        if (Number.isFinite(contentLength) && contentLength > MAX_PHOTO_BYTES) {
          sendAndClose(res, 413, { result: photoFailureResult(requestTooLargeFailure()) });
          return;
        }
        const contentType = req.headers['content-type'];
        if (!normalizePhotoMime(contentType)) {
          sendAndClose(res, 415, { result: photoFailureResult(unsupportedPhotoFailure()) });
          return;
        }
        let buffer: Buffer;
        try {
          buffer = await readBuffer(req, MAX_PHOTO_BYTES);
        } catch (error) {
          if (error instanceof RequestTooLargeError) {
            sendAndClose(res, 413, { result: photoFailureResult(requestTooLargeFailure()) });
            return;
          }
          send(res, 400, { result: photoFailureResult(emptyFileFailure()) });
          return;
        }
        const { status, body } = await handlePhoto(buffer, contentType, {
          ocr: opts.photoOcr,
          timeoutMs: opts.photoTimeoutMs,
          tmpDir: opts.photoTmpDir,
          issuerKey: issuerKeyFrom(req.headers['x-plainpaper-issuer']),
        });
        send(res, status, body);
        return;
      }
      if (req.method === 'POST' && req.url === CASE_READ_ENDPOINT) {
        if (opts.photoEnabled !== true) {
          sendAndClose(res, 404, { error: 'not_found' });
          return;
        }
        const roleHeader = req.headers[CASE_ROLE_HEADER];
        const parsedRole = parseCaseRole(roleHeader);
        if (!parsedRole) {
          logEarlyCaseReject(null, 'invalid_role', opts.caseReadOptions?.log);
          const { status, body } = caseErrorResponse(invalidRoleError());
          sendAndClose(res, status, body);
          return;
        }
        const contentLength = Number(req.headers['content-length']);
        if (Number.isFinite(contentLength) && contentLength > MAX_PHOTO_BYTES) {
          logEarlyCaseReject(parsedRole, 'too_large', opts.caseReadOptions?.log);
          const { status, body } = caseErrorResponse(mapPhotoOcrError(requestTooLargeFailure()));
          sendAndClose(res, status, body);
          return;
        }
        const contentType = req.headers['content-type'];
        if (!normalizePhotoMime(contentType)) {
          logEarlyCaseReject(parsedRole, 'unsupported_type', opts.caseReadOptions?.log);
          const { status, body } = caseErrorResponse(mapPhotoOcrError(unsupportedPhotoFailure()));
          sendAndClose(res, status, body);
          return;
        }
        let buffer: Buffer;
        try {
          buffer = await readBuffer(req, MAX_PHOTO_BYTES);
        } catch (error) {
          if (error instanceof RequestTooLargeError) {
            logEarlyCaseReject(parsedRole, 'too_large', opts.caseReadOptions?.log);
            const { status, body } = caseErrorResponse(mapPhotoOcrError(requestTooLargeFailure()));
            sendAndClose(res, status, body);
            return;
          }
          logEarlyCaseReject(parsedRole, 'empty_file', opts.caseReadOptions?.log);
          const { status, body } = caseErrorResponse(mapPhotoOcrError(emptyFileFailure()));
          send(res, status, body);
          return;
        }
        const { status, body } = await handleCaseRead(buffer, contentType, roleHeader, {
          ...opts.caseReadOptions,
          ocr: opts.photoOcr,
          ocrTimeoutMs: opts.photoTimeoutMs,
          tmpDir: opts.photoTmpDir,
          limiter: caseLimiter,
        });
        send(res, status, body);
        return;
      }
      send(res, 404, { error: 'not_found' });
    } catch (error) {
      if (error instanceof MissingKeyError) {
        send(res, 503, { error: 'live_disabled' });
        return;
      }
      console.error(JSON.stringify({ event: 'error', name: error instanceof Error ? error.name : 'unknown' }));
      send(res, 500, { error: 'internal' });
    }
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  createLiveServer({ photoEnabled: process.env.VITE_PLAINPAPER_JUDGE_PHOTO === '1' }).listen(PORT, LIVE_HOST, () => {
    const live = Boolean(process.env.FIREWORKS_API_KEY);
    console.log(`Owly live proxy on http://${LIVE_HOST}:${PORT} — live reading ${live ? 'ON' : 'OFF (no FIREWORKS_API_KEY)'}, model=${DEFAULT_MODEL}`);
  });
}
