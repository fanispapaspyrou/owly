import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { extractLive, BASE_URL } from '../scripts/lib/live.ts';
import { compareDemoContact, checkPrintedContact } from '../app/src/lib/contact-check.ts';
import { toEnvelope } from '../app/src/lib/contract.ts';
import { getFixture } from '../app/src/lib/fixtures.ts';
import { JUDGE_DEMO_ISSUER_KEY } from '../app/src/lib/reference/judge-directory.ts';
import type { ActionCard, SourceDocument } from '../app/src/lib/types.ts';
import { findEvidence, resolveUniqueSpan, validateCard, verifyDemoAmount, verifyDemoDeadline } from '../app/src/lib/verify.ts';

const doc = (text: string): SourceDocument => ({ text, label: 'Synthetic judge-demo letter', language: 'en' });
const fixture = (name: string) => doc(readFileSync(new URL(`../evaluation/fixtures/judge-demo/${name}.txt`, import.meta.url), 'utf8'));
const denial = fixture('full-denial');
const cropped = fixture('cropped-denial');
const demand = fixture('payment-demand');
const appeal = 'You must appeal by January 29, 2027.';
const denialQuote = 'Questions about the appeal? Call (202) 555-0142.';
const demandQuote = 'Call our billing desk at (202) 555-0187.';
const amountQuote = 'Amount due: $248.50.';
const base = getFixture('en-insurance-denial-clean')?.result;
assert.ok(base?.kind === 'card');
const card: ActionCard = {
  ...base.card,
  deadline: { date: '2027-01-29', evidence: appeal, confidence: 'high' },
  sender: { name: 'Maple Harbor Health Plan', evidence: 'MAPLE HARBOR HEALTH PLAN' },
  amounts: [],
  required_actions: [{
    text: 'Send a written appeal with a copy of the missing records.',
    evidence: 'To request a review, send us a written appeal with a copy of the missing records.',
  }],
};
const amount: ActionCard['amounts'][number] = { value: '$248.50', evidence: amountQuote, label: 'Amount due', confidence: 'high' };

function expectedSpan(source: SourceDocument, quote: string) {
  const start = source.text.indexOf(quote);
  assert.ok(start >= 0);
  return { excerpt: quote, start, end: start + quote.length };
}

test('unique span maps UTF-16 and typographic whitespace back to the original', () => {
  const source = doc('📬 Intro\n  “Appeal” — see\r\n\tthis line.\nEnd');
  const original = '“Appeal” — see\r\n\tthis line.';
  assert.deepEqual(resolveUniqueSpan(source, '"Appeal" - see this line.'), expectedSpan(source, original));
  assert.equal(resolveUniqueSpan(source, '\t\n'), null);
});

test('strict matching counts repeated and overlapping normalized alternatives even after an exact hit', () => {
  const source = doc('"Call" - now\n“Call” —\t now');
  assert.equal(findEvidence(source, '"Call" - now').kind, 'verified'); // legacy text playback
  assert.equal(resolveUniqueSpan(source, '"Call" - now'), null);
  assert.equal(resolveUniqueSpan(doc('Call now\nCall now'), 'Call now'), null);
  assert.equal(resolveUniqueSpan(doc('aaaa'), 'aaa'), null);
});

test('compare the uniquely grounded number with explicit, fictional reference context', () => {
  const printed = checkPrintedContact(denial, denialQuote, '+1 202-555-0142');
  assert.deepEqual(printed, { display: '(202) 555-0142', normalized: '+12025550142', span: expectedSpan(denial, '(202) 555-0142') });
  const match = compareDemoContact(printed!, JUDGE_DEMO_ISSUER_KEY);
  assert.equal(match.status, 'match');
  assert.match(match.guidance, /does not authenticate the letter/);
  assert.match(match.guidance, /or mean it is safe to pay/);

  const mismatch = compareDemoContact(checkPrintedContact(demand, demandQuote)!, JUDGE_DEMO_ISSUER_KEY);
  assert.equal(mismatch.status, 'mismatch');
  assert.match(mismatch.guidance, /independent channel/);
  assert.match(mismatch.guidance, /does not tell you whether the letter is genuine/);
  assert.equal(compareDemoContact(printed!, undefined).status, 'not_checked');
  assert.equal(compareDemoContact(printed!, 'MAPLE HARBOR HEALTH PLAN').status, 'not_checked');
  assert.equal(compareDemoContact(undefined, JUDGE_DEMO_ISSUER_KEY).status, 'not_checked');
});

