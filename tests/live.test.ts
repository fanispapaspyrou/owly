import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';

import { getFixture } from '../app/src/lib/fixtures.ts';
import { findEvidence, validateCard } from '../app/src/lib/verify.ts';

const clean = getFixture('en-insurance-denial-clean')!;

/* Evidence normalization (#2) */

test('evidence: multi-line quote joined with spaces verifies and maps to exact source', () => {
  const status = findEvidence(clean.source, 'Sincerely, R. Alvarez Claims Adjuster, Meridian Benefit Insurance Co.');
  assert.equal(status.kind, 'verified');
  if (status.kind !== 'verified') return;
  assert.equal(clean.source.text.slice(status.span.start, status.span.end), status.span.excerpt);
  assert.match(status.span.excerpt, /Sincerely,\nR\. Alvarez\nClaims Adjuster/);
});

test('evidence: curly quotes and different words are handled correctly', () => {
  assert.equal(findEvidence(clean.source, 'Do not send payment. The amount shown above').kind, 'verified');
  assert.equal(findEvidence(clean.source, 'Sincerely, R. Alvarez Senior Claims Adjuster').kind, 'unverified');
  assert.equal(findEvidence(clean.source, 'appeal').kind, 'verified'); // exact substring still allowed
  assert.equal(findEvidence(clean.source, 'a  p').kind, 'unverified'); // too short for fuzzy match
});

test('evidence: committed live response is accepted by current validators', () => {
  const receipt = JSON.parse(readFileSync(new URL('../evaluation/nexus/fireworks-receipt.json', import.meta.url), 'utf8'));
  const card = JSON.parse(receipt.response_text);
  const report = validateCard(card, clean.source, { today: new Date('2026-12-15T12:00:00Z') });
  assert.deepEqual(report.issues.filter((i) => i.severity === 'error'), []);
});

/* Live client against a stub upstream: retry and failure paths (#2, #22) */

let replies: { status: number; body: unknown }[] = [];
let calls = 0;
let skepticCalls = 0;
type Reply = { status: number; body: unknown };
const skepticDefault: Reply = {
  status: 200,
  body: { id: 'chatcmpl-skeptic', model: 'stub-skeptic', choices: [{ message: { content: '{"findings":[]}' }, finish_reason: 'stop' }], usage: { cost: 0.00002 } },
};
let skepticReplies: (Reply | 'hang')[] = [];
const server = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    // The Red-Team Skeptic runs in parallel; answer it from its own queue so
    // extractor call counts stay exact.
    if (body.includes('RED-TEAM SKEPTIC')) {
      skepticCalls++;
      const reply = skepticReplies.shift() ?? skepticDefault;
      if (reply === 'hang') return;
      res.writeHead(reply.status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(reply.body));
      return;
    }
    calls++;
    const reply = replies.shift() ?? { status: 500, body: { error: 'no reply queued' } };
    res.writeHead(reply.status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(reply.body));
  });
});
let live: typeof import('../scripts/lib/live.ts');

before(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  process.env.FIREWORKS_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.FIREWORKS_API_KEY = 'test-key-not-real';
  live = await import('../scripts/lib/live.ts');
});
after(() => server.close());

const goodCard = JSON.parse(
  JSON.parse(readFileSync(new URL('../evaluation/nexus/fireworks-receipt.json', import.meta.url), 'utf8')).response_text,
);
const chat = (content: string, finish = 'stop') => ({
  status: 200,
  body: { id: 'chatcmpl-test', model: 'stub-model', choices: [{ message: { content }, finish_reason: finish }], usage: { cost: 0.0001 } },
});

test('live: valid first response needs no retry', async () => {
  calls = 0;
  replies = [chat(JSON.stringify(goodCard))];
  const r = await live.extractLive(clean.source, { today: new Date('2026-12-15T12:00:00Z') });
  assert.equal(r.ok, true);
  assert.equal(calls, 1);
  assert.equal(r.report?.accepted, true);
  assert.equal(r.attempts[0].routed_model, 'stub-model');
});

test('live: malformed first response gets exactly one repair retry', async () => {
  calls = 0;
  replies = [chat('Sure! Here is the card: {oops', 'length'), chat(JSON.stringify(goodCard))];
  const r = await live.extractLive(clean.source);
  assert.equal(r.ok, true);
  assert.equal(calls, 2);
  assert.equal(r.attempts[0].outcome, 'truncated');
});

test('live: two bad responses become a safe failure, never a card', async () => {
  calls = 0;
  replies = [chat(''), chat('{"urgency":"now"}')];
  const r = await live.extractLive(clean.source);
  assert.equal(r.ok, false);
  assert.equal(r.card, null);
  assert.equal(calls, 2);
  assert.ok(r.failure_message);
});

test('live: HTTP error is not retried and fails safely', async () => {
  calls = 0;
  replies = [{ status: 404, body: { error: 'Model not found' } }];
  const r = await live.extractLive(clean.source);
  assert.equal(r.ok, false);
  assert.equal(calls, 1);
  assert.equal(r.attempts[0].outcome, 'http_error');
});

/* Local proxy (#22) */

test('proxy: pasted letter returns a live-labeled, validated card', async () => {
  const { handleExtract } = await import('../scripts/live-server.ts');
  replies = [chat(JSON.stringify(goodCard))];
  const { status, body } = await handleExtract(clean.source.text);
  assert.equal(status, 200);
  assert.equal((body as { kind: string }).kind, 'card');
  const card = body as Extract<typeof body, { kind: 'card' }>;
  assert.equal(card.origin?.mode, 'live');
  assert.equal(card.origin?.routed_model, 'stub-model');
  assert.equal(card.origin?.cost_usd, 0.0001);
  assert.ok(card.report);
});

test('proxy: unusable model output becomes a labeled safe failure', async () => {
  const { handleExtract } = await import('../scripts/live-server.ts');
  replies = [chat('nope'), chat('still nope')];
  const { body } = await handleExtract(clean.source.text);
  assert.equal((body as { kind: string }).kind, 'failure');
  assert.equal((body as { origin?: { mode: string } }).origin?.mode, 'live');
});

test('proxy: garbled text is refused before any model call', async () => {
  const { handleExtract } = await import('../scripts/live-server.ts');
  calls = 0;
  const { body } = await handleExtract('��@@##�');
  assert.equal((body as { kind: string }).kind, 'failure');
  assert.equal(calls, 0);
});

test('proxy: no key means 503 so the UI falls back honestly', async () => {
  const { handleExtract } = await import('../scripts/live-server.ts');
  const key = process.env.FIREWORKS_API_KEY;
  delete process.env.FIREWORKS_API_KEY;
  try {
    const { status } = await handleExtract(clean.source.text);
    assert.equal(status, 503);
  } finally {
    process.env.FIREWORKS_API_KEY = key;
  }
});
