#!/usr/bin/env node
/**
 * Owly V3 Case Investigation — Browser Acceptance Test (M4).
 *
 * Self-contained Playwright test with an in-process stubbed `createLiveServer`
 * (stubbed OCR + stubbed Fireworks — zero paid API calls) and a local Vite dev
 * server (`VITE_PLAINPAPER_JUDGE_PHOTO=1`).
 *
 * Exercises both desktop (1280x800) and mobile (390x844):
 *   1. Upload Bill A + Receipt B through real `POST /api/case/read` → match,
 *      target draft, citation inspect, full-page modal focus return, approval.
 *   2. Race test: replace approved Receipt B with a slow read of B, verify
 *      synchronous draft/approval withdrawal & live-region announcement BEFORE
 *      network resolves, then supersede with Receipt C while slow B is still
 *      in flight, release slow B late and verify late B cannot overwrite C →
 *      "Same amount, different reference." with only digit 6 (9 vs 8) marked.
 *   3. Restore Receipt B → verify fresh approval is required before export or
 *      print sheet mounts, then approve and verify `.case-print-sheet`.
 *   4. Keyboard-only navigation, axe-core WCAG 2.1 AA, high contrast + large
 *      text with zero horizontal overflow, Reading receipt timings, Clear case.
 *   5. V2 deep link `/?sample=en-insurance-denial-clean&fast=1` preservation.
 *
 * Usage:
 *   node scripts/case-acceptance.mjs [--out /tmp/plainpaper-v3-acceptance]
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

import { createLiveServer, LIVE_HOST } from './live-server.ts';

const require = createRequire(new URL('../app/package.json', import.meta.url));
const { chromium } = require('playwright');
const axePath = require.resolve('axe-core/axe.min.js');

function parseArgs(argv) {
  let outDir = process.env.CASE_ACCEPTANCE_OUT ?? '/tmp/plainpaper-v3-acceptance';
  let port = Number(process.env.CASE_ACCEPTANCE_PORT ?? 5191);
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--out' && argv[i + 1]) {
      outDir = argv[++i];
    } else if (argv[i] === '--port' && argv[i + 1]) {
      port = Number(argv[++i]);
    }
  }
  return { outDir, port };
}

const { outDir, port: vitePort } = parseArgs(process.argv);
const BASE_URL = `http://127.0.0.1:${vitePort}/`;

const SHEET_A_LINES = [
  'NORTH QUAY HOUSING',
  'FINAL PAYMENT NOTICE',
  'Notice ID: NQH-2026-99104',
  'Issued: 14 Dec 2026',
  'Due date: 18 Jan 2027',
  'Amount requested: EUR 1,240.00',
  'Payment reference: 842719',
  'Please quote the payment reference in any enquiry.',
];

const SHEET_B_LINES = [
  'HARBORVIEW BANK — TRANSFER RECEIPT',
  'Status: Completed',
  'Completed: 8 Dec 2026',
  'Recipient: North Quay Housing',
  'Amount: EUR 1,240.00',
  'Payment reference: 842719',
  'Bank Transaction ID: TXN-55820419',
  'Keep this receipt for your records.',
];

const SHEET_C_LINES = [
  'HARBORVIEW BANK — TRANSFER RECEIPT',
  'Status: Completed',
  'Completed: 8 Dec 2026',
  'Recipient: North Quay Housing',
  'Amount: EUR 1,240.00',
  'Payment reference: 842718',
  'Bank Transaction ID: 842719',
  'Keep this receipt for your records.',
];

const W = 900;
const H = 1100;
const TOP = 120;
const STEP = 78;
const LEFT = 72;

function buildSyntheticOcr(rawLines, pngBuffer) {
  const text = rawLines.join('\n');
  const lines = [];
  let cursor = 0;
  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];
    const start = cursor;
    const end = start + line.length;
    const width = Math.min(0.84, Math.max(0.24, (line.length * 16) / W));
    lines.push({
      start,
      end,
      rect: {
        x: Number((LEFT / W).toFixed(4)),
        y: Number(((TOP + i * STEP - 26) / H).toFixed(4)),
        width: Number(width.toFixed(4)),
        height: Number((40 / H).toFixed(4)),
      },
    });
    cursor = end + 1;
  }
  return {
    text,
    lines,
    width: W,
    height: H,
    imageBase64: pngBuffer.toString('base64'),
    mimeType: 'image/png',
    averageConfidence: 0.98,
  };
}

function extractFactsFromPrompt(docText) {
  const lines = docText.split('\n');
  const findLine = (prefix) => lines.find((l) => l.startsWith(prefix)) ?? null;

  if (docText.includes('FINAL PAYMENT NOTICE')) {
    const facts = [];
    const issuerLine = lines[0];
    if (issuerLine) {
      facts.push({ field: 'issuer', raw_value: issuerLine, label_quote: null, context_quote: issuerLine });
    }
    const noticeId = findLine('Notice ID: ');
    if (noticeId) {
      facts.push({
        field: 'transaction_id',
        raw_value: noticeId.slice('Notice ID: '.length),
        label_quote: 'Notice ID: ',
        context_quote: noticeId,
      });
    }
    const issued = findLine('Issued: ');
    if (issued) {
      facts.push({
        field: 'issue_date',
        raw_value: issued.slice('Issued: '.length),
        label_quote: 'Issued: ',
        context_quote: issued,
      });
    }
    const due = findLine('Due date: ');
    if (due) {
      facts.push({
        field: 'due_date',
        raw_value: due.slice('Due date: '.length),
        label_quote: 'Due date: ',
        context_quote: due,
      });
    }
    const amount = findLine('Amount requested: ');
    if (amount) {
      facts.push({
        field: 'amount',
        raw_value: amount.slice('Amount requested: '.length),
        label_quote: 'Amount requested: ',
        context_quote: amount,
      });
    }
    const ref = findLine('Payment reference: ');
    if (ref) {
      facts.push({
        field: 'payment_reference',
        raw_value: ref.slice('Payment reference: '.length),
        label_quote: 'Payment reference: ',
        context_quote: ref,
      });
    }
    return { detected_role: 'bill', facts };
  }

  const facts = [];
  const status = findLine('Status: ');
  if (status) {
    facts.push({
      field: 'payment_status',
      raw_value: status.slice('Status: '.length),
      label_quote: 'Status: ',
      context_quote: status,
    });
  }
  const completed = findLine('Completed: ');
  if (completed) {
    facts.push({
      field: 'completed_date',
      raw_value: completed.slice('Completed: '.length),
      label_quote: 'Completed: ',
      context_quote: completed,
    });
  }
  const recipient = findLine('Recipient: ');
  if (recipient) {
    facts.push({
      field: 'recipient',
      raw_value: recipient.slice('Recipient: '.length),
      label_quote: 'Recipient: ',
      context_quote: recipient,
    });
  }
  const amount = findLine('Amount: ');
  if (amount) {
    facts.push({
      field: 'amount',
      raw_value: amount.slice('Amount: '.length),
      label_quote: 'Amount: ',
      context_quote: amount,
    });
  }
  const ref = findLine('Payment reference: ');
  if (ref) {
    facts.push({
      field: 'payment_reference',
      raw_value: ref.slice('Payment reference: '.length),
      label_quote: 'Payment reference: ',
      context_quote: ref,
    });
  }
  const txn = findLine('Bank Transaction ID: ');
  if (txn) {
    facts.push({
      field: 'transaction_id',
      raw_value: txn.slice('Bank Transaction ID: '.length),
      label_quote: 'Bank Transaction ID: ',
      context_quote: txn,
    });
  }
  return { detected_role: 'receipt', facts };
}

async function waitFor(fn, label, timeout = 12_000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`Timed out waiting for: ${label}`);
}

async function generateDocumentPngs(browser) {
  const page = await browser.newPage({ viewport: { width: 1000, height: 1200 } });
  const encoded = await page.evaluate(
    ({ sheetA, sheetB, sheetC, W, H, TOP, STEP, LEFT }) => {
      function renderDoc(lines, accentLabel, tint) {
        const canvas = document.createElement('canvas');
        canvas.width = W;
        canvas.height = H;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, W, H);
        ctx.fillStyle = tint;
        ctx.fillRect(0, 0, W, 24);
        ctx.strokeStyle = '#d2cfc4';
        ctx.lineWidth = 2;
        ctx.strokeRect(24, 36, W - 48, H - 72);
        ctx.fillStyle = '#5d5a50';
        ctx.font = '18px Arial';
        ctx.fillText(accentLabel, LEFT, 76);
        lines.forEach((line, i) => {
          ctx.fillStyle = i === 0 ? '#16150f' : '#22211b';
          ctx.font = i === 0 ? 'bold 30px Arial' : line.startsWith('Payment reference:') ? 'bold 26px Courier New' : '24px Arial';
          ctx.fillText(line, LEFT, TOP + i * STEP);
        });
        return canvas.toDataURL('image/png').split(',')[1];
      }
      return {
        a: renderDoc(sheetA, 'FICTIONAL TEST NOTICE · SHEET A', '#16150f'),
        b: renderDoc(sheetB, 'FICTIONAL TEST RECEIPT · SHEET B', '#0b6b40'),
        bSlow: renderDoc(sheetB, 'FICTIONAL TEST RECEIPT · SHEET B (SLOW RACE)', '#0b6b40'),
        c: renderDoc(sheetC, 'FICTIONAL TEST RECEIPT · SHEET C', '#8a5300'),
      };
    },
    { sheetA: SHEET_A_LINES, sheetB: SHEET_B_LINES, sheetC: SHEET_C_LINES, W, H, TOP, STEP, LEFT },
  );
  await page.close();

  const makeEntry = (name, b64, rawLines) => {
    const buffer = Buffer.from(b64, 'base64');
    const sha = createHash('sha256').update(buffer).digest('hex');
    return {
      file: { name, mimeType: 'image/png', buffer },
      sha,
      ocr: buildSyntheticOcr(rawLines, buffer),
    };
  };

  return {
    a: makeEntry('sheet-a-bill.png', encoded.a, SHEET_A_LINES),
    b: makeEntry('sheet-b-receipt-842719.png', encoded.b, SHEET_B_LINES),
    bSlow: makeEntry('sheet-b-slow-842719.png', encoded.bSlow, SHEET_B_LINES),
    c: makeEntry('sheet-c-receipt-842718.png', encoded.c, SHEET_C_LINES),
  };
}

let proxyServer;
let viteProc;
let browser;

try {
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch();
  const docs = await generateDocumentPngs(browser);

  const ocrByDigest = new Map([
    [docs.a.sha, docs.a.ocr],
    [docs.b.sha, docs.b.ocr],
    [docs.bSlow.sha, docs.bSlow.ocr],
    [docs.c.sha, docs.c.ocr],
  ]);

  // Controllable hold gate for slow race testing (holds ONLY extractor call matching a specific ref/flag).
  let holdSlowRead = false;
  let slowHoldStarted = false;
  let releaseSlowRead = null;

  const stubOcr = async ({ buffer }) => {
    const digest = createHash('sha256').update(buffer).digest('hex');
    const hit = ocrByDigest.get(digest);
    if (!hit) {
      return {
        ok: false,
        code: 'ocr_empty',
        message: 'Unexpected image in acceptance stub.',
        recovery: ['Use generated test sheets.'],
        httpStatus: 200,
      };
    }
    return { ok: true, ...hit };
  };

  const stubFireworksFetch = async (_url, init) => {
    const payload = JSON.parse(String(init?.body ?? '{}'));
    const sys = payload.messages?.find((m) => m.role === 'system')?.content ?? '';
    const user = payload.messages?.find((m) => m.role === 'user')?.content ?? '';

    if (sys.includes('RED-TEAM SKEPTIC')) {
      return new Response(
        JSON.stringify({
          model: 'stub-case-skeptic',
          usage: { cost: 0 },
          choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ findings: [] }) } }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }

    const docText = user.split('<document>\n')[1]?.split('\n</document>')[0] ?? '';

    if (holdSlowRead && docText.includes('Payment reference: 842719') && docText.includes('TRANSFER RECEIPT')) {
      holdSlowRead = false;
      slowHoldStarted = true;
      await new Promise((resolveHold) => {
        releaseSlowRead = resolveHold;
      });
    }

    const extracted = extractFactsFromPrompt(docText);
    return new Response(
      JSON.stringify({
        model: 'stub-case-extractor',
        usage: { cost: 0 },
        choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(extracted) } }],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  };

  proxyServer = createLiveServer({
    photoEnabled: true,
    photoOcr: stubOcr,
    caseReadOptions: {
      apiKey: 'local-acceptance-stub-key',
      model: 'stub-case-extractor',
      skepticModel: 'stub-case-skeptic',
      fetchImpl: stubFireworksFetch,
      log: () => {},
    },
  });
  proxyServer.listen(0, LIVE_HOST);
  await once(proxyServer, 'listening');
  const proxyPort = String(proxyServer.address().port);

  viteProc = spawn(
    'npm',
    ['--prefix', 'app', 'run', 'dev', '--', '--port', String(vitePort), '--strictPort'],
    {
      env: { ...process.env, VITE_PLAINPAPER_JUDGE_PHOTO: '1', PLAINPAPER_PROXY_PORT: proxyPort },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  let viteStderr = '';
  viteProc.stderr.setEncoding('utf8').on('data', (chunk) => {
    viteStderr += chunk;
  });

  await waitFor(async () => {
    if (viteProc.exitCode !== null) {
      throw new Error(`Vite exited early (${viteProc.exitCode}): ${viteStderr}`);
    }
    try {
      const res = await fetch(BASE_URL);
      return res.ok;
    } catch {
      return false;
    }
  }, `Vite dev server on ${BASE_URL}`);

  const summary = [];

  for (const vp of [
    { name: 'desktop', width: 1280, height: 800 },
    { name: 'mobile', width: 390, height: 844 },
  ]) {
    const page = await browser.newPage({
      viewport: { width: vp.width, height: vp.height },
      reducedMotion: 'reduce',
    });
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    // 1. The single-pair Case Workspace stays reachable by its deep link.
    //    (The intake entry now opens multi-receipt triage: scripts/triage-acceptance.mjs.)
    await page.goto(`${BASE_URL}app?mode=case`, { waitUntil: 'networkidle' });
    await page.getByRole('heading', { name: 'Does this receipt belong to this bill?' }).waitFor();
    assert.ok(page.url().includes('?mode=case'), 'Expected ?mode=case in URL');
    assert.equal(await page.getByText(/OCR runs locally on this Mac/i).isVisible(), true);
    assert.equal(await page.getByText('Only the issuer can confirm your balance.').first().isVisible(), true);

    // 2. Upload Bill A through real /api/case/read
    await page.getByLabel('Upload bill photo').setInputFiles(docs.a.file);
    await page.getByRole('heading', { name: 'Add a receipt to compare.' }).waitFor({ timeout: 10_000 });
    assert.equal(
      await page.locator('[data-slot-role="bill"] [data-provenance="live"]').isVisible(),
      true,
      'Bill must carry Live reading provenance badge',
    );

    // 3. Upload Receipt B through real /api/case/read → match_ready
    await page.getByLabel('Upload receipt photo').setInputFiles(docs.b.file);
    await page.getByRole('heading', { name: 'The details match. Was it credited?' }).waitFor({ timeout: 10_000 });
    assert.equal(
      await page.locator('[data-slot-role="receipt"] [data-provenance="live"]').isVisible(),
      true,
      'Receipt must carry Live reading provenance badge',
    );

    // Verify target draft text & export locked until approved
    const draftProse = await page.locator('.case-draft-prose').innerText();
    assert.match(draftProse, /Your notice dated 14 December requests €1,240 under reference 842719\./);
    assert.match(draftProse, /My receipt dated 8 December shows the same amount and payment reference\./);
    assert.match(draftProse, /Could you confirm whether the payment was credited and what balance, if any, remains\?/);
    assert.equal(await page.getByRole('button', { name: 'Copy reply' }).isDisabled(), true);
    assert.equal(await page.getByRole('button', { name: 'Print / Save PDF' }).isDisabled(), true);
    assert.equal(await page.locator('.case-print-sheet').count(), 0, 'Print sheet must not exist before approval');

    // Click citation [2] and verify Expand full page modal + Escape focus return
    await page.getByRole('button', { name: /Inspect source 2/ }).click();
    const expandReceiptBtn = page.locator('[data-crop-role="receipt"]').getByRole('button', { name: /Expand full page/ });
    await expandReceiptBtn.click();
    await page.getByRole('dialog').waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await page.getByRole('dialog').count(), 0);
    assert.equal(
      await expandReceiptBtn.evaluate((el) => el === document.activeElement),
      true,
      'Closing full-page modal must restore focus to its trigger button',
    );

    // Approve draft
    await page.getByRole('checkbox', { name: /I have reviewed this draft against both documents/ }).check();
    assert.equal(await page.getByRole('button', { name: 'Copy reply' }).isDisabled(), false);
    assert.equal(await page.getByRole('button', { name: 'Print / Save PDF' }).isDisabled(), false);
    assert.equal(await page.locator('.case-print-sheet').count(), 1, 'Approved print sheet must mount in DOM');

    await page.evaluate(() => window.scrollTo({ top: 0 }));
    await page.screenshot({ path: resolve(outDir, `${vp.name}-ab-match.png`), fullPage: false });

    // 4. Race test: replace approved B with slow B2, verify synchronous withdrawal BEFORE network finishes,
    //    then supersede with C while slow B2 is still in flight, then release slow B2 late!
    holdSlowRead = true;
    slowHoldStarted = false;
    releaseSlowRead = null;

    await page.getByLabel('Upload receipt photo').setInputFiles(docs.bSlow.file);
    await waitFor(() => slowHoldStarted, 'slow receipt B request held in stub upstream');

    // Synchronously while slow read is still pending: old draft & approval MUST already be gone!
    assert.equal(
      await page.locator('[data-draft-ready="false"]').count(),
      1,
      'Old draft must vanish synchronously before replacement response arrives',
    );
    assert.equal(await page.locator('.case-print-sheet').count(), 0, 'Print sheet must vanish synchronously');
    assert.equal(await page.getByRole('button', { name: 'Copy reply' }).count(), 0, 'Export controls must vanish synchronously');
    const liveRegionText = await page.locator('[data-case-live-region="true"]').textContent();
    assert.match(liveRegionText ?? '', /Previous approval and draft were withdrawn/i);

    // Now replace receipt with C while slow B2 is STILL pending!
    await page.getByLabel('Upload receipt photo').setInputFiles(docs.c.file);
    await page.getByRole('heading', { name: 'Same amount, different reference.' }).waitFor({ timeout: 10_000 });
    await page.getByText(/matching number on the receipt is a transaction ID/).first().waitFor({ timeout: 5000 });

    // Now release the late slow B2 response and wait briefly — it MUST NOT overwrite C!
    releaseSlowRead?.();
    await page.waitForTimeout(350);

    assert.equal(
      await page.getByRole('heading', { name: 'Same amount, different reference.' }).isVisible(),
      true,
      'Late slow B response must never overwrite newer C result',
    );
    assert.equal(await page.locator('.case-print-sheet').count(), 0);
    assert.equal(await page.locator('[data-draft-ready="false"]').count(), 1);

    // Verify ONLY digit 6 is highlighted: '9' on bill and '8' on receipt
    const billDiffChars = await page.locator('[data-crop-role="bill"] [data-diff-char="true"]').allInnerTexts();
    const receiptDiffChars = await page.locator('[data-crop-role="receipt"] [data-diff-char="true"]').allInnerTexts();
    assert.deepEqual(billDiffChars, ['9'], 'Bill must highlight only differing digit 9');
    assert.deepEqual(receiptDiffChars, ['8'], 'Receipt must highlight only differing digit 8');
    assert.equal(
      await page.getByText('Digit 6 differs: 9 on bill versus 8 on receipt.').first().isVisible(),
      true,
      'Explicit text/SR diff description must be visible',
    );

    await page.locator('.case-compare').evaluate((el) => el.scrollIntoView({ block: 'start' }));
    await page.screenshot({ path: resolve(outDir, `${vp.name}-ac-mismatch.png`), fullPage: false });

    // 5. Restore Receipt B → fresh approval MUST be required!
    await page.getByLabel('Upload receipt photo').setInputFiles(docs.b.file);
    await page.getByRole('heading', { name: 'The details match. Was it credited?' }).waitFor({ timeout: 10_000 });
    const approveBox = page.getByRole('checkbox', { name: /I have reviewed this draft against both documents/ });
    assert.equal(await approveBox.isChecked(), false, 'Restoring B must require fresh approval');
    assert.equal(await page.getByRole('button', { name: 'Copy reply' }).isDisabled(), true);
    assert.equal(await page.locator('.case-print-sheet').count(), 0);

    await approveBox.check();
    assert.equal(await page.locator('.case-print-sheet').count(), 1);
    assert.match(await page.locator('.case-print-sheet').textContent(), /842719/);

    // Verify @media print renders ONLY .case-print-sheet and hides app chrome & screen-only UI
    await page.emulateMedia({ media: 'print' });
    assert.equal(await page.locator('.case-print-sheet').isVisible(), true, 'Print sheet must be visible in print media');
    assert.equal(await page.locator('.topbar').isVisible(), false, 'Topbar must be hidden in print media');
    assert.equal(await page.locator('.case-review-screen').isVisible(), false, 'Screen review panel must be hidden in print media');
    await page.emulateMedia({ media: 'screen' });

    // Verify expandable Reading receipt displays timings & routed models
    await page.locator('details.case-receipt summary').click();
    const receiptText = await page.locator('details.case-receipt').innerText();
    assert.match(receiptText, /stub-case-extractor/);
    assert.match(receiptText, /stub-case-skeptic/);
    assert.match(receiptText, /ms/);

    // 6. High contrast + Larger text + zero horizontal overflow + axe WCAG 2.1 AA
    await page.getByRole('button', { name: 'Display' }).click();
    await page.getByRole('switch', { name: /High contrast/ }).click();
    await page.getByRole('switch', { name: /Larger text/ }).click();
    await page.keyboard.press('Escape');

    assert.equal(await page.evaluate(() => document.documentElement.dataset.contrast), 'high');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.textsize), 'large');
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth),
      false,
      `${vp.name} viewport overflowed horizontally under high contrast + large text`,
    );

    await page.addScriptTag({ path: axePath });
    const axeViolations = await page.evaluate(async () => {
      const result = await window.axe.run({ runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa'] });
      return result.violations.map((v) => ({ id: v.id, nodes: v.nodes.length }));
    });
    assert.deepEqual(axeViolations, [], `${vp.name} axe violations: ${JSON.stringify(axeViolations)}`);

    // Reset display prefs for clean state
    await page.getByRole('button', { name: 'Display' }).click();
    await page.getByRole('switch', { name: /High contrast/ }).click();
    await page.getByRole('switch', { name: /Larger text/ }).click();
    await page.keyboard.press('Escape');

    // 7. Keyboard activation of Clear case → resets everything & moves focus to heading
    const clearBtn = page.getByRole('button', { name: 'Clear case' });
    await clearBtn.focus();
    await page.keyboard.press('Enter');
    await page.getByRole('heading', { name: 'Does this receipt belong to this bill?' }).waitFor();
    assert.equal(await page.locator('.case-print-sheet').count(), 0);
    assert.equal(await page.locator('.case-draft-prose').count(), 0);
    await waitFor(
      () => page.locator('[data-view-heading]').evaluate((el) => el === document.activeElement),
      'Clear case focuses workspace heading',
    );

    // 8. V2 deep link preservation
    await page.goto(`${BASE_URL}?sample=en-insurance-denial-clean&fast=1`, { waitUntil: 'networkidle' });
    await page.locator('#card-title').waitFor({ timeout: 5_000 });
    assert.match(await page.locator('main').innerText(), /2027/);

    assert.deepEqual(pageErrors, [], `Unexpected page errors on ${vp.name}: ${pageErrors.join('; ')}`);
    await page.close();

    summary.push({
      viewport: `${vp.width}x${vp.height}`,
      abMatch: 'pass',
      raceInvalidation: 'pass',
      digit6Highlighted: 'pass',
      restoreFreshApproval: 'pass',
      axeWcag21aa: 'pass',
      clearCaseFocus: 'pass',
      v2DeepLink: 'pass',
    });
    console.log(`PASS ${vp.name} (${vp.width}x${vp.height}) — A+B match, race invalidation -> C (9 vs 8), restore B fresh approval, axe 0 violations, Clear case, V2 deep link`);
  }

  const reportPath = resolve(outDir, 'case-acceptance-report.json');
  await writeFile(reportPath, JSON.stringify({ ok: true, outDir, summary }, null, 2) + '\n');
  console.log(`PASS V3 case acceptance complete. Screenshots & report: ${outDir}`);
} finally {
  await browser?.close();
  viteProc?.kill();
  proxyServer?.closeAllConnections?.();
  proxyServer?.close();
}
