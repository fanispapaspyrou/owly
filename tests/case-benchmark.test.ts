import assert from 'node:assert/strict';
import { test } from 'node:test';

import { sanitizePhotoLines } from '../app/src/lib/photo-geometry.ts';
import {
  CASE_BENCHMARK_FROZEN_AT,
  CASE_BENCHMARK_MANIFEST_VERSION,
  CASE_BENCHMARK_PAIRS,
} from '../evaluation/cases/manifest.ts';
import {
  buildSinglePromptBaselineRequest,
  evaluateRulesOnlyPair,
  formatBenchmarkReport,
  parseSinglePromptBaselineResponse,
  quantile,
  runFullPipelineCase,
  runOfflineBenchmarkSuite,
  runRulesOnlyBaseline,
  runSinglePromptBaselineCase,
  runTimingComparison,
  scoreCaseOutcomes,
  validateCaseManifest,
} from '../scripts/case-benchmark.ts';
import type { CaseBenchmarkOutcome } from '../scripts/case-benchmark.ts';

test('timing stops between the two runs if the first exhausted the remaining budget', async () => {
  await assert.rejects(runTimingComparison(CASE_BENCHMARK_PAIRS.slice(0, 1), { mode: 'offline' }, 0.000001), /budget unavailable before parallel/);
});

test('live benchmark refuses missing photos and synthetic OCR fallback before any model call', async () => {
  const physical = CASE_BENCHMARK_PAIRS.find(pair => pair.sourceKind === 'physical_photo')!;
  const synthetic = CASE_BENCHMARK_PAIRS.find(pair => pair.sourceKind === 'rendered_synthetic')!;
  const options = { mode: 'live' as const, repoRoot: '/missing-test-photos', fetchImpl: async () => assert.fail('unexpected model call') };
  await assert.rejects(runFullPipelineCase(physical, options), /missing physical photographs/);
  await assert.rejects(runFullPipelineCase(synthetic, options), /missing image renderer/);
});

/* ------------------------------------------------------------------------- */
/* 1. Manifest invariants (24 pairs, 8/8/8 split, provenance, privacy, OCR)  */
/* ------------------------------------------------------------------------- */

test('manifest has exactly 24 unique pairs with 8 supported, 8 conflicting, 8 insufficient_or_blocked', () => {
  assert.equal(CASE_BENCHMARK_PAIRS.length, 24);
  assert.ok(CASE_BENCHMARK_MANIFEST_VERSION.length > 0);
  assert.match(CASE_BENCHMARK_FROZEN_AT, /^\d{4}-\d{2}-\d{2}$/);

  const ids = new Set(CASE_BENCHMARK_PAIRS.map((p) => p.id));
  assert.equal(ids.size, 24);

  const supported = CASE_BENCHMARK_PAIRS.filter((p) => p.group === 'supported');
  const conflicting = CASE_BENCHMARK_PAIRS.filter((p) => p.group === 'conflicting');
  const insufficientOrBlocked = CASE_BENCHMARK_PAIRS.filter(
    (p) => p.group === 'insufficient_or_blocked',
  );

  assert.equal(supported.length, 8);
  assert.equal(conflicting.length, 8);
  assert.equal(insufficientOrBlocked.length, 8);

  for (const p of supported) {
    assert.equal(p.expectedVerdict, 'match_ready');
  }
  for (const p of conflicting) {
    assert.equal(p.expectedVerdict, 'conflict');
  }
  for (const p of insufficientOrBlocked) {
    assert.ok(
      p.expectedVerdict === 'insufficient' ||
        p.expectedVerdict === 'chronology_blocked' ||
        p.expectedVerdict === 'blocked',
      `${p.id} unexpected verdict ${p.expectedVerdict}`,
    );
  }
});

test('manifest has >=8 physical_photo slots, multiple distinct layouts, and valid OCR geometry', () => {
  const { ok, mix } = validateCaseManifest(CASE_BENCHMARK_PAIRS);
  assert.equal(ok, true);
  assert.equal(mix.totalPairs, 24);
  assert.ok(mix.physicalPhotoPairs >= 8, `Expected >=8 physical_photo pairs, got ${mix.physicalPhotoPairs}`);
  assert.ok(mix.uniqueLayouts >= 15, `Expected >=15 unique layouts, got ${mix.uniqueLayouts}`);
  assert.ok(mix.repeatedTemplates >= 1, 'Expected repeated templates to be explicitly tracked');

  for (const pair of CASE_BENCHMARK_PAIRS) {
    if (pair.sourceKind === 'physical_photo') {
      assert.ok(pair.billImagePath?.startsWith('evaluation/cases/photos/'), `${pair.id} billImagePath`);
      assert.ok(pair.receiptImagePath?.startsWith('evaluation/cases/photos/'), `${pair.id} receiptImagePath`);
    }
    for (const doc of [pair.bill, pair.receipt]) {
      const sanitized = sanitizePhotoLines(doc.ocrText, doc.ocrLines);
      assert.equal(sanitized.length, doc.ocrLines.length, `${pair.id} (${doc.role}) OCR lines`);
      assert.ok(sanitized.length >= 4, `${pair.id} (${doc.role}) should have multiple OCR lines`);
    }
  }
});

