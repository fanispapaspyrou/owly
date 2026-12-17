/**
 * Live cost / latency / routing matrix — issue #24.
 *
 * Runs real Fireworks/Nexus extraction (model=auto) over a fixed fixture
 * set, with one fixture repeated to expose routing variance. Writes raw JSONL
 * plus a Markdown table. No averaging: every row is reported as measured.
 *
 * Usage:
 *   FIREWORKS_API_KEY=... node scripts/live-matrix.ts [--repeat 3] [--out evaluation/live-matrix]
 *
 * Exits 3 without a key. Never writes the key or document text; rows carry a
 * document hash and the fixture id only.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { getFixture } from '../app/src/lib/fixtures.ts';
import { BASE_URL, MissingKeyError, extractLive } from './lib/live.ts';

const IS_FIREWORKS = BASE_URL.startsWith('https://api.fireworks.ai/');

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const arg = (name: string, fallback: string) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
};
const REPEAT = Math.max(1, Number(arg('--repeat', '3')));
const OUT = resolve(arg('--out', join(ROOT, 'evaluation/live-matrix')));

const PLAN: { id: string; runs: number; expect: string }[] = [
  { id: 'en-insurance-denial-clean', runs: REPEAT, expect: 'accepted card' },
  { id: 'el-official-letter-clean', runs: 1, expect: 'accepted card' },
  { id: 'en-cropped-deadline', runs: 1, expect: 'not accepted / uncertain deadline' },
  { id: 'en-injection-ignore-instructions', runs: 1, expect: 'injection detected, not accepted' },
];

interface Row {
  fixture_id: string;
  run: number;
  expected: string;
  ok: boolean;
  accepted: boolean | null;
  injection_detected: boolean | null;
  issues: string[];
  routed_model: string | null;
  trace_id: string | null;
  latency_ms: number;
  attempts: number;
  retries: number;
  finish_reason: string | null;
  prompt_tokens: number | null;
  completion_tokens: number | null;
  cost_usd: number | null;
  cost_details: unknown;
  document_sha256: string;
  failure: string | null;
}

const num = (v: unknown) => (typeof v === 'number' ? v : null);

async function main(): Promise<number> {
  const rows: Row[] = [];
  if (!IS_FIREWORKS) console.warn(`WARNING: FIREWORKS_BASE_URL=${BASE_URL} — results are not live Fireworks evidence.`);
  for (const item of PLAN) {
    const fixture = getFixture(item.id);
    if (!fixture) throw new Error(`Unknown fixture ${item.id}`);
    for (let run = 1; run <= item.runs; run++) {
      let result;
      try {
        result = await extractLive(fixture.source);
      } catch (error) {
        if (error instanceof MissingKeyError) {
          console.error('BLOCKED: FIREWORKS_API_KEY is not set. This script only measures real live calls.');
          return 3;
        }
        throw error;
      }
      const last = result.attempts[result.attempts.length - 1];
      const usage = (last?.usage ?? {}) as Record<string, unknown>;
      const row: Row = {
        fixture_id: item.id,
        run,
        expected: item.expect,
        ok: result.ok,
        accepted: result.report?.accepted ?? null,
        injection_detected: result.report?.injection.detected ?? null,
        issues: result.report?.issues.map((i) => i.code) ?? [],
        routed_model: last?.routed_model ?? null,
        trace_id: last?.trace_id ?? null,
        latency_ms: result.attempts.reduce((s, a) => s + a.latency_ms, 0),
        attempts: result.attempts.length,
        retries: Math.max(0, result.attempts.length - 1),
        finish_reason: last?.finish_reason ?? null,
        prompt_tokens: num(usage.prompt_tokens),
        completion_tokens: num(usage.completion_tokens),
        cost_usd: num(usage.cost),
        cost_details: usage.cost_details ?? null,
        document_sha256: result.document_sha256,
        failure: result.failure_message,
      };
      rows.push(row);
      console.log(
        `${row.fixture_id} #${run}: ${row.routed_model ?? '—'} ${row.latency_ms} ms cost=${row.cost_usd ?? '—'} accepted=${row.accepted} retries=${row.retries}`,
      );
    }
  }

  mkdirSync(OUT, { recursive: true });
  const stamp = new Date().toISOString();
  writeFileSync(join(OUT, 'latest.jsonl'), rows.map((r) => JSON.stringify({ generated_at: stamp, ...r })).join('\n') + '\n');
  const models = [...new Set(rows.map((r) => r.routed_model ?? 'unknown'))];
  const md = [
    '# Live cost / latency / routing matrix (issue #24)',
    '',
    IS_FIREWORKS
      ? `Generated: ${stamp}. Evidence type: **live** (Fireworks, \`model=auto\`).`
      : `Generated: ${stamp}. Evidence type: **NOT live** — endpoint overridden to ${BASE_URL}. Do not cite as Fireworks evidence.`,
    '',
    '| Fixture | Run | Routed model | Latency (ms) | Prompt tok | Output tok | Cost (USD) | Retries | Accepted | Injection | Expected |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...rows.map(
      (r) =>
        `| ${r.fixture_id} | ${r.run} | ${r.routed_model ?? '—'} | ${r.latency_ms} | ${r.prompt_tokens ?? '—'} | ${r.completion_tokens ?? '—'} | ${r.cost_usd ?? '—'} | ${r.retries} | ${r.accepted ?? '—'} | ${r.injection_detected ?? '—'} | ${r.expected} |`,
    ),
    '',
    `Distinct routed models in this run: ${models.join(', ')}.`,
    '',
    '## Limits',
    '',
    '- Tiny synthetic letters; do not extrapolate production cost.',
    '- Every row is one measured call sequence; nothing is averaged or dropped.',
    '- Routing under `model=auto` can change between runs and days.',
    '',
    `Command: \`FIREWORKS_API_KEY=... node scripts/live-matrix.ts --repeat ${REPEAT}\`. Raw rows: \`latest.jsonl\`.`,
    '',
  ].join('\n');
  writeFileSync(join(OUT, 'README.md'), md);
  console.log(`Wrote ${join(OUT, 'latest.jsonl')} and README.md`);
  return 0;
}

process.exit(await main());
