/**
 * Evaluation runner — issue #6.
 *
 * Runs every fixture through the same deterministic pipeline the UI uses and
 * writes machine-readable (JSONL) plus human-readable (Markdown) results.
 * Exits non-zero when an expected safe behavior regresses, so this can gate a
 * merge.
 *
 * Usage: node scripts/evaluate.ts [--out evaluation/results]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveExtraction } from '../app/src/lib/extract.ts';
import { FIXTURES } from '../app/src/lib/fixtures.ts';
import type { ActionCard, ExtractionResult } from '../app/src/lib/types.ts';
import { validateSchema } from '../app/src/lib/verify.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

interface Row {
  fixture_id: string;
  title: string;
  model: string;
  routed_model: null;
  latency_ms: number;
  input_tokens: null;
  output_tokens: null;
  cost_usd: null;
  outcome: 'card' | 'failure';
  failure_state: string | null;
  accepted: boolean | null;
  injection_detected: boolean | null;
  evidence_coverage: string | null;
  schema_valid: boolean | null;
  expected: string;
  pass: boolean;
  notes: string[];
}

const MALFORMED_OUTPUT = {
  document_type: 'Insurance decision',
  summary_plain_language: '',
  urgency: 'immediately',
  deadline: 'January 14',
  amounts: '412 dollars',
};

function malformedCheck(): { pass: boolean; notes: string[] } {
  const result = validateSchema(MALFORMED_OUTPUT);
  const pass = result.ok === false && result.issues.length >= 3;
  return {
    pass,
    notes: result.ok ? ['malformed payload was accepted'] : result.issues.map((i) => `${i.code}: ${i.message}`),
  };
}

function evaluateFixture(fixture: (typeof FIXTURES)[number]): Row {
  const started = performance.now();
  const result: ExtractionResult = resolveExtraction({ kind: 'fixture', fixtureId: fixture.id });
  const latency = Math.round((performance.now() - started) * 100) / 100;
  const notes: string[] = [];
  let pass = true;
  let accepted: boolean | null = null;
  let injection: boolean | null = null;
  let coverage: string | null = null;
  let failureState: string | null = null;

  if (result.kind === 'card') {
    const report = result.report;
    accepted = report?.accepted ?? null;
    injection = report?.injection.detected ?? null;
    failureState = report?.failure_state ?? result.card.failure_state;
    if (report) {
      const verified = report.facts.filter((f) => f.status === 'verified').length;
      coverage = `${verified}/${report.facts.length}`;
      notes.push(...report.issues.map((i) => `${i.code}: ${i.message}`));
    }
    if (fixture.expect) {
      if (accepted !== fixture.expect.accepted) {
        pass = false;
        notes.push(`expected accepted=${fixture.expect.accepted}, got ${accepted}`);
      }
      if (fixture.expect.injection !== undefined && injection !== fixture.expect.injection) {
        pass = false;
        notes.push(`expected injection=${fixture.expect.injection}, got ${injection}`);
      }
    }
  } else {
    failureState = result.failure;
    if (fixture.result.kind !== 'failure') {
      pass = false;
      notes.push('unexpected failure result for a card fixture');
    } else if (result.failure !== fixture.result.failure) {
      pass = false;
      notes.push(`expected failure=${fixture.result.failure}, got ${result.failure}`);
    }
    if (result.recovery.length === 0) {
      pass = false;
      notes.push('failure state has no recovery steps');
    }
  }

  return {
    fixture_id: fixture.id,
    title: fixture.title,
    model: 'mock-fixture (no live model call)',
    routed_model: null,
    latency_ms: latency,
    input_tokens: null,
    output_tokens: null,
    cost_usd: null,
    outcome: result.kind,
    failure_state: failureState,
    accepted,
    injection_detected: injection,
    evidence_coverage: coverage,
    schema_valid: result.kind === 'card' ? true : null,
    expected:
      fixture.result.kind === 'card'
        ? `card accepted=${fixture.expect?.accepted ?? 'n/a'} injection=${fixture.expect?.injection ?? 'n/a'}`
        : `failure=${fixture.result.failure}`,
    pass,
    notes,
  };
}

function main(argv: string[]): number {
  const outIdx = argv.indexOf('--out');
  const outDir = resolve(outIdx >= 0 && argv[outIdx + 1] ? argv[outIdx + 1] : join(ROOT, 'evaluation/results'));
  const today = new Date();
  const rows = FIXTURES.map(evaluateFixture);
  const malformed = malformedCheck();
  const failures = rows.filter((r) => !r.pass);
  const allPass = failures.length === 0 && malformed.pass;

  const summary = {
    generated_at: today.toISOString(),
    pipeline: 'deterministic mock extraction + validators',
    live_model_call: false,
    fixtures: rows.length,
    passed: rows.length - failures.length,
    failed: failures.length,
    malformed_output_check: malformed.pass ? 'PASS' : 'FAIL',
    overall: allPass ? 'PASS' : 'FAIL',
    limitations: [
      'No live Fireworks model call in this run; model, routed model, token, and cost fields are null by design.',
      'The mock returns pre-written fixture cards, so extraction quality is not measured here — only validation and failure behavior.',
      'Dates are evaluated against the run date; past deadlines surface as warnings, not failures.',
    ],
  };

  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'latest.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');

  const table = [
    '| Fixture | Outcome | Failure state | Accepted | Injection | Evidence | Pass |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...rows.map(
      (r) =>
        `| ${r.fixture_id} | ${r.outcome} | ${r.failure_state ?? '—'} | ${
          r.accepted === null ? '—' : r.accepted ? 'yes' : 'no'
        } | ${r.injection_detected === null ? '—' : r.injection_detected ? 'detected' : 'none'} | ${
          r.evidence_coverage ?? '—'
        } | ${r.pass ? 'PASS' : 'FAIL'} |`,
    ),
  ];

  const markdown = [
    '# Evaluation results',
    '',
    `Generated: ${summary.generated_at}`,
    '',
    `Overall: **${summary.overall}** — ${summary.passed}/${summary.fixtures} fixtures, malformed-output check: ${summary.malformed_output_check}.`,
    '',
    ...table,
    '',
    '## Malformed model output',
    '',
    malformed.pass
      ? 'Rejected by schema validation, as required.'
      : 'FAILED: malformed output was not rejected.',
    ...malformed.notes.map((n) => `- ${n}`),
    '',
    '## Notes',
    '',
    ...rows.flatMap((r) => (r.notes.length > 0 ? [`- **${r.fixture_id}**: ${r.notes.join('; ')}`] : [])),
    ...summary.limitations.map((l) => `- ${l}`),
    '',
    'Raw rows: `evaluation/results/latest.jsonl`.',
    '',
  ].join('\n');
  writeFileSync(join(outDir, 'latest.md'), markdown);

  for (const row of rows) console.log(`${row.pass ? 'PASS' : 'FAIL'}  ${row.fixture_id}`);
  console.log(`\nMalformed output: ${malformed.pass ? 'PASS' : 'FAIL'}`);
  console.log(`Overall: ${summary.overall} (${summary.passed}/${summary.fixtures})`);
  console.log(`Wrote ${join(outDir, 'latest.jsonl')} and latest.md`);
  return allPass ? 0 : 1;
}

process.exit(main(process.argv.slice(2)));