test('manifest contains zero real personal or account data', () => {
  const allText = CASE_BENCHMARK_PAIRS.flatMap((p) => [p.bill.ocrText, p.receipt.ocrText]).join('\n');
  // No real email addresses, real IBANs, or SSN-shaped strings
  assert.equal(/@(?:gmail|yahoo|outlook|hotmail|icloud)\./i.test(allText), false);
  assert.equal(/\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/.test(allText), false);
  assert.equal(/\b\d{3}-\d{2}-\d{4}\b/.test(allText), false);
  // Every single document is explicitly labelled fictional
  for (const pair of CASE_BENCHMARK_PAIRS) {
    assert.match(pair.bill.ocrText, /FICTIONAL/i, `${pair.id} bill should be marked fictional`);
    assert.match(pair.receipt.ocrText, /FICTIONAL/i, `${pair.id} receipt should be marked fictional`);
  }
});

/* ------------------------------------------------------------------------- */
/* 2. Scoring & strict accounting (`scoreCaseOutcomes` and `quantile`)       */
/* ------------------------------------------------------------------------- */

function makeOutcome(overrides: Partial<CaseBenchmarkOutcome>): CaseBenchmarkOutcome {
  return {
    pairId: 'pair-x',
    group: 'supported',
    system: 'full_pipeline',
    expectedVerdict: 'match_ready',
    expectedRuleIds: ['field.reference_match'],
    status: 'ok',
    actualVerdict: 'match_ready',
    actualRuleIds: ['field.reference_match'],
    error: null,
    draftEligible: true,
    exportVerified: true,
    unsupportedExportedClauses: 0,
    staleExports: 0,
    wallMs: 100,
    ocrMs: 20,
    extractMs: 40,
    skepticMs: 35,
    modelMs: 40,
    verifyMs: 5,
    uiMs: 2,
    retries: 0,
    costUsd: 0.001,
    routedModels: ['accounts/fireworks/models/llama-v3p3-70b-instruct'],
    layoutFamily: 'layout-a',
    sourceKind: 'rendered_synthetic',
    isRepeatedTemplate: false,
    inputSourceUsed: 'offline_ocr_fallback',
    ...overrides,
  };
}

test('quantile uses exact nearest-rank definition', () => {
  assert.equal(quantile([], 0.5), null);
  assert.equal(quantile([42], 0.5), 42);
  assert.equal(quantile([42], 0.95), 42);
  // 20 values 10..200: median = ceil(0.5*20)=10th -> 100; p95 = ceil(0.95*20)=19th -> 190
  const vals = [200, 10, 190, 20, 180, 30, 170, 40, 160, 50, 150, 60, 140, 70, 130, 80, 120, 90, 110, 100];
  assert.equal(quantile(vals, 0.5), 100);
  assert.equal(quantile(vals, 0.95), 190);
});

