// Drives the existing local demo with keyboard events only. Playwright is supplied
// by the operator; this evidence does not add it as a project dependency.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const url = new URL(process.env.DEMO_URL || 'http://127.0.0.1:43828/');
assert.equal(url.hostname, '127.0.0.1', 'Use the local preview only');
const capture = (name) => fileURLToPath(new URL(`${name}.png`, import.meta.url));
const stamp = () => new Date().toISOString();
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block' });
  const requests = [];
  await context.route('**/*', (route) => {
    const request = route.request();
    requests.push({ method: request.method(), url: request.url() });
    return request.method() === 'GET' && new URL(request.url()).origin === url.origin
      ? route.continue()
      : route.abort();
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const key = (name) => page.keyboard.press(name);
  const draft = page.getByRole('region', { name: 'Next step: draft your appeal' });
  const approval = (label) => draft.getByRole('checkbox', { name: label });
  const traces = new Set();

  async function tabTo(target, label) {
    await target.waitFor({ state: 'visible' });
    for (let tabs = 0; tabs <= 55; tabs++) {
      if (await target.evaluate((el) => document.activeElement === el)) {
        console.log(`  Tab ×${tabs} → ${label}`);
        return;
      }
      if (tabs < 55) await key('Tab');
    }
    throw new Error(`Keyboard could not reach: ${label}`);
  }

  async function run(name, { leaveReason = false, leaveDraftApproval = false } = {}) {
    console.log(`\n${stamp()} [BROWSER] ${name}`);
    await tabTo(page.getByRole('button', { name: /Insurance denial, clean scan/ }), 'Insurance denial, clean scan');
    await key('Enter');
    await page.getByText('Verified · 6/6 facts', { exact: true }).waitFor();
    console.log('  Enter → action card: Verified · 6/6 facts');
    await tabTo(draft.getByRole('button', { name: 'Start guided draft' }), 'Start guided draft');
    await key('Enter');
    const claim = draft.getByRole('textbox', { name: /^Claim number/ });
    const deadline = draft.getByRole('textbox', { name: /^Deadline for this appeal/ });
    assert.equal(await claim.inputValue(), 'MB-2026-118734');
    assert.equal(await deadline.inputValue(), '2027-01-14');
    assert.equal(await approval(/I have read the whole draft/).isChecked(), false, 'Draft should start fresh');
    for (const label of [/approve this value for “Claim number”/, /approve this value for “Deadline for this appeal”/]) {
      const checkbox = approval(label);
      await tabTo(checkbox, label.source);
      assert.equal(await checkbox.isChecked(), false);
      await key('Space');
      assert.equal(await checkbox.isChecked(), true);
    }
    const reason = draft.getByRole('textbox', { name: 'Why you disagree' });
    assert.equal(await reason.inputValue(), '');
    if (!leaveReason) {
      await tabTo(reason, 'Why you disagree');
      await page.keyboard.type('The treatment dates were inside my benefit period.');
      await tabTo(approval(/approve this value for “Why you disagree”/), 'Approve reason');
      await key('Space');
    }
    assert.equal(await draft.getByRole('textbox', { name: /Phone number for questions/ }).inputValue(), '');
    assert.equal(await approval(/approve this value for “Phone number for questions”/).isChecked(), false);
    if (!leaveDraftApproval) {
      await tabTo(approval(/I have read the whole draft/), 'Approve whole draft');
      await key('Space');
    }
    await tabTo(draft.getByRole('button', { name: 'Check my draft' }), 'Check my draft');
    if (name.startsWith('clean')) await page.screenshot({ path: capture(`${name}-review`), animations: 'disabled' });
    await key('Enter');
    const expectedStop = leaveReason ? 'Stopped: these required parts are not filled yet — Why you disagree.'
      : leaveDraftApproval ? 'Nothing is submitted without your approval, and PlainPaper never presses submit for you.'
      : 'The draft is ready. PlainPaper stops here — you send it yourself.';
    const status = draft.getByRole('status');
    await status.getByText(expectedStop, { exact: true }).waitFor();
    console.log(`  Enter → ${await status.getByRole('heading').innerText()}: ${expectedStop}`);
    assert.equal(await draft.getByRole('button', { name: /^submit|^send/i }).count(), 0);
    const summary = status.locator('summary');
    await tabTo(summary, 'Receipt');
    await key('Enter');
    assert.equal(await summary.evaluate((el) => el.parentElement.open), true);
    const trace = await summary.innerText();
    assert.match(trace, /Trace pp-/);
    assert.equal(traces.has(trace), false);
    traces.add(trace);
    const receipt = await status.locator('li').allInnerTexts();
    assert(receipt.some((line) => /Submitted:\s*no/.test(line)));
    assert(receipt.some((line) => /Blocked.*fill:contact_phone/.test(line)));
    if (leaveReason) {
      assert(receipt.some((line) => /Blocked.*fill:reason/.test(line)));
      assert(!receipt.some((line) => /submit:/.test(line)));
    } else {
      assert(receipt.some((line) => /Allowed.*fill:reason/.test(line)));
      assert(receipt.some((line) => /Blocked.*submit:/.test(line)));
    }
    console.log(`  ${trace.replace(/\s+/g, ' ').trim()}`);
    for (const line of receipt) console.log(`    ${line.replace(/\s+/g, ' ').trim()}`);
    await status.screenshot({ path: capture(`${name}-stop`), animations: 'disabled' });
    console.log(`  ${stamp()} PASS ${name}`);
  }

  async function newLetter() {
    await tabTo(page.getByRole('button', { name: 'New letter' }), 'New letter (normal UI reset)');
    await key('Enter');
  }

  console.log(`${stamp()} Chromium ${browser.version()} · ${url.origin} · keyboard: Tab, Enter, Space, text`);
  await page.goto(url.href);
  await run('clean-1');
  await newLetter();
  await run('clean-2');
  await newLetter();
  await run('missing-information', { leaveReason: true });
  await newLetter();
  await run('without-approval', { leaveDraftApproval: true });
  assert.deepEqual(errors, []);
  assert(requests.length > 0 && requests.every(({ method, url: requestUrl }) =>
    method === 'GET' && new URL(requestUrl).origin === url.origin));
  console.log(`\n${stamp()} PASS: ${requests.length} requests, all local GETs; no page errors, no sends.`);
} finally {
  await browser.close();
}
