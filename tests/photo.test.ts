import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer, request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync } from 'node:fs';
import { chmod, mkdtemp, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';

import { toEnvelope } from '../app/src/lib/contract.ts';
import { getFixture } from '../app/src/lib/fixtures.ts';
import type { ExtractionResult } from '../app/src/lib/types.ts';
import { mapSpanToPhotoLines, sanitizePhotoLines } from '../app/src/lib/photo-geometry.ts';
import type { PhotoLine } from '../app/src/lib/photo-geometry.ts';
import { MAX_PHOTO_BYTES, readPhoto, releasePhoto, validatePhotoFile } from '../app/src/lib/photo.ts';
import {
  HelperTimeoutError,
  HelperUnavailableError,
  runHelperAsync,
  runHelperSync,
} from '../scripts/lib/intake-helper.ts';
import {
  MAX_PHOTO_PIXELS,
  inspectImageHeader,
  ocrPhotoBuffer,
} from '../scripts/lib/photo-ocr.ts';
import type { PhotoOcrSuccess } from '../scripts/lib/photo-ocr.ts';

const clean = getFixture('en-insurance-denial-clean')!;
assert.equal(clean.result.kind, 'card');
const cleanCard = clean.result.card;

function pngHeader(width = 1000, height = 1400): Buffer {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write('IHDR', 12, 'ascii');
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  b[24] = 8;
  b[25] = 2;
  return b;
}

function jpegHeader(width = 1000, height = 1400): Buffer {
  const b = Buffer.alloc(24);
  b[0] = 0xff;
  b[1] = 0xd8;
  b[2] = 0xff;
  b[3] = 0xc0;
  b.writeUInt16BE(17, 4);
  b[6] = 8;
  b.writeUInt16BE(height, 7);
  b.writeUInt16BE(width, 9);
  return b;
}

function linesFor(text: string): PhotoLine[] {
  let offset = 0;
  return text.split('\n').map((line, index) => {
    const start = offset;
    const end = start + line.length;
    offset = end + 1;
    return {
      start,
      end,
      rect: { x: 0.1, y: 0.08 + index * 0.1, width: 0.8, height: 0.05 },
    };
  });
}

const PNG_BASE64 = pngHeader(1000, 1400).toString('base64');
const UTF16_TEXT = 'SYNTHETIC 😀\nAPPEAL DEADLINE: January 14, 2027\nAmount: $412.00';

function mockOcr(text = UTF16_TEXT, lines = linesFor(text)): PhotoOcrSuccess {
  return {
    ok: true,
    text,
    width: 1000,
    height: 1400,
    lines,
    imageBase64: PNG_BASE64,
    mimeType: 'image/png',
    averageConfidence: 0.9,
  };
}

/* Pure header and geometry checks */

test('photo header: PNG and JPEG dimensions are read without decoding pixels', () => {
  assert.deepEqual(inspectImageHeader(pngHeader(1000, 1400)), { mime: 'image/png', width: 1000, height: 1400 });
  assert.deepEqual(inspectImageHeader(jpegHeader(1200, 900)), { mime: 'image/jpeg', width: 1200, height: 900 });
  assert.equal(inspectImageHeader(Buffer.from('GIF89a')), null);
  assert.equal(inspectImageHeader(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), null);
});

test('photo geometry: UTF-16 offsets stay exact after a non-BMP character', () => {
  const text = 'Hi 😀\nNext line';
  const lines = sanitizePhotoLines(text, [
    { start: 0, end: 5, rect: { x: 0, y: 0, width: 0.5, height: 0.1 } },
    { start: 6, end: 15, rect: { x: 0, y: 0.2, width: 0.6, height: 0.1 } },
  ]);
  assert.equal(lines.length, 2);
  assert.equal(text.slice(lines[0].start, lines[0].end), 'Hi 😀');
  assert.equal(text.slice(lines[1].start, lines[1].end), 'Next line');
  assert.equal(lines[1].start, lines[0].end + 1);
});

test('photo geometry: out-of-range and non-normalized boxes are dropped', () => {
  const text = 'one\ntwo';
  const lines = sanitizePhotoLines(text, [
    { start: 0, end: 3, rect: { x: 0.1, y: 0.1, width: 0.2, height: 0.1 } },
    { start: 4, end: 4, rect: { x: 0.1, y: 0.4, width: 0.2, height: 0.1 } },
    { start: 4, end: 7, rect: { x: 0.9, y: 0.5, width: 0.3, height: 0.1 } },
    { start: 4, end: 7, rect: { x: 0.1, y: 0.5, width: 0.2, height: 0.1 } },
  ]);
  assert.deepEqual(
    lines.map((l) => [l.start, l.end]),
    [
      [0, 3],
      [4, 7],
    ],
  );
  // An overlapping OCR line is ambiguous: keep checked text, draw no boxes.
  assert.deepEqual(
    sanitizePhotoLines(text, [
      { start: 0, end: 3, rect: { x: 0.1, y: 0.1, width: 0.2, height: 0.1 } },
      { start: 2, end: 4, rect: { x: 0.1, y: 0.3, width: 0.2, height: 0.1 } },
    ]),
    [],
  );
});

test('photo selection covers all UTF-16 lines and falls back for missing or conflicting geometry', () => {
  const text = '📬 appeal by\nJanuary 29';
  const split = text.indexOf('\n');
  const first = { start: 0, end: split, rect: { x: 0.1, y: 0.2, width: 0.5, height: 0.05 } };
  const second = { start: split + 1, end: text.length, rect: { ...first.rect, y: 0.4 } };
  const span = { start: 0, end: text.length, excerpt: text };
  assert.deepEqual(mapSpanToPhotoLines(span, [first, second], text)?.lines, [first, second]);
  assert.equal(mapSpanToPhotoLines(span, [first], text), null);
  assert.equal(mapSpanToPhotoLines(span, [first, { ...second, rect: first.rect }], text), null);
  assert.equal(mapSpanToPhotoLines(span, [first, { ...first, rect: second.rect }, second], text), null);
  assert.equal(mapSpanToPhotoLines({ ...span, start: 1 }, [first, second], text), null);
});

/* Client photo contract */

test('photo client: local rejects never call fetch', async () => {
  let fetchCalls = 0;
  const fetchImpl: typeof fetch = async () => {
    fetchCalls++;
    throw new Error('fetch must not be called');
  };
  const unsupported = { name: 'page.gif', type: 'image/gif', size: 10 } as File;
  const mismatched = { name: 'page.png', type: 'image/gif', size: 10 } as File;
  const empty = { name: 'page.png', type: 'image/png', size: 0 } as File;
  const huge = { name: 'page.jpg', type: 'image/jpeg', size: MAX_PHOTO_BYTES + 1 } as File;
  for (const file of [unsupported, mismatched, empty, huge]) {
    assert.ok(validatePhotoFile(file));
    const { result, photo } = await readPhoto(file, { fetchImpl });
    assert.equal(result.kind, 'failure');
    assert.equal(photo, undefined);
  }
  assert.equal(fetchCalls, 0);
});

test('photo client: reads the corrected still and preserves UTF-16 offsets and exact text', async () => {
  const text = UTF16_TEXT;
  const lines = linesFor(text);
  const card: ExtractionResult = {
    ...clean.result,
    source: { text, label: 'Your photo of a letter', language: 'en' },
    origin: { mode: 'live' },
  };
  let calledUrl = '';
  let calledInit: RequestInit | undefined;
  const fetchImpl: typeof fetch = async (url, init) => {
    calledUrl = String(url);
    calledInit = init;
    return new Response(
      JSON.stringify({
        result: card,
        photo: {
          image_base64: PNG_BASE64,
          mime_type: 'image/png',
          width: 1000,
          height: 1400,
          lines,
        },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  };
  const file = { name: 'page.png', type: 'image/png', size: 33 } as File;
  const steps: string[] = [];
  const read = await readPhoto(file, {
    fetchImpl,
    createObjectURL: () => 'blob:corrected-photo',
    onStep: (step) => steps.push(step),
  });
  assert.equal(calledUrl, '/api/photo');
  assert.equal(calledInit?.method, 'POST');
  assert.equal((calledInit?.headers as Record<string, string>)['content-type'], 'image/png');
  assert.equal(read.result.kind, 'card');
  assert.equal(read.result.source.text, text);
  assert.ok(read.photo);
  assert.equal(read.photo.imageUrl, 'blob:corrected-photo');
  assert.equal(read.photo.width, 1000);
  assert.equal(read.photo.height, 1400);
  assert.deepEqual(read.photo.lines, lines);
  assert.equal(text.slice(read.photo.lines[1].start, read.photo.lines[1].end), 'APPEAL DEADLINE: January 14, 2027');
  assert.equal(read.photo.lines[1].start, read.photo.lines[0].end + 1);

  assert.deepEqual(steps, ['reading', 'extracting', 'verifying', 'done']);
  const revoked: string[] = [];
  releasePhoto(read.photo, (url) => revoked.push(url));
  assert.deepEqual(revoked, ['blob:corrected-photo']);
});

test('photo client: malformed report, contact or refusal becomes a safe reading failure', async () => {
  const file = new File(['demo'], 'page.png', { type: 'image/png' });
  for (const malformed of [
    { ...clean.result, report: {} },
    { ...clean.result, checkedContact: { display: '(202) 555-0142', normalized: '+12025550142' } },
    { kind: 'failure', failure: 'unknown', message: 'oops', recovery: [], source: null },
  ]) {
    const { result, photo } = await readPhoto(file, { fetchImpl: async () => Response.json({ result: malformed }) });
    assert.equal(result.kind, 'failure');
    assert.equal(result.failure, 'needs_human_review');
    assert.match(result.message, /could not check/);
    assert.equal(photo, undefined);
  }
});

test('photo client: invalid photo geometry is dropped and bad image bytes omit the still', async () => {
  const text = 'one\ntwo';
  const card: ExtractionResult = {
    ...clean.result,
    source: { text, label: 'Your photo of a letter', language: 'en' },
  };
  const fetchImpl: typeof fetch = async () =>
    new Response(
      JSON.stringify({
        result: card,
        photo: {
          image_base64: PNG_BASE64,
          mime_type: 'image/png',
          width: 1000,
          height: 1400,
          lines: [{ start: 999, end: 1000, rect: { x: 0, y: 0, width: 0.5, height: 0.1 } }],
        },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  const file = { name: 'page.png', type: 'image/png', size: 33 } as File;
  const read = await readPhoto(file, { fetchImpl, createObjectURL: () => 'blob:valid' });
  assert.equal(read.result.kind, 'card');
  assert.ok(read.photo);
  assert.deepEqual(read.photo.lines, []);

  const badBytesFetch: typeof fetch = async () =>
    new Response(
      JSON.stringify({
        result: card,
        photo: {
          image_base64: Buffer.from('not a png').toString('base64'),
          mime_type: 'image/png',
          width: 1000,
          height: 1400,
          lines: [],
        },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  let created = 0;
  const noPhoto = await readPhoto(file, {
    fetchImpl: badBytesFetch,
    createObjectURL: () => {
      created++;
      return 'blob:should-not-exist';
    },
  });
  assert.equal(noPhoto.photo, undefined);
  assert.equal(created, 0);

  const malformedFetch: typeof fetch = async () =>
    new Response(
      JSON.stringify({
        result: { kind: 'card', card: cleanCard },
        photo: {
          image_base64: PNG_BASE64,
          mime_type: 'image/png',
          width: 1000,
          height: 1400,
          lines: [],
        },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  let malformedCreated = 0;
  const malformed = await readPhoto(file, {
    fetchImpl: malformedFetch,
    createObjectURL: () => {
      malformedCreated++;
      return 'blob:leaked';
    },
  });
  assert.equal(malformed.photo, undefined);
  assert.equal(malformedCreated, 0);
  assert.equal(malformed.result.kind, 'failure');
  if (malformed.result.kind === 'failure') assert.match(malformed.result.message, /could not check/);
});

test('photo client: server failure and live-disabled responses stay honest failures', async () => {
  const file = { name: 'page.png', type: 'image/png', size: 33 } as File;
  const rejected: typeof fetch = async () =>
    new Response(
      JSON.stringify({
        result: {
          kind: 'failure',
          failure: 'needs_better_scan',
          source: null,
          message: 'This image is too large to process safely.',
          recovery: ['Take a new photo at a lower resolution.'],
          origin: { mode: 'none' },
        },
      }),
      { status: 413, headers: { 'content-type': 'application/json' } },
    );
  const r1 = await readPhoto(file, { fetchImpl: rejected });
  assert.equal(r1.result.kind, 'failure');
  if (r1.result.kind === 'failure') assert.match(r1.result.message, /too large/);
  assert.equal(r1.photo, undefined);

  const disabled: typeof fetch = async () =>
    new Response(JSON.stringify({ error: 'live_disabled' }), {
      status: 503,
      headers: { 'content-type': 'application/json' },
    });
  const r2 = await readPhoto(file, { fetchImpl: disabled });
  assert.equal(r2.result.kind, 'failure');
  if (r2.result.kind === 'failure') assert.match(r2.result.message, /not switched on/);
  assert.equal(r2.photo, undefined);
});

/* Proxy + extraction with a stubbed upstream */

let upstreamCalls = 0;
let lastUpstreamBody = '';
const upstream = createServer((req, res) => {
  let body = '';
  req.on('data', (chunk) => (body += chunk));
  req.on('end', () => {
    if (body.includes('RED-TEAM SKEPTIC')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ id: 'chatcmpl-skeptic', model: 'stub-skeptic', choices: [{ message: { content: '{"findings":[]}' }, finish_reason: 'stop' }] }));
      return;
    }
    upstreamCalls++;
    lastUpstreamBody = body;
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify({
        id: 'chatcmpl-test-trace-identifier',
        model: 'stub-model',
        choices: [{ message: { content: JSON.stringify(cleanCard) }, finish_reason: 'stop' }],
        usage: { cost: 0.0001 },
      }),
    );
  });
});

let liveServer: typeof import('../scripts/live-server.ts');

before(async () => {
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', () => resolve()));
  process.env.FIREWORKS_BASE_URL = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
  process.env.FIREWORKS_API_KEY = 'test-key-not-real';
  liveServer = await import('../scripts/live-server.ts');
});

after(() => new Promise<void>((resolve) => upstream.close(() => resolve())));
beforeEach(() => {
  upstreamCalls = 0;
  lastUpstreamBody = '';
});

test('photo proxy: OCR text is validated unchanged, geometry is returned, and logs stay sanitized', async () => {
  const logs: string[] = [];
  const originalLog = console.log;
  console.log = (...args: unknown[]) => {
    logs.push(args.map(String).join(' '));
  };
  let response: Awaited<ReturnType<typeof liveServer.handlePhoto>>;
  try {
    response = await liveServer.handlePhoto(pngHeader(1000, 1400), 'image/png', {
      ocr: async () => mockOcr(),
    });
  } finally {
    console.log = originalLog;
  }

  assert.equal(response.status, 200);
  const body = response.body as {
    result: ExtractionResult;
    photo: { image_base64: string; mime_type: string; width: number; height: number; lines: PhotoLine[] };
  };
  assert.equal(body.result.kind, 'card');
  assert.equal(body.result.source.text, UTF16_TEXT);
  assert.equal(body.photo.mime_type, 'image/png');
  assert.equal(body.photo.width, 1000);
  assert.equal(body.photo.height, 1400);
  assert.deepEqual(body.photo.lines, linesFor(UTF16_TEXT));
  assert.equal(Buffer.from(body.photo.image_base64, 'base64')[0], 0x89);
  assert.equal(upstreamCalls, 1);
  assert.match(lastUpstreamBody, /SYNTHETIC/);
  assert.doesNotMatch(lastUpstreamBody, /image_base64|"lines"|"rect"|"photo"|iVBOR/);
  const envelope = toEnvelope(body.result);
  assert.doesNotMatch(JSON.stringify(envelope), /image_base64|"lines"|"rect"|"photo"|checkedContact/);

  const joined = logs.join('\n');
  const hash = createHash('sha256').update(UTF16_TEXT).digest('hex');
  assert.doesNotMatch(joined, /SYNTHETIC|January 14|412\.00/);
  assert.doesNotMatch(joined, /chatcmpl-test-trace-identifier/);
  assert.doesNotMatch(joined, new RegExp(hash));
  assert.doesNotMatch(joined, /sha256|trace_id|image_base64/);
});

test('photo proxy: blank, timeout, unreadable, unsupported, and oversized inputs never call upstream', async () => {
  const cases = [
    {
      name: 'blank',
      buffer: pngHeader(),
      contentType: 'image/png',
      opts: { ocr: async () => mockOcr('', []) },
      status: 200,
      message: /No text was detected/,
    },
    {
      name: 'timeout',
      buffer: pngHeader(),
      contentType: 'image/png',
      opts: { timeoutMs: 20, ocr: async () => new Promise<never>(() => {}) },
      status: 200,
      message: /took too long/,
    },
    {
      name: 'unreadable',
      buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      contentType: 'image/png',
      opts: { ocr: async () => mockOcr() },
      status: 200,
      message: /could not be opened/,
    },
    {
      name: 'unsupported',
      buffer: Buffer.from('GIF89a'),
      contentType: 'image/gif',
      opts: { ocr: async () => mockOcr() },
      status: 415,
      message: /isn’t a JPEG or PNG/,
    },
    {
      name: 'oversized pixels',
      buffer: pngHeader(5000, 5000),
      contentType: 'image/png',
      opts: { ocr: async () => mockOcr() },
      status: 413,
      message: /too large to process safely/,
    },
    {
      name: 'oversized request',
      buffer: Buffer.alloc(MAX_PHOTO_BYTES + 1),
      contentType: 'image/png',
      opts: { ocr: async () => mockOcr() },
      status: 413,
      message: /larger than 10 MB/,
    },
    {
      name: 'ocr text too long',
      buffer: pngHeader(),
      contentType: 'image/png',
      opts: { ocr: async () => mockOcr('A'.repeat(20001)) },
      status: 200,
      message: /longer than 20,000 characters/,
    },
  ] as const;

  for (const c of cases) {
    upstreamCalls = 0;
    const response = await liveServer.handlePhoto(c.buffer, c.contentType, c.opts);
    assert.equal(response.status, c.status, c.name);
    const body = response.body as { result: ExtractionResult };
    assert.equal(body.result.kind, 'failure', c.name);
    if (body.result.kind === 'failure') {
      assert.match(body.result.message, c.message, c.name);
      assert.ok(body.result.recovery.length > 0, c.name);
    }
    assert.equal(upstreamCalls, 0, c.name);
  }
  assert.ok(MAX_PHOTO_PIXELS > 1000 * 1400);
});

test('photo proxy: no key returns 503 before OCR or upstream', async () => {
  const key = process.env.FIREWORKS_API_KEY;
  delete process.env.FIREWORKS_API_KEY;
  let ocrCalls = 0;
  try {
    const response = await liveServer.handlePhoto(pngHeader(), 'image/png', {
      ocr: async () => {
        ocrCalls++;
        return mockOcr();
      },
    });
    assert.equal(response.status, 503);
    assert.equal(ocrCalls, 0);
    assert.equal(upstreamCalls, 0);
  } finally {
    process.env.FIREWORKS_API_KEY = key;
  }
});

test('photo route: disabled by default, without changing text proxy health', async () => {
  let ocrCalls = 0;
  const server = liveServer.createLiveServer({ photoOcr: async () => {
    ocrCalls++;
    return mockOcr();
  } });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    assert.equal((await fetch(`${base}/api/health`)).status, 200);
    const response = await fetch(`${base}/api/photo`, {
      method: 'POST', headers: { 'content-type': 'image/png' }, body: pngHeader(),
    });
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: 'not_found' });
    assert.equal(ocrCalls, 0);
    assert.equal(upstreamCalls, 0);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test('photo route: loopback server accepts a valid photo and rejects unsupported/oversized requests without upstream', async () => {
  let ocrCalls = 0;
  const server = liveServer.createLiveServer({
    photoEnabled: true,
    photoOcr: async () => {
      ocrCalls++;
      return mockOcr();
    },
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const port = (server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;
  try {
    assert.equal(server.address() && (server.address() as AddressInfo).address, '127.0.0.1');
    assert.equal(liveServer.LIVE_HOST, '127.0.0.1');

    const valid = await fetch(`${base}/api/photo`, {
      method: 'POST',
      headers: { 'content-type': 'image/png' },
      body: pngHeader(1000, 1400),
    });
    assert.equal(valid.status, 200);
    assert.equal(valid.headers.get('access-control-allow-origin'), null);
    const validBody = (await valid.json()) as { result: ExtractionResult; photo?: unknown };
    assert.equal(validBody.result.kind, 'card');
    assert.ok(validBody.photo);
    assert.equal(ocrCalls, 1);
    assert.equal(upstreamCalls, 1);

    ocrCalls = 0;
    upstreamCalls = 0;
    const unsupported = await fetch(`${base}/api/photo`, {
      method: 'POST',
      headers: { 'content-type': 'image/gif' },
      body: Buffer.from('GIF89a'),
    });
    assert.equal(unsupported.status, 415);
    const unsupportedBody = (await unsupported.json()) as { result: ExtractionResult };
    assert.equal(unsupportedBody.result.kind, 'failure');
    assert.equal(ocrCalls, 0);
    assert.equal(upstreamCalls, 0);

    const oversized = await new Promise<{ status: number; body: string }>((resolve, reject) => {
      const req = httpRequest(
        `${base}/api/photo`,
        {
          method: 'POST',
          headers: {
            'content-type': 'image/png',
            'content-length': String(MAX_PHOTO_BYTES + 1),
          },
        },
        (res) => {
          let body = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => (body += chunk));
          res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
        },
      );
      req.on('error', reject);
      req.end(Buffer.from('x'));
    });
    assert.equal(oversized.status, 413);
    const oversizedBody = JSON.parse(oversized.body) as { result: ExtractionResult };
    assert.equal(oversizedBody.result.kind, 'failure');
    assert.equal(ocrCalls, 0);
    assert.equal(upstreamCalls, 0);

    const oversizedUnsupported = await new Promise<{ status: number; connection: string | null; body: string }>(
      (resolve, reject) => {
        const req = httpRequest(
          `${base}/api/photo`,
          {
            method: 'POST',
            headers: {
              'content-type': 'image/gif',
              'content-length': String(MAX_PHOTO_BYTES + 1),
            },
          },
          (res) => {
            let body = '';
            res.setEncoding('utf8');
            res.on('data', (chunk) => (body += chunk));
            res.on('end', () => resolve({ status: res.statusCode ?? 0, connection: res.headers.connection ?? null, body }));
          },
        );
        req.on('error', reject);
        req.end(Buffer.from('x'));
      },
    );
    assert.equal(oversizedUnsupported.status, 413);
    assert.equal(oversizedUnsupported.connection, 'close');
    assert.equal(JSON.parse(oversizedUnsupported.body).result.kind, 'failure');
    assert.equal(ocrCalls, 0);
    assert.equal(upstreamCalls, 0);

    const streamingOversized = await new Promise<{ status: number; body: string }>((resolve, reject) => {
      const req = httpRequest(
        `${base}/api/photo`,
        {
          method: 'POST',
          headers: {
            'content-type': 'image/png',
            'content-length': String(MAX_PHOTO_BYTES + 1),
          },
        },
        (res) => {
          let body = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => (body += chunk));
          res.on('end', () => {
            req.destroy();
            resolve({ status: res.statusCode ?? 0, body });
          });
        },
      );
      req.on('error', reject);
      // Keep the upload open: the server must still deliver the 413 JSON.
      req.write(Buffer.from('x'));
    });
    assert.equal(streamingOversized.status, 413);
    assert.equal(JSON.parse(streamingOversized.body).result.kind, 'failure');
    assert.equal(ocrCalls, 0);
    assert.equal(upstreamCalls, 0);

    const chunkedOversized = await new Promise<{ status: number; body: string }>((resolve, reject) => {
      const req = httpRequest(
        `${base}/api/photo`,
        {
          method: 'POST',
          headers: {
            'content-type': 'image/png',
            'transfer-encoding': 'chunked',
          },
        },
        (res) => {
          let body = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => (body += chunk));
          res.on('end', () => {
            req.destroy();
            resolve({ status: res.statusCode ?? 0, body });
          });
        },
      );
      req.on('error', reject);
      const chunk = Buffer.alloc(1024 * 1024, 0x89);
      for (let sent = 0; sent < MAX_PHOTO_BYTES; sent += chunk.length) {
        req.write(chunk.subarray(0, Math.min(chunk.length, MAX_PHOTO_BYTES - sent)));
      }
      // Cross the limit by one byte, not a queued megabyte racing the server's
      // response and connection close. Leave the upload open as before.
      req.write('x');
    });
    assert.equal(chunkedOversized.status, 413);
    assert.equal(JSON.parse(chunkedOversized.body).result.kind, 'failure');
    assert.equal(ocrCalls, 0);
    assert.equal(upstreamCalls, 0);

    const extractOversized = await new Promise<{ status: number; connection: string | null }>((resolve, reject) => {
      const req = httpRequest(
        `${base}/api/extract`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'content-length': String(20000 * 4 + 1025),
          },
        },
        (res) => {
          res.resume();
          res.on('end', () => resolve({ status: res.statusCode ?? 0, connection: res.headers.connection ?? null }));
        },
      );
      req.on('error', reject);
      req.end(Buffer.from('x'));
    });
    assert.equal(extractOversized.status, 413);
    assert.equal(extractOversized.connection, 'close');
    assert.equal(upstreamCalls, 0);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

/* Cleanup and macOS Vision integration */

async function writeExecutable(path: string, body: string): Promise<void> {
  await writeFile(path, body);
  await chmod(path, 0o755);
}

async function writeFakeHelper(path: string, text: string): Promise<void> {
  const payload = JSON.stringify({ ok: true, text });
  await writeExecutable(path, `#!/usr/bin/env node\nprocess.stdout.write(${JSON.stringify(payload)});\n`);
}

async function makeFakeSwiftc(
  dir: string,
  opts: {
    text?: string;
    buildDelayMs?: number;
    runDelayMs?: number;
    sleepOnly?: boolean;
    failAfterWrite?: boolean;
    counterPath?: string;
  } = {},
): Promise<string> {
  const path = join(dir, `fake-swiftc-${Math.random().toString(36).slice(2)}.mjs`);
  if (opts.sleepOnly) {
    await writeExecutable(path, '#!/usr/bin/env node\nsetTimeout(() => {}, 10000);\n');
    return path;
  }
  if (opts.failAfterWrite) {
    const script = [
      '#!/usr/bin/env node',
      "import { writeFileSync } from 'node:fs';",
      "const out = process.argv[process.argv.indexOf('-o') + 1];",
      "writeFileSync(out, 'partial');",
      'process.exit(1);',
    ].join('\n');
    await writeExecutable(path, script);
    return path;
  }
  const payload = JSON.stringify({ ok: true, text: opts.text ?? 'compiled' });
  const buildDelayMs = opts.buildDelayMs ?? 20;
  const runDelayMs = opts.runDelayMs ?? 0;
  const counterLine = opts.counterPath
    ? `appendFileSync(${JSON.stringify(opts.counterPath)}, 'x\\n');`
    : '';
  const script = [
    '#!/usr/bin/env node',
    "import { appendFileSync, writeFileSync, chmodSync } from 'node:fs';",
    counterLine,
    "const out = process.argv[process.argv.indexOf('-o') + 1];",
    `const payload = ${JSON.stringify(payload)};`,
    `const helper = ['#!/usr/bin/env node', 'setTimeout(() => process.stdout.write(' + JSON.stringify(payload) + '), ${runDelayMs});'].join('\\n');`,
    `setTimeout(() => { writeFileSync(out, helper); chmodSync(out, 0o755); }, ${buildDelayMs});`,
  ]
    .filter(Boolean)
    .join('\n');
  await writeExecutable(path, script);
  return path;
}

test('intake helper: missing binary compiles asynchronously and OCR timeout starts after build', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pp-helper-cold-'));
  try {
    const bin = join(dir, 'helper');
    const sourcePath = join(dir, 'main.swift');
    await writeFile(sourcePath, '// synthetic helper source\n');
    const swiftc = await makeFakeSwiftc(dir, { text: 'cold-start', buildDelayMs: 700, runDelayMs: 0 });
    let sawBinaryDuringBuild = false;
    const timer = setTimeout(() => {
      sawBinaryDuringBuild = existsSync(bin);
    }, 20);
    const reply = await runHelperAsync(['photo', 'x'], {
      timeoutMs: 500,
      bin,
      sourcePath,
      swiftc,
      buildTimeoutMs: 3000,
    });
    clearTimeout(timer);
    assert.equal(sawBinaryDuringBuild, false);
    assert.equal(reply.ok, true);
    assert.equal(reply.text, 'cold-start');
    assert.equal(existsSync(bin), true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('intake helper: fresh build warms the helper once before the first OCR call', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pp-helper-warm-'));
  try {
    const bin = join(dir, 'helper');
    const sourcePath = join(dir, 'main.swift');
    const invocations = join(dir, 'invocations.txt');
    await writeFile(sourcePath, '// synthetic helper source\n');
    const helperSource = [
      '#!/usr/bin/env node',
      "import { appendFileSync } from 'node:fs';",
      `appendFileSync(${JSON.stringify(invocations)}, process.argv.slice(2).join(' ') + '\\n');`,
      'process.stdout.write(JSON.stringify({ ok: true, text: "warmed" }));',
    ].join('\n');
    const swiftc = join(dir, 'fake-swiftc.mjs');
    await writeExecutable(
      swiftc,
      [
        '#!/usr/bin/env node',
        "import { writeFileSync, chmodSync } from 'node:fs';",
        "const out = process.argv[process.argv.indexOf('-o') + 1];",
        `writeFileSync(out, ${JSON.stringify(helperSource)});`,
        'chmodSync(out, 0o755);',
      ].join('\n'),
    );
    const reply = await runHelperAsync(['photo', 'real.png'], {
      timeoutMs: 2000,
      bin,
      sourcePath,
      swiftc,
      buildTimeoutMs: 3000,
    });
    assert.equal(reply.ok, true);
    assert.equal(reply.text, 'warmed');
    const calls = (await readFile(invocations, 'utf8')).trim().split('\n');
    assert.equal(calls.length, 2);
    assert.match(calls[0], /^photo .*warmup\.png$/);
    assert.equal(calls[1], 'photo real.png');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('intake helper: warm-up is bounded by the build timeout', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pp-helper-warm-timeout-'));
  try {
    const bin = join(dir, 'helper');
    const sourcePath = join(dir, 'main.swift');
    const marker = join(dir, 'warmup-started.txt');
    await writeFile(sourcePath, '// synthetic helper source\n');
    const helperSource = [
      '#!/usr/bin/env node',
      "import { writeFileSync } from 'node:fs';",
      `writeFileSync(${JSON.stringify(marker)}, 'started');`,
      'setTimeout(() => {}, 5000);',
    ].join('\n');
    const swiftc = join(dir, 'fake-swiftc.mjs');
    await writeExecutable(
      swiftc,
      [
        '#!/usr/bin/env node',
        "import { writeFileSync, chmodSync } from 'node:fs';",
        "const out = process.argv[process.argv.indexOf('-o') + 1];",
        `writeFileSync(out, ${JSON.stringify(helperSource)});`,
        'chmodSync(out, 0o755);',
      ].join('\n'),
    );
    const warmupDirsBefore = (await readdir(tmpdir())).filter((name) => name.startsWith('plainpaper-helper-warmup-'));
    await assert.rejects(
      () =>
        runHelperAsync(['photo', 'x'], {
          timeoutMs: 2000,
          bin,
          sourcePath,
          swiftc,
          buildTimeoutMs: 1200,
        }),
      (error: unknown) => error instanceof HelperUnavailableError && error.reason === 'build_timeout',
    );
    assert.equal(existsSync(marker), true, 'warm-up did not start');
    const warmupDirsAfter = (await readdir(tmpdir())).filter((name) => name.startsWith('plainpaper-helper-warmup-'));
    assert.deepEqual(
      warmupDirsAfter.filter((name) => !warmupDirsBefore.includes(name)),
      [],
      'warm-up temporary directory was not cleaned up',
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('intake helper: a fresh prebuilt binary is warmed once before OCR', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pp-helper-prewarmed-'));
  try {
    const bin = join(dir, 'helper');
    const sourcePath = join(dir, 'main.swift');
    const invocations = join(dir, 'invocations.txt');
    const helperSource = [
      '#!/usr/bin/env node',
      "import { appendFileSync } from 'node:fs';",
      `appendFileSync(${JSON.stringify(invocations)}, process.argv.slice(2).join(' ') + '\\n');`,
      'process.stdout.write(JSON.stringify({ ok: true, text: "prebuilt" }));',
    ].join('\n');
    await writeExecutable(bin, helperSource);
    await writeFile(sourcePath, '// synthetic helper source\n');
    const old = new Date(Date.now() - 10_000);
    await utimes(sourcePath, old, old);
    const reply = await runHelperAsync(['photo', 'real.png'], {
      timeoutMs: 2000,
      bin,
      sourcePath,
      swiftc: join(dir, 'must-not-run'),
      buildTimeoutMs: 2000,
    });
    assert.equal(reply.ok, true);
    assert.equal(reply.text, 'prebuilt');
    const calls = (await readFile(invocations, 'utf8')).trim().split('\n');
    assert.equal(calls.length, 2);
    assert.match(calls[0], /^photo .*warmup\.png$/);
    assert.equal(calls[1], 'photo real.png');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('intake helper: stale binary is rebuilt before OCR', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pp-helper-stale-'));
  try {
    const bin = join(dir, 'helper');
    const sourcePath = join(dir, 'main.swift');
    await writeFakeHelper(bin, 'stale');
    await writeFile(sourcePath, '// synthetic helper source\n');
    const old = new Date(Date.now() - 10_000);
    await utimes(bin, old, old);
    const swiftc = await makeFakeSwiftc(dir, { text: 'rebuilt', buildDelayMs: 10 });
    const reply = await runHelperAsync(['photo', 'x'], {
      timeoutMs: 2000,
      bin,
      sourcePath,
      swiftc,
      buildTimeoutMs: 2000,
    });
    assert.equal(reply.ok, true);
    assert.equal(reply.text, 'rebuilt');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('intake helper: fresh binary skips compilation', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pp-helper-fresh-'));
  try {
    const bin = join(dir, 'helper');
    const sourcePath = join(dir, 'main.swift');
    await writeFakeHelper(bin, 'fresh');
    await writeFile(sourcePath, '// synthetic helper source\n');
    const old = new Date(Date.now() - 10_000);
    await utimes(sourcePath, old, old);
    const reply = await runHelperAsync(['photo', 'x'], {
      timeoutMs: 2000,
      bin,
      sourcePath,
      swiftc: join(dir, 'must-not-run'),
      buildTimeoutMs: 2000,
    });
    assert.equal(reply.ok, true);
    assert.equal(reply.text, 'fresh');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('intake helper: concurrent cold starts share one build', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pp-helper-coalesce-'));
  try {
    const bin = join(dir, 'helper');
    const sourcePath = join(dir, 'main.swift');
    const counterPath = join(dir, 'builds.txt');
    await writeFile(sourcePath, '// synthetic helper source\n');
    const swiftc = await makeFakeSwiftc(dir, { text: 'shared', buildDelayMs: 200, counterPath });
    const opts = { timeoutMs: 2000, bin, sourcePath, swiftc, buildTimeoutMs: 2000 };
    const [a, b] = await Promise.all([
      runHelperAsync(['photo', 'a'], opts),
      runHelperAsync(['photo', 'b'], opts),
    ]);
    assert.equal(a.ok, true);
    assert.equal(a.text, 'shared');
    assert.equal(b.ok, true);
    assert.equal(b.text, 'shared');
    const builds = (await readFile(counterPath, 'utf8')).trim().split('\n').filter(Boolean);
    assert.equal(builds.length, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('intake helper: non-zero compile exit fails safely and removes the partial temp output', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pp-helper-build-failed-'));
  try {
    const bin = join(dir, 'helper');
    const sourcePath = join(dir, 'main.swift');
    await writeFile(sourcePath, '// synthetic helper source\n');
    const swiftc = await makeFakeSwiftc(dir, { failAfterWrite: true });
    await assert.rejects(
      () =>
        runHelperAsync(['photo', 'x'], {
          timeoutMs: 2000,
          bin,
          sourcePath,
          swiftc,
          buildTimeoutMs: 2000,
        }),
      (error: unknown) => error instanceof HelperUnavailableError && error.reason === 'build_failed',
    );
    assert.equal(existsSync(bin), false);
    const leftovers = (await readdir(dir)).filter((name) => name.endsWith('.tmp'));
    assert.deepEqual(leftovers, []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('intake helper: build timeout kills compiler child processes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pp-helper-orphan-'));
  try {
    const bin = join(dir, 'helper');
    const sourcePath = join(dir, 'main.swift');
    const markerPath = join(dir, 'child-survived.txt');
    const spawnedPath = join(dir, 'child-spawned.txt');
    const childScript = join(dir, 'child.mjs');
    await writeFile(sourcePath, '// synthetic helper source\n');
    await writeExecutable(
      childScript,
      [
        '#!/usr/bin/env node',
        "import { writeFileSync } from 'node:fs';",
        `setTimeout(() => writeFileSync(${JSON.stringify(markerPath)}, 'alive'), 3000);`,
      ].join('\n'),
    );
    const swiftc = join(dir, 'spawn-swiftc.mjs');
    await writeExecutable(
      swiftc,
      [
        '#!/usr/bin/env node',
        "import { spawn } from 'node:child_process';",
        "import { writeFileSync } from 'node:fs';",
        `spawn(process.execPath, [${JSON.stringify(childScript)}], { stdio: 'ignore' });`,
        `writeFileSync(${JSON.stringify(spawnedPath)}, 'spawned');`,
        'setTimeout(() => {}, 10000);',
      ].join('\n'),
    );
    await assert.rejects(
      () =>
        runHelperAsync(['photo', 'x'], {
          timeoutMs: 2000,
          bin,
          sourcePath,
          swiftc,
          buildTimeoutMs: 1500,
        }),
      (error: unknown) => error instanceof HelperUnavailableError && error.reason === 'build_timeout',
    );
    assert.equal(existsSync(spawnedPath), true, 'fake compiler did not spawn its child');
    await new Promise((resolve) => setTimeout(resolve, 3200));
    assert.equal(existsSync(markerPath), false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('intake helper: helper build timeout is bounded and reported as tool_unavailable', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pp-helper-build-timeout-'));
  try {
    const bin = join(dir, 'helper');
    const sourcePath = join(dir, 'main.swift');
    await writeFile(sourcePath, '// synthetic helper source\n');
    const swiftc = await makeFakeSwiftc(dir, { sleepOnly: true });
    const started = Date.now();
    let timerFired = false;
    const timer = setTimeout(() => {
      timerFired = true;
    }, 10);
    await assert.rejects(
      () =>
        runHelperAsync(['photo', 'x'], {
          timeoutMs: 2000,
          bin,
          sourcePath,
          swiftc,
          buildTimeoutMs: 60,
        }),
      (error: unknown) => error instanceof HelperUnavailableError && error.reason === 'build_timeout',
    );
    clearTimeout(timer);
    assert.equal(timerFired, true);
    assert.ok(Date.now() - started < 2000);
    assert.equal(existsSync(bin), false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('intake helper: a slow child process is killed on timeout', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pp-helper-timeout-'));
  try {
    const script = join(dir, 'slow-helper.mjs');
    await writeFile(script, 'setTimeout(() => {}, 10000);\n');
    const started = Date.now();
    await assert.rejects(
      () => runHelperAsync([script], { timeoutMs: 60, bin: process.execPath }),
      (error: unknown) => error instanceof HelperTimeoutError,
    );
    assert.ok(Date.now() - started < 2000);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('photo cleanup: temporary OCR input is removed on timeout', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pp-photo-timeout-'));
  try {
    const result = await ocrPhotoBuffer(pngHeader(10, 10), 'image/png', {
      tmpDir: root,
      timeoutMs: 20,
      helper: async () => new Promise<never>(() => {}),
    });
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.code, 'ocr_timeout');
    assert.deepEqual(await readdir(root), []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('photo cleanup: build timeout maps to tool_unavailable and leaves no temporary input', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pp-photo-build-timeout-'));
  try {
    const result = await ocrPhotoBuffer(pngHeader(10, 10), 'image/png', {
      tmpDir: root,
      timeoutMs: 1000,
      helper: async () => {
        throw new HelperUnavailableError('build_timeout');
      },
    });
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.code, 'tool_unavailable');
      assert.match(result.message, /could not start in time/);
      assert.ok(result.recovery.length > 0);
    }
    assert.deepEqual(await readdir(root), []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('photo OCR: helper build timeout returns tool_unavailable before creating temp input', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pp-photo-helper-build-'));
  const tmpRoot = await mkdtemp(join(tmpdir(), 'pp-photo-helper-build-tmp-'));
  try {
    const bin = join(dir, 'helper');
    const sourcePath = join(dir, 'main.swift');
    await writeFile(sourcePath, '// synthetic helper source\n');
    const swiftc = await makeFakeSwiftc(dir, { sleepOnly: true });
    const result = await ocrPhotoBuffer(pngHeader(10, 10), 'image/png', {
      tmpDir: tmpRoot,
      timeoutMs: 1000,
      helperBuild: { bin, sourcePath, swiftc, buildTimeoutMs: 60 },
    });
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.code, 'tool_unavailable');
      assert.match(result.message, /could not start in time/);
      assert.ok(result.recovery.length > 0);
    }
    assert.equal(existsSync(bin), false);
    assert.deepEqual(await readdir(tmpRoot), []);
  } finally {
    await rm(dir, { recursive: true, force: true });
    await rm(tmpRoot, { recursive: true, force: true });
  }
});

test(
  'macOS Vision: valid JPEG/PNG and EXIF-rotated photos keep corrected preview geometry and blank stays empty',
  { skip: process.platform !== 'darwin' },
  async () => {
    const fixtures = await mkdtemp(join(tmpdir(), 'pp-photo-fixtures-'));
    const tmpRoot = await mkdtemp(join(tmpdir(), 'pp-photo-ocr-'));
    try {
      const made = runHelperSync(['make-photo-test-fixtures', fixtures]);
      assert.equal(made.ok, true);
      assert.equal(typeof made.png, 'string');
      assert.equal(typeof made.jpg, 'string');
      assert.equal(typeof made.rotated, 'string');
      assert.equal(typeof made.blank, 'string');

      const pngBuffer = await readFile(made.png!);
      const jpgBuffer = await readFile(made.jpg!);
      const rotatedBuffer = await readFile(made.rotated!);
      const blankBuffer = await readFile(made.blank!);

      const png = await ocrPhotoBuffer(pngBuffer, 'image/png', { tmpDir: tmpRoot });
      assert.equal(png.ok, true);
      if (!png.ok) return;
      assert.match(png.text, /January 14, 2027/);
      assert.equal(png.width, 1000);
      assert.equal(png.height, 1400);
      assert.ok(png.lines.length > 0);
      for (const line of png.lines) {
        assert.ok(line.start >= 0 && line.end >= line.start && line.end <= png.text.length);
        assert.ok(line.rect.x >= 0 && line.rect.y >= 0);
        assert.ok(line.rect.x + line.rect.width <= 1.000001);
        assert.ok(line.rect.y + line.rect.height <= 1.000001);
      }
      const preview = Buffer.from(png.imageBase64, 'base64');
      assert.deepEqual(inspectImageHeader(preview), { mime: 'image/png', width: 1000, height: 1400 });

      const jpg = await ocrPhotoBuffer(jpgBuffer, 'image/jpeg', { tmpDir: tmpRoot });
      assert.equal(jpg.ok, true);
      if (!jpg.ok) return;
      assert.match(jpg.text, /January 14, 2027/);
      assert.equal(jpg.width, 1000);
      assert.equal(jpg.height, 1400);

      const rotated = await ocrPhotoBuffer(rotatedBuffer, 'image/jpeg', { tmpDir: tmpRoot });
      assert.equal(rotated.ok, true);
      if (!rotated.ok) return;
      assert.match(rotated.text, /January 14, 2027/);
      assert.equal(rotated.width, 1000);
      assert.equal(rotated.height, 1400);
      const rotatedPreview = Buffer.from(rotated.imageBase64, 'base64');
      assert.deepEqual(inspectImageHeader(rotatedPreview), { mime: 'image/png', width: 1000, height: 1400 });
      const previewOcr = await ocrPhotoBuffer(rotatedPreview, 'image/png', { tmpDir: tmpRoot });
      assert.equal(previewOcr.ok, true);
      if (previewOcr.ok) assert.match(previewOcr.text, /January 14, 2027/);

      upstreamCalls = 0;
      const full = await liveServer.handlePhoto(pngBuffer, 'image/png', { tmpDir: tmpRoot });
      assert.equal(full.status, 200);
      const fullBody = full.body as { result: ExtractionResult; photo?: { width: number; height: number } };
      assert.equal(fullBody.result.kind, 'card');
      assert.equal(fullBody.photo?.width, 1000);
      assert.equal(fullBody.photo?.height, 1400);
      assert.equal(upstreamCalls, 1);

      upstreamCalls = 0;
      const blank = await liveServer.handlePhoto(blankBuffer, 'image/png', { tmpDir: tmpRoot });
      assert.equal(blank.status, 200);
      const blankBody = blank.body as { result: ExtractionResult };
      assert.equal(blankBody.result.kind, 'failure');
      if (blankBody.result.kind === 'failure') assert.match(blankBody.result.message, /No text was detected/);
      assert.equal(upstreamCalls, 0);

      assert.deepEqual(await readdir(tmpRoot), []);
    } finally {
      await rm(fixtures, { recursive: true, force: true });
      await rm(tmpRoot, { recursive: true, force: true });
    }
  },
);