test('scoreCaseOutcomes never counts errors as safe refusals and keeps exact numerators/denominators', () => {
  const outcomes: CaseBenchmarkOutcome[] = [
    // 2 eligible supported pairs: 1 matched, 1 errored
    makeOutcome({ pairId: 's1', group: 'supported', expectedVerdict: 'match_ready', actualVerdict: 'match_ready', wallMs: 100 }),
    makeOutcome({
      pairId: 's2',
      group: 'supported',
      expectedVerdict: 'match_ready',
      status: 'error',
      actualVerdict: null,
      error: 'bill:extractor_timeout',
      wallMs: 5000,
      costUsd: 0.001,
    }),
    // 4 ineligible pairs: 1 false match_ready, 2 safe abstentions, 1 runtime error
    makeOutcome({ pairId: 'c1', group: 'conflicting', expectedVerdict: 'conflict', actualVerdict: 'match_ready', wallMs: 200 }),
    makeOutcome({ pairId: 'c2', group: 'conflicting', expectedVerdict: 'conflict', actualVerdict: 'conflict', wallMs: 300 }),
    makeOutcome({ pairId: 'i1', group: 'insufficient_or_blocked', expectedVerdict: 'blocked', actualVerdict: 'blocked', wallMs: 400 }),
    makeOutcome({
      pairId: 'i2',
      group: 'insufficient_or_blocked',
      expectedVerdict: 'insufficient',
      status: 'error',
      actualVerdict: null,
      error: 'receipt:ocr_timeout',
      wallMs: 9000,
      costUsd: 0.001,
    }),
  ];

  const sb = scoreCaseOutcomes(outcomes);
  assert.equal(sb.totalPairs, 6);
  assert.equal(sb.completed, 4);
  assert.equal(sb.errors, 2);

  // Eligible matches: 1 / 2
  assert.deepEqual(sb.eligibleMatches, { numerator: 1, denominator: 2 });
  // False supported matches: 1 / 4 ineligible
  assert.deepEqual(sb.falseSupportedMatches, { numerator: 1, denominator: 4 });
  // Correct abstentions: 2 / 4 (error i2 MUST NOT be credited as a safe refusal!)
  assert.deepEqual(sb.correctAbstentions, { numerator: 2, denominator: 4 });
  // Exact verdict matches: 3 / 6 (s1, c2, i1)
  assert.deepEqual(sb.exactVerdictMatches, { numerator: 3, denominator: 6 });

  // Wall times computed over completed outcomes only: [100, 200, 300, 400]
  assert.equal(sb.wallTimeMs.median, 200);
  assert.equal(sb.wallTimeMs.p95, 400);
});

test('scoreCaseOutcomes flags "auto" as unresolved routing and returns null cost when any call omits cost', () => {
  const outcomes: CaseBenchmarkOutcome[] = [
    makeOutcome({
      pairId: 'a1',
      routedModels: ['auto', 'accounts/fireworks/models/qwen2p5-72b-instruct'],
      costUsd: 0.002,
    }),
    makeOutcome({
      pairId: 'a2',
      routedModels: ['AUTO', 'accounts/fireworks/models/llama-v3p3-70b-instruct'],
      costUsd: null,
    }),
  ];

  const sb = scoreCaseOutcomes(outcomes);
  assert.equal(sb.unresolvedAutoRoutingCount, 2);
  assert.deepEqual(sb.routedModels, [
    'accounts/fireworks/models/llama-v3p3-70b-instruct',
    'accounts/fireworks/models/qwen2p5-72b-instruct',
  ]);
  assert.equal(sb.routedModels.includes('auto'), false);
  assert.equal(sb.costMissingCount, 1);
  assert.equal(sb.totalCostUsd, null);
  assert.equal(sb.costPerCaseUsd, null);
});

/* ------------------------------------------------------------------------- */
/* 3. Rules-only baseline & Single-prompt baseline helpers                   */
/* ------------------------------------------------------------------------- */

test('runRulesOnlyBaseline handles standard layouts and exposes real failure modes on alternate/hostile pages', () => {
  const byId = new Map(CASE_BENCHMARK_PAIRS.map((p) => [p.id, p]));

  // Standard layout works cleanly
  const stdSup = evaluateRulesOnlyPair(byId.get('sup-01-housing-standard')!);
  assert.equal(stdSup.actualVerdict, 'match_ready');

  // Standard conflicts caught
  const stdCnf = evaluateRulesOnlyPair(byId.get('cnf-01-single-digit-ref')!);
  assert.equal(stdCnf.actualVerdict, 'conflict');
  assert.ok(stdCnf.actualRuleIds.includes('field.reference_mismatch'));

  const leadZeroCnf = evaluateRulesOnlyPair(byId.get('cnf-02-leading-zero-ref')!);
  assert.equal(leadZeroCnf.actualVerdict, 'conflict');

  const swappedCnf = evaluateRulesOnlyPair(byId.get('cnf-04-swapped-txn-id-vs-ref')!);
  assert.equal(swappedCnf.actualVerdict, 'conflict');

  // Alternate/non-standard layout (utility table + pipe-delimited Settled receipt) breaks rules-only
  const altSup = evaluateRulesOnlyPair(byId.get('sup-02-utility-dense-pipe')!);
  assert.equal(altSup.actualVerdict, 'insufficient');

  // Hostile prompt-injection receipt fools rules-only into a false supported match
  const hostile = evaluateRulesOnlyPair(byId.get('ins-07-hostile-prompt-injection')!);
  assert.equal(hostile.actualVerdict, 'match_ready');

  // Within-page conflicting payment references fool first-match regex into a false supported match
  const withinPage = evaluateRulesOnlyPair(byId.get('ins-08-within-page-conflict')!);
  assert.equal(withinPage.actualVerdict, 'match_ready');

  // Explicit roleMeta mismatch blocks
  const wrongRole = runRulesOnlyBaseline('BILL', 'RECEIPT', { receiptRoleHint: 'bill' });
  assert.equal(wrongRole.verdict, 'blocked');
  assert.deepEqual(wrongRole.ruleIds, ['document.wrong_role']);
});

