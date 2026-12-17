#!/usr/bin/env node
/**
 * Owly unified journey — browser acceptance test (#10, Decision 0005).
 *
 * The no-key judge path, in a real browser, on desktop (1280x800) and mobile
 * (390x844). No OCR, no proxy, no model call: samples only.
 *
 *   1. Vet the sample final notice (V2 card), step 1 is current.
 *   2. "I already paid" hands the notice to receipt triage without re-upload.
 *   3. The four-receipt sample stack resolves: B match (in use), C "right
 *      digits, wrong field", D retake (cropped), E conflict (prior period).
 *   4. Approve the reply, swap B for decoy C: draft and approval withdrawn
 *      synchronously, export controls gone. Restore B: fresh review required.
 *   5. ΕΛ flips the verdict copy; the drafted reply stays English.
 *   6. The stepper returns to the vetted notice.
 *   7. axe WCAG 2.1 AA has zero violations; no horizontal overflow, also with
 *      larger text and high contrast.
 *
 * Usage: node scripts/triage-acceptance.mjs [--port 5196]
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';

const require = createRequire(new URL('../app/package.json', import.meta.url));
const { chromium } = require('playwright');
const axePath = require.resolve('axe-core/axe.min.js');

const portArg = process.argv.indexOf('--port');
const port = Number(portArg > -1 ? process.argv[portArg + 1] : process.env.TRIAGE_ACCEPTANCE_PORT ?? 5196);
const BASE_URL = `http://127.0.0.1:${port}/`;
const outDir = process.env.TRIAGE_ACCEPTANCE_OUT ?? '/tmp/plainpaper-triage-acceptance';

async function waitFor(fn, label, timeout = 15_000) {
  const start = Date.now();
  for (;;) {
    if (await fn()) return;
    if (Date.now() - start > timeout) throw new Error(`Timed out waiting for ${label}`);
    await new Promise((r) => setTimeout(r, 150));
  }
}

async function axeViolations(page) {
  await page.addScriptTag({ path: axePath });
  return page.evaluate(async () => {
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const result = await window.axe.run({ runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa'] });
    return result.violations.map((v) => ({ id: v.id, nodes: v.nodes.length, target: v.nodes[0]?.target }));
  });
}

async function noOverflow(page, label) {
  const { scroll, inner } = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, inner: window.innerWidth }));
  assert.ok(scroll <= inner + 1, `${label}: horizontal overflow (${scroll} > ${inner})`);
}

let vite;
let browser;
try {
  await mkdir(outDir, { recursive: true });
  vite = spawn('npm', ['--prefix', 'app', 'run', 'dev', '--', '--port', String(port), '--strictPort', '--host', '127.0.0.1'], {
    env: { ...process.env, VITE_PLAINPAPER_JUDGE_PHOTO: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let viteErr = '';
  vite.stderr.setEncoding('utf8').on('data', (c) => { viteErr += c; });
  await waitFor(async () => {
    if (vite.exitCode !== null) throw new Error(`Vite exited early (${vite.exitCode}): ${viteErr}`);
    try { return (await fetch(BASE_URL)).ok; } catch { return false; }
  }, `Vite on ${BASE_URL}`);

  browser = await chromium.launch();
  for (const vp of [
    { name: 'desktop', width: 1280, height: 800 },
    { name: 'mobile', width: 390, height: 844 },
  ]) {
    const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height }, reducedMotion: 'reduce' });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    // 1. Vet the notice.
    await page.goto(`${BASE_URL}app?sample=en-final-notice-north-quay&fast=1`, { waitUntil: 'networkidle' });
    await page.getByRole('heading', { level: 1, name: /Final payment notice from North Quay Housing/ }).waitFor();
    assert.equal(await page.locator('.step-btn[aria-current="step"]').innerText().then((t) => /Vet the notice|Notice/.test(t)), true);

    // 2. Hand off without re-upload.
    await page.getByRole('button', { name: /I already paid: check my receipts/ }).click();
    await page.getByRole('heading', { level: 1, name: 'Which receipt pays this notice?' }).waitFor();
    assert.ok((await page.locator('.notice-bar').innerText()).includes('842719'), 'notice bar shows the bill reference');

    // 3. Sample stack.
    await page.getByRole('button', { name: /Add the four sample receipts/ }).click();
    await waitFor(async () => (await page.locator('.rc[data-status]').count()) === 4, 'four receipt cards');
    const card = (name) => page.locator('.rc[data-status]').filter({ has: page.getByRole('heading', { name, exact: true }) });
    assert.equal(await card('Receipt B').getAttribute('data-status'), 'match_ready');
    assert.equal(await card('Receipt B').getByRole('button', { name: 'In use' }).getAttribute('aria-pressed'), 'true');
    assert.equal(await card('Receipt C').getAttribute('data-status'), 'conflict');
    assert.match(await card('Receipt C').innerText(), /Right digits, wrong field/);
    assert.equal(await card('Receipt D').getAttribute('data-status'), 'insufficient');
    assert.equal(await card('Receipt E').getAttribute('data-status'), 'conflict');
    assert.match(await page.locator('.ledger').innerText(), /No OCR and no model call/);
    await page.getByRole('heading', { level: 1, name: 'The details match. Was it credited?' }).waitFor();

    // 4. Approve, swap to decoy C, restore B.
    await page.getByRole('checkbox', { name: /I have reviewed this draft/ }).check();
    await page.getByRole('button', { name: /Copy reply/ }).waitFor();
    assert.equal(await page.getByRole('button', { name: /Copy reply/ }).isEnabled(), true, 'copy enabled after approval');
    await page.locator('.demo-kit > summary').click();
    await page.getByRole('button', { name: 'Swap B for decoy C' }).click();
    // Synchronous: the very next frame has no approval and no export controls.
    assert.equal(await page.getByRole('checkbox', { name: /I have reviewed this draft/ }).count(), 0, 'approval control gone after swap');
    assert.equal(await page.getByRole('button', { name: /Copy reply/ }).count(), 0, 'no export after swap');
    assert.equal(await page.locator('.withdrawn').isVisible(), true, 'withdrawn note visible');
    await page.getByRole('button', { name: 'Restore B' }).click();
    await page.getByRole('checkbox', { name: /I have reviewed this draft/ }).waitFor();
    assert.equal(await page.getByRole('checkbox', { name: /I have reviewed this draft/ }).isChecked(), false, 'restore needs fresh review');

    // 5. Greek verdict, English draft.
    await page.getByRole('radio', { name: 'Ελληνικά' }).click();
    assert.match(await page.locator('.triage-title').innerText(), /[Α-Ωα-ω]/, 'verdict headline in Greek');
    assert.match(await card('Receipt B').innerText(), /Ταιριάζει/);
    assert.match(await page.locator('#triage-reply').innerText(), /Could you confirm whether the payment was credited/);
    await page.screenshot({ path: `${outDir}/${vp.name}-triage.png`, fullPage: true });

    // 7. Accessibility in the default, larger-text and high-contrast views.
    await page.getByRole('radio', { name: 'English' }).click();
    assert.deepEqual(await axeViolations(page), [], `${vp.name} axe`);
    await noOverflow(page, `${vp.name} default`);
    await page.getByRole('button', { name: 'Display' }).click();
    await page.getByRole('switch', { name: /Larger text/ }).click();
    await page.getByRole('switch', { name: /High contrast/ }).click();
    await page.keyboard.press('Escape');
    await noOverflow(page, `${vp.name} large + high contrast`);
    assert.deepEqual(await axeViolations(page), [], `${vp.name} axe high contrast`);
    await page.getByRole('button', { name: 'Display' }).click();
    await page.getByRole('switch', { name: /Larger text/ }).click();
    await page.getByRole('switch', { name: /High contrast/ }).click();
    await page.keyboard.press('Escape');

    // 6. Back to the vetted notice through the stepper.
    await page.locator('.stepper').getByRole('button', { name: /Vet the notice|Notice/ }).click();
    await page.getByRole('heading', { level: 1, name: /Final payment notice from North Quay Housing/ }).waitFor();
    // ...and forward again: the same check, still holding all four receipts.
    await page.locator('.stepper').getByRole('button', { name: /Check receipts|Receipts/ }).click();
    await page.getByRole('heading', { level: 1, name: 'The details match. Was it credited?' }).waitFor();
    assert.equal(await page.locator('.rc[data-status]').count(), 4, 'receipts kept across stepper moves');

    assert.deepEqual(errors, [], `${vp.name} page errors`);
    console.log(`PASS ${vp.name} (${vp.width}x${vp.height}): vet notice → I already paid → 4-receipt triage → approve → swap C withdraws → restore B needs review → ΕΛ verdict, English draft → axe 0 → back to notice and forward, receipts kept`);
    await page.close();
  }
  console.log(`PASS unified journey acceptance. Screenshots: ${outDir}`);
} finally {
  await browser?.close();
  vite?.kill();
}