test('decline numbers without a unique quote, multiple plausible numbers, and disagreements', () => {
  assert.equal(checkPrintedContact(denial, denialQuote, '(202) 555-0187'), null);
  assert.equal(checkPrintedContact(denial, denialQuote, 2025550142), null);
  assert.equal(checkPrintedContact(denial, null, '(202) 555-0142'), null);
  assert.equal(checkPrintedContact(denial, 'Notice of claim denial', '(202) 555-0142'), null);
  assert.equal(checkPrintedContact(doc(`${denialQuote}\n${denialQuote}`), denialQuote), null);
  assert.equal(checkPrintedContact(doc(`${denialQuote}\n${denialQuote.replace('Call ', 'Call\t')}`), denialQuote), null);
  const two = 'Call (202) 555-0142 or 202-555-0187.';
  assert.equal(checkPrintedContact(doc(two), two), null);
  assert.equal(checkPrintedContact(doc(`${denialQuote}\nAlso call 555-0187.`), denialQuote), null);
  for (const suffix of [' ext. 9.', ', ext. 9.', ' (ext. 9)', ', #9', '\nExtension 9']) {
    const extension = `Call (202) 555-0142${suffix}`;
    assert.equal(checkPrintedContact(doc(extension), extension), null, suffix);
  }
});

test('the display and normalized contact must agree before comparison', () => {
  const printed = checkPrintedContact(demand, demandQuote)!;
  const inconsistent = { ...printed, normalized: '+12025550142' };
  assert.equal(compareDemoContact(inconsistent, JUDGE_DEMO_ISSUER_KEY).status, 'not_checked');
  assert.equal(compareDemoContact(inconsistent, JUDGE_DEMO_ISSUER_KEY).printed, null);
  assert.match(compareDemoContact(undefined, JUDGE_DEMO_ISSUER_KEY).guidance, /No printed number/);
  assert.match(compareDemoContact(printed, undefined).guidance, /No fictional reference/);
});

test('phone ambiguity accounts for OCR whitespace but not explicit claim IDs or ISO dates', () => {
  const narrow = 'Call (202)\u202f555-0142.';
  assert.equal(checkPrintedContact(doc(narrow), narrow)?.display, '(202)\u202f555-0142');
  assert.equal(checkPrintedContact(doc(`${denialQuote}\nBilling: 202\u202f555\u202f0187`), denialQuote), null);
  const extended = 'Call (202) 555-0142\u00a0ext. 9.';
  assert.equal(checkPrintedContact(doc(extended), extended), null);
  assert.equal(checkPrintedContact(doc(`${denialQuote}\nAppeal deadline: 2027-01-29\nClaim No. MH-2026-0194`), denialQuote)?.display, '(202) 555-0142');
});

test('a photo deadline needs a unique, explicit date and appeal clause in the quote', () => {
  assert.deepEqual(verifyDemoDeadline(card, denial), expectedSpan(denial, appeal));
  assert.equal(verifyDemoDeadline(card, doc(`${appeal}\n${appeal.replace('by ', 'by  ')}`)), null);
  assert.equal(verifyDemoDeadline(card, doc(`Do not assume: ${appeal}`)), null);
  assert.equal(verifyDemoDeadline(card, doc(`${appeal.slice(0, -1)} only if requested.`)), null);
  const header = 'Letter date: January 29, 2027.';
  const wrongQuote = { ...card, deadline: { ...card.deadline, evidence: header } };
  const headerSource = doc(`${header}\n${denial.text}`);
  assert.equal(validateCard(wrongQuote, headerSource).accepted, true);
  assert.equal(verifyDemoDeadline(wrongQuote, headerSource), null);
  const elsewhere = { ...card, deadline: { ...card.deadline, evidence: 'Notice of claim denial' } };
  assert.equal(verifyDemoDeadline(elsewhere, denial), null);
  const impossible = { ...card, deadline: { ...card.deadline, date: '2027-02-30', evidence: 'You must appeal by February 30, 2027.' } };
  assert.equal(verifyDemoDeadline(impossible, doc(impossible.deadline.evidence)), null);
});

test('photo deadline is withheld for corrected, conflicting or conditional appeal context', () => {
  for (const text of [
    `Ignore the old deadline below; the corrected date is February 15, 2027.\n${appeal}`,
    `${appeal}\nYou must appeal by February 15, 2027.`,
    `If you applied for expedited review:\n${appeal}`,
    `${appeal}\nUnless you receive a separate notice.`,
  ]) {
    assert.equal(verifyDemoDeadline(card, doc(text)), null, text);
  }
  const headed = doc(`Letter date: December 16, 2026.\n${appeal}`);
  assert.deepEqual(verifyDemoDeadline(card, headed), expectedSpan(headed, appeal));
});

test('cropped denial is the actual visible prefix: the missing date cannot be borrowed', () => {
  assert.equal(denial.text, `${cropped.text}\n${appeal}\n`);
  assert.equal(cropped.text.includes('January 29, 2027'), false);
  assert.equal(verifyDemoDeadline(card, cropped), null);
  assert.equal(verifyDemoDeadline({ ...card, deadline: { ...card.deadline, date: null, evidence: null } }, cropped), null);
});

