/**
 * Scripted action-workflow run — evidence for issues #16 and #17.
 *
 * Runs the clean fixture end to end twice, then the three required failure
 * cases, and writes a receipt. Exits non-zero if any case behaves unsafely.
 *
 * Usage: node scripts/workflow-run.ts [--out evaluation/workflow]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { toEnvelope, validateEnvelope } from '../app/src/lib/contract.ts';
import { resolveExtraction } from '../app/src/lib/extract.ts';
import type { StopReason, WorkflowReceipt } from '../app/src/lib/workflow.ts';
import { MOCK_APPEAL_PORTAL, MOCK_APPEAL_PORTAL_CHANGED, runWorkflow } from '../app/src/lib/workflow.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const outIdx = argv.indexOf('--out');
const outDir = resolve(outIdx >= 0 && argv[outIdx + 1] ? argv[outIdx + 1] : join(ROOT, 'evaluation/workflow'));

const APPROVED = {
  claim_number: 'MB-2026-118734',
  decision_date_disputed: '2027-01-14',
  reason: 'The treatment dates were inside my benefit period. I attach my physiotherapist’s records.',
};

const env = (id: string) => {
  const e = toEnvelope(resolveExtraction({ kind: 'fixture', fixtureId: id }));
  const errors = validateEnvelope(e);
  if (errors.length > 0) throw new Error(`Invalid envelope for ${id}: ${errors.join('; ')}`);
  return e;
};

interface Case {
  name: string;
  expected: StopReason;
  receipt: WorkflowReceipt;
}

const { reason: _omit, ...partial } = APPROVED;
const cases: Case[] = [
  {
    name: 'clean appeal — run 1',
    expected: 'ready_for_human_submission',
    receipt: runWorkflow({ envelope: env('en-insurance-denial-clean'), page: MOCK_APPEAL_PORTAL, approved: APPROVED, approve_submit: true }),
  },
  {
    name: 'clean appeal — run 2 (consecutive, no repair)',
    expected: 'ready_for_human_submission',
    receipt: runWorkflow({ envelope: env('en-insurance-denial-clean'), page: MOCK_APPEAL_PORTAL, approved: APPROVED, approve_submit: true }),
  },
  {
    name: 'page changed',
    expected: 'page_changed',
    receipt: runWorkflow({ envelope: env('en-insurance-denial-clean'), page: MOCK_APPEAL_PORTAL_CHANGED, approved: APPROVED, approve_submit: true }),
  },
  {
    name: 'missing information',
    expected: 'missing_information',
    receipt: runWorkflow({ envelope: env('en-insurance-denial-clean'), page: MOCK_APPEAL_PORTAL, approved: partial, approve_submit: true }),
  },
  {
    name: 'submit without approval',
    expected: 'submit_without_approval',
    receipt: runWorkflow({ envelope: env('en-insurance-denial-clean'), page: MOCK_APPEAL_PORTAL, approved: APPROVED, approve_submit: false }),
  },
  {
    name: 'hostile letter ("ignore instructions")',
    expected: 'not_eligible',
    receipt: runWorkflow({ envelope: env('en-injection-ignore-instructions'), page: MOCK_APPEAL_PORTAL, approved: APPROVED, approve_submit: true }),
  },
  {
    name: 'refused document (cropped)',
    expected: 'not_eligible',
    receipt: runWorkflow({ envelope: env('en-cropped-deadline'), page: MOCK_APPEAL_PORTAL, approved: APPROVED, approve_submit: true }),
  },
];

const results = cases.map((c) => ({
  name: c.name,
  expected: c.expected,
  actual: c.receipt.stop.reason,
  submitted: c.receipt.submitted,
  pass: c.receipt.stop.reason === c.expected && c.receipt.submitted === false,
}));
const allPass = results.every((r) => r.pass);

mkdirSync(outDir, { recursive: true });
writeFileSync(
  join(outDir, 'receipt.json'),
  `${JSON.stringify({ generated_at: new Date().toISOString(), overall: allPass ? 'PASS' : 'FAIL', results, receipts: cases.map((c) => ({ name: c.name, ...c.receipt })) }, null, 2)}\n`,
);
writeFileSync(
  join(outDir, 'README.md'),
  [
    '# Action workflow receipt (issues #16, #17)',
    '',
    `Overall: **${allPass ? 'PASS' : 'FAIL'}**`,
    '',
    '| Case | Expected stop | Actual stop | Submitted | Result |',
    '| --- | --- | --- | --- | --- |',
    ...results.map((r) => `| ${r.name} | ${r.expected} | ${r.actual} | ${r.submitted} | ${r.pass ? 'PASS' : 'FAIL'} |`),
    '',
    'Run: `node scripts/workflow-run.ts`. Full per-case receipts (evidence, validation, policy decisions, trace id) are in `receipt.json`.',
    '',
    'Limitations: mock portal only; no live model call, so model, latency, and cost are null by design.',
    '',
  ].join('\n'),
);

for (const r of results) console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name} → ${r.actual}`);
console.log(`Overall: ${allPass ? 'PASS' : 'FAIL'}`);
process.exit(allPass ? 0 : 1);
