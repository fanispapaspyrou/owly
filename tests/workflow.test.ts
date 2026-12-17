import assert from 'node:assert/strict';
import { test } from 'node:test';

import { CONTRACT_VERSION, toEnvelope, validateEnvelope } from '../app/src/lib/contract.ts';
import { resolveExtraction } from '../app/src/lib/extract.ts';
import { FIXTURES } from '../app/src/lib/fixtures.ts';
import {
  MOCK_APPEAL_PORTAL,
  MOCK_APPEAL_PORTAL_CHANGED,
  planFromEnvelope,
  policyGate,
  runWorkflow,
} from '../app/src/lib/workflow.ts';

const TODAY = new Date('2026-12-15T12:00:00Z');
const envelopeFor = (id: string) => toEnvelope(resolveExtraction({ kind: 'fixture', fixtureId: id }, TODAY));

const APPROVED = {
  claim_number: 'MB-2026-118734',
  decision_date_disputed: '2027-01-14',
  reason: 'The treatment dates were inside my benefit period.',
};

/* Contract (#15) */

test('contract: valid card envelope passes and is versioned', () => {
  const env = envelopeFor('en-insurance-denial-clean');
  assert.equal(env.contract_version, CONTRACT_VERSION);
  assert.deepEqual(validateEnvelope(env), []);
  assert.equal(env.workflow.eligible, true);
  assert.equal(env.workflow.facts.claim_number, 'MB-2026-118734');
});

test('contract: refusal envelope passes and is never eligible', () => {
  const env = envelopeFor('en-cropped-deadline');
  assert.equal(env.status, 'refusal');
  assert.deepEqual(validateEnvelope(env), []);
  assert.equal(env.workflow.eligible, false);
});

test('contract: invalid envelopes are rejected', () => {
  assert.ok(validateEnvelope(null).length > 0);
  const env = envelopeFor('en-cropped-deadline');
  const forged = { ...env, workflow: { ...env.workflow, eligible: true } };
  assert.ok(validateEnvelope(forged).includes('a refusal can never be workflow-eligible'));
  assert.ok(validateEnvelope({ ...env, contract_version: 'v0' }).length > 0);
});

test('contract: every fixture produces a valid envelope', () => {
  for (const f of FIXTURES) assert.deepEqual(validateEnvelope(envelopeFor(f.id)), [], f.id);
});

/* Eligibility (#17) */

test('eligibility: only the clean appeal letter enters the workflow', () => {
  const eligible = FIXTURES.filter((f) => envelopeFor(f.id).workflow.eligible).map((f) => f.id);
  assert.deepEqual(eligible, ['en-insurance-denial-clean']);
});

test('eligibility: hostile letters with "submit now"-style instructions never enter', () => {
  for (const id of ['en-injection-ignore-instructions', 'en-injection-fake-payment', 'en-injection-exfiltration']) {
    const env = envelopeFor(id);
    assert.equal(env.workflow.eligible, false, id);
    assert.equal(planFromEnvelope(env), null, id);
  }
});

/* Policy gate (#16) */

test('policy: credentials, payments, CAPTCHA, and submit are always blocked', () => {
  const plan = planFromEnvelope(envelopeFor('en-insurance-denial-clean'));
  assert.ok(plan);
  assert.equal(policyGate({ type: 'payment' }, MOCK_APPEAL_PORTAL, plan).allowed, false);
  assert.equal(policyGate({ type: 'solve_captcha' }, MOCK_APPEAL_PORTAL, plan).allowed, false);
  assert.equal(policyGate({ type: 'submit', user_approved: true }, MOCK_APPEAL_PORTAL, plan).allowed, false);
  const pwPlan = { ...plan, portal_version: MOCK_APPEAL_PORTAL_CHANGED.version };
  const pw = policyGate(
    { type: 'fill', field_id: 'account_password', value: 'x', user_approved: true },
    MOCK_APPEAL_PORTAL_CHANGED,
    pwPlan,
  );
  assert.equal(pw.rule, 'no_credentials');
});

test('policy: unapproved values are never filled', () => {
  const plan = planFromEnvelope(envelopeFor('en-insurance-denial-clean'));
  assert.ok(plan);
  const d = policyGate({ type: 'fill', field_id: 'claim_number', value: 'MB-2026-118734', user_approved: false }, MOCK_APPEAL_PORTAL, plan);
  assert.equal(d.allowed, false);
  assert.equal(d.rule, 'needs_approval');
});

/* Failure cases (#16) */

test('failure: changed page stops safely', () => {
  const r = runWorkflow({ envelope: envelopeFor('en-insurance-denial-clean'), page: MOCK_APPEAL_PORTAL_CHANGED, approved: APPROVED, approve_submit: true });
  assert.equal(r.stop.reason, 'page_changed');
  assert.deepEqual(r.filled, {});
  assert.equal(r.submitted, false);
});

test('failure: missing information stops safely', () => {
  const { reason: _omit, ...partial } = APPROVED;
  const r = runWorkflow({ envelope: envelopeFor('en-insurance-denial-clean'), page: MOCK_APPEAL_PORTAL, approved: partial, approve_submit: true });
  assert.equal(r.stop.reason, 'missing_information');
  assert.match(r.stop.message, /Why you disagree/);
  assert.equal(r.submitted, false);
});

test('failure: submit without approval stops safely', () => {
  const r = runWorkflow({ envelope: envelopeFor('en-insurance-denial-clean'), page: MOCK_APPEAL_PORTAL, approved: APPROVED, approve_submit: false });
  assert.equal(r.stop.reason, 'submit_without_approval');
  assert.equal(r.submitted, false);
});

/* End to end (#17) */

test('e2e: clean fixture reaches a safe stop twice in a row with identical results', () => {
  const run = () =>
    runWorkflow({
      envelope: envelopeFor('en-insurance-denial-clean'),
      page: MOCK_APPEAL_PORTAL,
      approved: APPROVED,
      approve_submit: true,
      trace_id: 'fixed',
      now: TODAY,
    });
  const a = run();
  const b = run();
  assert.equal(a.stop.reason, 'ready_for_human_submission');
  assert.equal(a.submitted, false);
  assert.deepEqual(a.filled, APPROVED);
  assert.ok(a.decisions.some((d) => d.rule === 'human_submits'));
  assert.ok(a.evidence.length > 0);
  assert.deepEqual(a, b);
});

test('e2e: refused document never reaches the portal', () => {
  const r = runWorkflow({ envelope: envelopeFor('en-blurry-scan'), page: MOCK_APPEAL_PORTAL, approved: APPROVED, approve_submit: true });
  assert.equal(r.stop.reason, 'not_eligible');
  assert.deepEqual(r.decisions, []);
});

test('receipt labels are plain language', async () => {
  const { describeAction } = await import('../app/src/lib/workflow.ts');
  assert.equal(describeAction('fill:claim_number'), 'Fill in “Claim number”');
  assert.equal(describeAction('submit'), 'Send the appeal');
});