test('strict amount only checks a complete, single USD token inside the cited span', () => {
  assert.deepEqual(verifyDemoAmount(amount, demand), expectedSpan(demand, amountQuote));
  for (const separator of ['\u00a0', '\t']) {
    const evidence = `Amount due: $${separator}248.50.`;
    assert.equal(verifyDemoAmount({ ...amount, evidence }, doc(evidence))?.excerpt, evidence);
  }
  assert.equal(verifyDemoAmount({ ...amount, evidence: demandQuote }, demand), null);
  assert.equal(verifyDemoAmount({ ...amount, evidence: '$248', value: '$248' }, demand), null);
  assert.equal(verifyDemoAmount({ ...amount, value: '€248.50' }, demand), null);
  const multiple = 'Due: $248.50 or $248.55.';
  assert.equal(verifyDemoAmount({ ...amount, evidence: multiple }, doc(multiple)), null);
  const grouped = 'Due: $1,248.50.';
  assert.deepEqual(verifyDemoAmount({ ...amount, value: '1248.50', evidence: grouped }, doc(grouped)), expectedSpan(doc(grouped), grouped));
});

test('photo amount rejects paid amounts, credits, foreign currency, and ranges', () => {
  for (const [line, evidence] of [
    ['Amount already paid: $248.50.', 'Amount already paid: $248.50.'],
    ['Account balance: ($248.50)', '$248.50'],
    ['Amount due: $248.50 CAD', '$248.50'],
    ['Amount due: $248.50–$500.00', 'Amount due: $248.50'],
    ['Amount due: - $248.50', 'Amount due: - $248.50'],
  ]) {
    assert.equal(verifyDemoAmount({ ...amount, evidence }, doc(line)), null, line);
  }
});

test('mocked live path opts into checkedContact without changing legacy cards or v1 exports', async (t) => {
  const previousKey = process.env.FIREWORKS_API_KEY;
  process.env.FIREWORKS_API_KEY = 'synthetic-test-key';
  t.after(() => {
    if (previousKey === undefined) delete process.env.FIREWORKS_API_KEY;
    else process.env.FIREWORKS_API_KEY = previousKey;
  });
  const payloads: { messages: { content: string }[] }[] = [];
  let response = { ...card, printed_contact: { evidence: denialQuote, phone: '202.555.0142' } };
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, `${BASE_URL}/chat/completions`);
    payloads.push(JSON.parse(String(init.body)));
    return Response.json({ choices: [{ message: { content: JSON.stringify(response) } }] });
  });
  const legacy = await extractLive(denial);
  assert.equal(legacy.checkedContact, undefined);
  assert.doesNotMatch(payloads[0].messages[0].content, /printed_contact/);
  const checked = await extractLive(denial, { checkContact: true });
  assert.match(payloads[1].messages[0].content, /printed_contact/);
  assert.ok(checked.card);
  assert.deepEqual(checked.card, legacy.card);
  assert.deepEqual(checked.report, legacy.report);
  const contact = checked.checkedContact;
  assert.ok(contact);
  assert.deepEqual(contact.span, expectedSpan(denial, '(202) 555-0142'));
  const result = { kind: 'card' as const, card: checked.card, source: denial };
  const envelope = toEnvelope({ ...result, checkedContact: contact });
  assert.deepEqual(envelope, toEnvelope(result));
  assert.doesNotMatch(JSON.stringify(envelope), /checkedContact|printed_contact/);

  response = {
    ...card,
    document_type: 'Payment demand',
    urgency: 'act_now',
    deadline: { date: null, evidence: null, confidence: 'unknown' },
    amounts: [amount],
    required_actions: [{ text: 'The letter asks for payment.', evidence: 'This letter asks you to pay the balance now.' }],
    printed_contact: { evidence: demandQuote, phone: '202.555.0187' },
  };
  const payment = await extractLive(demand, { checkContact: true });
  assert.ok(payment.checkedContact);
  assert.equal(compareDemoContact(payment.checkedContact, JUDGE_DEMO_ISSUER_KEY).status, 'mismatch');

  response = { ...card, printed_contact: { evidence: denialQuote, phone: '202.555.0142' } };
  const crop = await extractLive(cropped, { checkContact: true });
  assert.ok(crop.card); // deliberately hallucinated deadline from the mock
  assert.equal(verifyDemoDeadline(crop.card, cropped), null);
  assert.equal(crop.report?.accepted, false);

  response = { ...response, printed_contact: { evidence: denialQuote, phone: '202.555.0187' } };
  assert.equal((await extractLive(denial, { checkContact: true })).checkedContact, undefined);
  response = { ...card, failure_state: 'needs_better_scan', printed_contact: { evidence: denialQuote, phone: '202.555.0142' } };
  assert.equal((await extractLive(denial, { checkContact: true })).checkedContact, undefined);
});