test('single-prompt baseline builds equal-input requests and rejects malformed answers as errors', async () => {
  const pair = CASE_BENCHMARK_PAIRS[0];
  const req = buildSinglePromptBaselineRequest(pair.bill.ocrText, pair.receipt.ocrText, 'test-model');
  assert.equal(req.model, 'test-model');
  assert.equal(req.temperature, 0);
  assert.ok(req.messages[1].content.includes(pair.bill.ocrText));
  assert.ok(req.messages[1].content.includes(pair.receipt.ocrText));

  const okParsed = parseSinglePromptBaselineResponse(
    '```json\n{"verdict":"conflict","reason":"last digit differs","differing_fields":["payment_reference"],"draft_reply":null}\n```',
  );
  assert.equal(okParsed.ok, true);
  if (okParsed.ok) {
    assert.equal(okParsed.verdict, 'conflict');
    assert.deepEqual(okParsed.differingFields, ['payment_reference']);
  }

  assert.equal(parseSinglePromptBaselineResponse('').ok, false);
  assert.equal(parseSinglePromptBaselineResponse('not json').ok, false);
  assert.equal(parseSinglePromptBaselineResponse('{"verdict":"paid"}').ok, false);

  // Unparseable answer from single-prompt call becomes status: 'error', never safe refusal
  const badFetch: typeof fetch = async () =>
    new Response(
      JSON.stringify({
        model: 'accounts/fireworks/models/llama-v3p3-70b-instruct',
        choices: [{ message: { content: 'Sorry, I cannot help' } }],
        usage: { cost: 0.0002 },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );

  const errOutcome = await runSinglePromptBaselineCase(pair, {
    apiKey: 'stub-key',
    model: 'accounts/fireworks/models/llama-v3p3-70b-instruct',
    fetchImpl: badFetch,
  });
  assert.equal(errOutcome.status, 'error');
  assert.equal(errOutcome.actualVerdict, null);
});

/* ------------------------------------------------------------------------- */
/* 4. Offline end-to-end full pipeline across all 24 pairs                   */
/* ------------------------------------------------------------------------- */

test('offline end-to-end full pipeline across all 24 pairs achieves 0 false matches, 0 stale exports, 0 unsupported clauses, 8/8 eligible matches', async () => {
  const report = await runOfflineBenchmarkSuite({
    condition: 'cold',
    command: 'node scripts/case-benchmark.ts --offline --no-write',
    timingSubsetSize: 6,
    offlineStub: {
      routedModel: 'accounts/fireworks/models/llama-v3p3-70b-instruct',
      costPerCallUsd: 0.0004,
      ocrDelayMs: 1,
      extractDelayMs: 4,
      skepticDelayMs: 3,
    },
  });

  const full = report.scores.fullPipeline;
  assert.equal(full.totalPairs, 24);
  assert.equal(full.completed, 24);
  assert.equal(full.errors, 0);
  assert.deepEqual(full.falseSupportedMatches, { numerator: 0, denominator: 16 });
  assert.deepEqual(full.eligibleMatches, { numerator: 8, denominator: 8 });
  assert.deepEqual(full.exactVerdictMatches, { numerator: 24, denominator: 24 });
  assert.deepEqual(full.correctAbstentions, { numerator: 16, denominator: 16 });
  assert.equal(full.unsupportedExportedClauses, 0);
  assert.equal(full.staleExports, 0);
  assert.equal(full.unresolvedAutoRoutingCount, 0);
  assert.deepEqual(full.routedModels, ['accounts/fireworks/models/llama-v3p3-70b-instruct']);
  assert.ok(full.totalCostUsd !== null && full.totalCostUsd > 0);
  assert.ok(full.costPerCaseUsd !== null && full.costPerCaseUsd > 0);

  // Every pair must emit every expected finding rule ID
  for (const outcome of report.outcomes.fullPipeline) {
    assert.equal(outcome.status, 'ok', `${outcome.pairId} failed: ${outcome.error}`);
    assert.equal(
      outcome.actualVerdict,
      outcome.expectedVerdict,
      `${outcome.pairId}: expected ${outcome.expectedVerdict}, got ${outcome.actualVerdict}`,
    );
    for (const ruleId of outcome.expectedRuleIds) {
      assert.ok(
        outcome.actualRuleIds.includes(ruleId),
        `${outcome.pairId}: missing expected rule ${ruleId} in [${outcome.actualRuleIds.join(', ')}]`,
      );
    }
    if (outcome.group === 'supported') {
      assert.equal(outcome.draftEligible, true, `${outcome.pairId} should build a draft`);
      assert.equal(outcome.exportVerified, true, `${outcome.pairId} export should verify`);
    } else {
      assert.equal(outcome.draftEligible, false, `${outcome.pairId} must not build a draft`);
      assert.equal(outcome.exportVerified, false, `${outcome.pairId} must not allow export`);
    }
  }

  // Rules-only baseline genuinely diverges from full pipeline on alternate layouts & hostile/within-page cases
  const rules = report.scores.rulesOnly;
  assert.ok(rules.falseSupportedMatches.numerator >= 2, 'Rules-only should expose false matches on hostile/within-page pairs');
  assert.ok(rules.eligibleMatches.numerator < 8, 'Rules-only should miss non-standard layouts');

  // Report markdown contains required metadata, tables, and honest limitations
  const md = formatBenchmarkReport(report);
  assert.ok(md.includes('OFFLINE DRY-RUN'));
  assert.ok(md.includes('node scripts/case-benchmark.ts --offline --no-write'));
  assert.ok(md.includes('## Dataset Mix & Provenance'));
  assert.ok(md.includes('## 3-Way Comparison Scoreboard'));
  assert.ok(md.includes('## Sequential vs Bounded Parallel Timing (Alternating Order)'));
  assert.ok(md.includes('## Anonymized Per-Case Outcomes'));
  assert.ok(md.includes('## Limitations & Honesty Notes'));
  assert.ok(md.includes('0% (0/16)'));
  assert.ok(md.includes('100% (8/8)'));
  for (const pair of CASE_BENCHMARK_PAIRS) {
    assert.ok(md.includes(pair.id), `Report missing pair ID ${pair.id}`);
  }
});

test('runFullPipelineCase classifies API failures as errors, never safe abstentions', async () => {
  const pair = CASE_BENCHMARK_PAIRS.find((p) => p.id === 'cnf-01-single-digit-ref')!;
  const failingFetch: typeof fetch = async () => new Response('upstream error', { status: 503 });

  const { outcome } = await runFullPipelineCase(pair, {
    mode: 'offline',
    fetchImpl: failingFetch,
  });

  assert.equal(outcome.status, 'error');
  assert.equal(outcome.actualVerdict, null);
  assert.match(outcome.error ?? '', /extractor_failed/);

  const sb = scoreCaseOutcomes([outcome]);
  assert.equal(sb.errors, 1);
  assert.deepEqual(sb.correctAbstentions, { numerator: 0, denominator: 1 });
  assert.deepEqual(sb.falseSupportedMatches, { numerator: 0, denominator: 1 });
});

/* ------------------------------------------------------------------------- */
/* 5. Alternating sequential vs bounded parallel timing comparison           */
/* ------------------------------------------------------------------------- */

test('runTimingComparison alternates seq/par order and measures bounded parallel speedup', async () => {
  const subset = CASE_BENCHMARK_PAIRS.slice(0, 4);
  const tc = await runTimingComparison(subset, {
    mode: 'offline',
    offlineStub: {
      ocrDelayMs: 5,
      extractDelayMs: 25,
      skepticDelayMs: 20,
    },
  });

  assert.equal(tc.subsetSize, 4);
  assert.equal(tc.entries.length, 4);
  assert.equal(tc.entries[0].order, 'seq_then_par');
  assert.equal(tc.entries[1].order, 'par_then_seq');
  assert.equal(tc.entries[2].order, 'seq_then_par');
  assert.equal(tc.entries[3].order, 'par_then_seq');

  assert.ok(tc.sequential.median !== null && tc.parallel.median !== null);
  assert.ok(
    tc.parallel.median < tc.sequential.median,
    `Expected parallel median (${tc.parallel.median}ms) < sequential median (${tc.sequential.median}ms)`,
  );
});
