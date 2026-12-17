/**
 * Fireworks/Nexus live structured extraction — issue #2.
 *
 * Usage:
 *   FIREWORKS_API_KEY=... node scripts/fireworks-extract.ts --fixture en-insurance-denial-clean
 *   node scripts/fireworks-extract.ts --mock-malformed   # negative control, no network
 *   node scripts/fireworks-extract.ts --replay           # re-validate the committed live response offline
 *
 * Exit codes: 0 accepted, 1 validation failure, 2 usage/config/network error,
 *             3 credentials missing (expected on a clean checkout).
 */
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { getFixture } from '../app/src/lib/fixtures.ts';
import { validateCard, validateSchema } from '../app/src/lib/verify.ts';
import { MissingKeyError, extractLive, interpret } from './lib/live.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const RECEIPT = join(ROOT, 'evaluation/nexus/fireworks-receipt.json');

function write(path: string, data: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`);
}

function issues(report: ReturnType<typeof validateCard>): string[] {
  return report.issues.map((i) => `${i.code}: ${i.message}`);
}

async function main(argv: string[]): Promise<number> {
  const fixtureIdx = argv.indexOf('--fixture');
  const fixtureId = fixtureIdx >= 0 ? argv[fixtureIdx + 1] : 'en-insurance-denial-clean';
  const fixture = getFixture(fixtureId);
  if (!fixture) {
    console.error(`Unknown fixture: ${fixtureId}`);
    return 2;
  }

  if (argv.includes('--mock-malformed')) {
    const raw = { document_type: 'Insurance decision', urgency: 'immediately', deadline: 'soon' };
    const schema = validateSchema(raw);
    const receipt = {
      issue: 2,
      generated_at: new Date().toISOString(),
      mode: 'mock-malformed',
      evidence_label: 'mock',
      validation: { schema_ok: schema.ok, issues: schema.ok ? [] : schema.issues.map((i) => `${i.code}: ${i.message}`) },
    };
    write(join(ROOT, 'evaluation/nexus/negative-control.json'), receipt);
    console.log(`Malformed output rejected: ${schema.ok ? 'FAIL' : 'PASS'}`);
    return schema.ok ? 1 : 0;
  }

  if (argv.includes('--replay')) {
    // Offline: re-run today's validators over the response captured by the last live run.
    const saved = JSON.parse(readFileSync(RECEIPT, 'utf8')) as { response_text?: string; fixture_id?: string };
    const replayFixture = getFixture(saved.fixture_id ?? fixtureId) ?? fixture;
    const parsed = interpret(saved.response_text ?? '', null);
    if (!parsed.card) {
      console.log(`Replay: response is ${parsed.outcome}`);
      return 1;
    }
    const report = validateCard(parsed.card, replayFixture.source);
    console.log(JSON.stringify({ evidence_label: 'live response, replayed offline', accepted: report.accepted, issues: issues(report) }, null, 2));
    return report.accepted ? 0 : 1;
  }

  try {
    const result = await extractLive(fixture.source);
    const final = result.attempts[result.attempts.length - 1];
    const receipt = {
      issue: 2,
      generated_at: new Date().toISOString(),
      mode: 'live',
      evidence_label: 'live',
      fixture_id: fixtureId,
      model_requested: result.model_requested,
      routed_model: final?.routed_model ?? null,
      trace_id: final?.trace_id ?? null,
      latency_ms: result.attempts.reduce((sum, a) => sum + a.latency_ms, 0),
      usage: final?.usage ?? null,
      attempts: result.attempts,
      retries: Math.max(0, result.attempts.length - 1),
      validation: result.report
        ? { schema_ok: true, accepted: result.report.accepted, issues: issues(result.report) }
        : { schema_ok: false, accepted: false, issues: [result.failure_message ?? 'No usable response.'] },
      document_sha256: result.document_sha256,
      response_text: result.response_text,
      limitations: [
        'Synthetic fixture only; one run proves the path, not quality across documents.',
        'Cost comes from the API usage.cost field when present; it is not extrapolated.',
        'Routed model under model=auto can vary between runs.',
      ],
    };
    write(RECEIPT, receipt);
    console.log(
      JSON.stringify(
        { routed_model: receipt.routed_model, latency_ms: receipt.latency_ms, retries: receipt.retries, cost: final?.usage?.cost ?? null, validation: receipt.validation, trace_id: receipt.trace_id },
        null,
        2,
      ),
    );
    if (!result.ok) return 2;
    return result.report?.accepted ? 0 : 1;
  } catch (error) {
    if (error instanceof MissingKeyError) {
      console.error('BLOCKED: FIREWORKS_API_KEY is not set. Set a builder-owned key to run live; use --replay or --mock-malformed offline.');
      return 3;
    }
    console.error(error instanceof Error ? error.message : String(error));
    return 2;
  }
}

process.exit(await main(process.argv.slice(2)));
