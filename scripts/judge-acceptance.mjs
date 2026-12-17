#!/usr/bin/env node
// macOS acceptance: actual browser upload, local /api/photo and Vision OCR.
// Only Fireworks is mocked. Start Vite on loopback with
// VITE_PLAINPAPER_JUDGE_PHOTO=1; leave port 8787 unoccupied.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { once } from 'node:events';
import { execFileSync } from 'node:child_process';
import { DEFAULT_HELPER_BUILD_TIMEOUT_MS } from './lib/intake-helper.ts';
import { DEFAULT_OCR_TIMEOUT_MS } from './lib/photo-ocr.ts';

const require = createRequire(new URL('../app/package.json', import.meta.url));
const { chromium } = require('playwright');
const axePath = require.resolve('axe-core/axe.min.js');
const base = new URL(process.argv[2] ?? 'http://127.0.0.1:5188/');
assert.equal(process.platform, 'darwin', 'Acceptance requires real macOS Vision OCR');
assert.equal(base.hostname, '127.0.0.1', 'Use IPv4 loopback for the browser origin');
assert.equal(base.protocol, 'http:');
const mode = 'real OCR / mocked upstream';
const model = 'judge-acceptance-mocked-upstream';
const deadline = 'You must appeal by January 29, 2027.';
const amount = 'Amount due: $248.50.';
const wrongValue = '$987.65';
const names = ['full-denial', 'payment-demand', 'cropped-denial'];
const [fullText, paymentText, cropText] = await Promise.all(names.map((name) =>
  readFile(new URL(`../evaluation/fixtures/judge-demo/${name}.txt`, import.meta.url), 'utf8')));
assert.equal(fullText, `${cropText}\n${deadline}\n`);

let upstreamMode = 'ok';
const upstreamCalls = [];
let skepticCalls = 0;
const upstreamErrors = [];
let unblock;
const mock = createServer(async (req, res) => {
  try {
    assert.equal(req.url, '/chat/completions');
    assert.equal(req.headers.authorization, 'Bearer local-test-key-not-a-credential');
    let bytes = '';
    for await (const chunk of req) bytes += chunk;
    const { messages } = JSON.parse(bytes);
    const prompt = messages.find((message) => message.role === 'user').content;
    // V2 runs a parallel skeptic on every read. Answer it with no findings and
    // keep it out of upstreamCalls, which counts extractions only.
    if (/RED-TEAM SKEPTIC/.test(messages.find((message) => message.role === 'system')?.content ?? '')) {
      skepticCalls++;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ model, choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ findings: [] }) } }] }));
      return;
    }
    const source = prompt.split('<document>\n')[1]?.split('\n</document>')[0];
    const compact = source.replace(/\s+/g, ' ');
    assert.ok(/MAPLE\s+HARBOR/i.test(compact), 'Expected actual OCR of the synthetic page');
    assert.ok(!/image_base64|"rect"/.test(prompt), 'Geometry must stay out of the prompt');
    const payment = /Payment\s+demand/i.test(compact);
    const digits = payment ? '0187' : '0142';
    const evidence = source.split('\n').find((line) => {
      const tight = line.replace(/\s+/g, '');
      return tight.includes(`555-${digits}`) || tight.includes(`555${digits}`);
    });
    assert.ok(evidence, 'Vision did not read the expected fictional phone');
    const phone = evidence.match(/\(?\s*202\s*\)?[\s.\-]*555[\s.\-]*\d{4}/)?.[0] ??
      (payment ? '(202) 555-0187' : '(202) 555-0142');
    const hasDeadline = compact.includes(deadline);
    upstreamCalls.push({ payment, hasDeadline, mode: upstreamMode });
    if (upstreamMode === 'fail') { res.writeHead(503).end(); return; }
    if (upstreamMode === 'hold') await new Promise((resolve) => { unblock = resolve; });
    const card = {
      document_type: 'Synthetic acceptance read',
      // Intentionally unsupported across nested prose even when a real amount exists.
      summary_plain_language: `Pay ${wrongValue} by January 29, 2027.`,
      urgency: 'act_now',
      deadline: { date: '2027-01-29', evidence: deadline, confidence: 'high' },
      amounts: payment ? [
        { label: 'Amount due', value: '$248.50', evidence: amount, confidence: 'high' },
        { label: 'Balance due', value: wrongValue, evidence: amount, confidence: 'high' },
      ] : [],
      sender: { name: 'Untrusted model sender different from demo context', evidence: 'MAPLE HARBOR HEALTH PLAN' },
      required_actions: [{ text: `Pay ${wrongValue} now.`, evidence }],
      things_not_to_do: [], consequence_if_ignored: null, warning_signs: [wrongValue],
      questions_for_a_human: [], uncertainties: [], failure_state: 'none',
      printed_contact: { phone, evidence },
    };
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ model, choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(card) } }] }));
  } catch (error) {
    upstreamErrors.push(error);
    res.writeHead(500).end();
  }
});

async function waitFor(fn, label, timeout = 8_000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    if (await fn()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Timed out: ${label}`);
}

// Export an actual raster. Crop by cutting the already-drawn page above the
// last line, and encode the other denial sideways with EXIF Orientation=6.
async function rasterize(page) {
  const raster = await page.evaluate(({ fullText, paymentText }) => {
    const W = 1350, H = 1550, top = 160, step = 94;
    function pageFor(text) {
      const canvas = document.createElement('canvas');
      canvas.width = W; canvas.height = H;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#111'; ctx.font = '26px Arial';
      text.trimEnd().split('\n').forEach((line, i) => ctx.fillText(line, 85, top + step * i));
      return canvas;
    }
    const full = pageFor(fullText);
    const cropped = document.createElement('canvas');
    cropped.width = W; cropped.height = top + step * (fullText.trimEnd().split('\n').length - 2);
    cropped.getContext('2d').drawImage(full, 0, 0); // canvas clips the already-drawn raster
    const rotated = document.createElement('canvas');
    rotated.width = H; rotated.height = W;
    const ctx = rotated.getContext('2d');
    ctx.translate(0, W); ctx.rotate(-Math.PI / 2); ctx.drawImage(full, 0, 0);
    return {
      jpeg: rotated.toDataURL('image/jpeg', 0.96).split(',')[1],
      payment: pageFor(paymentText).toDataURL().split(',')[1],
      cropped: cropped.toDataURL().split(',')[1],
      W, H, deadlineY: (top + step * (fullText.trimEnd().split('\n').length - 1)) / H,
    };
  }, { fullText, paymentText });
  const jpeg = Buffer.from(raster.jpeg, 'base64');
  assert.equal(jpeg.readUInt16BE(0), 0xffd8);
  const exif = Buffer.from('ffe1002245786966000049492a0008000000010012010300010000000600000000000000', 'hex');
  function file(name, mimeType, buffer) { return { name, mimeType, buffer }; }
  return { ...raster,
    denialFile: file('full-denial-exif-6.jpg', 'image/jpeg', Buffer.concat([jpeg.subarray(0, 2), exif, jpeg.subarray(2)])),
    paymentFile: file('payment-demand.png', 'image/png', Buffer.from(raster.payment, 'base64')),
    cropFile: file('cropped-denial.png', 'image/png', Buffer.from(raster.cropped, 'base64')),
  };
}

async function upload(page, file) {
  await page.getByLabel('Upload photo').setInputFiles(file);
  await page.getByRole('heading', { name: 'Check this photo before reading' }).waitFor();
  const response = page.waitForResponse((r) => r.url() === new URL('/api/photo', base).href && r.request().method() === 'POST', { timeout: 60_000 });
  await page.getByRole('button', { name: 'Read this photo' }).click();
  return { response };
}

async function keyboardActivate(page, button) {
  await waitFor(() => page.locator('[data-view-heading]').evaluate((el) => el === document.activeElement), 'result heading focus');
  for (let i = 0; i < 20 && !(await button.evaluate((el) => el === document.activeElement)); i++) {
    await page.keyboard.press('Tab');
  }
  assert.equal(await button.evaluate((el) => el === document.activeElement), true);
  await page.keyboard.press('Enter');
  assert.equal(await button.getAttribute('aria-pressed'), 'true');
  assert.equal(await button.evaluate((el) => el === document.activeElement), true);
}

async function boxInViewport(page) {
  await waitFor(() => page.locator('.photo-box[data-box="active"]').first().evaluate((el) => {
    const r = el.getBoundingClientRect();
    const x = r.x + r.width / 2, y = r.y + r.height / 2;
    return x >= 0 && x < innerWidth && y >= 0 && y < innerHeight;
  }), 'highlight visible in the viewport');
}

const helperPath = new URL('../.build/plainpaper-intake', import.meta.url);
const helperPrebuilt = existsSync(helperPath);
const outcomes = [];
let coldStart = { helperPrebuiltBefore: helperPrebuilt, skipped: helperPrebuilt };
if (helperPrebuilt) {
  console.log('NOTE cold-start proof skipped: .build/plainpaper-intake already exists; use a clean checkout or remove it to exercise cold start.');
}
let proxy, browser;
try {
  mock.listen(0, '127.0.0.1');
  await once(mock, 'listening');
  proxy = spawn(process.execPath, ['scripts/live-server.ts'], {
    env: { ...process.env, PORT: '8787', VITE_PLAINPAPER_JUDGE_PHOTO: '1', FIREWORKS_BASE_URL: `http://127.0.0.1:${mock.address().port}`,
      FIREWORKS_API_KEY: 'local-test-key-not-a-credential', FIREWORKS_MODEL: model, FIREWORKS_TIMEOUT_MS: '15000' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  let ready = false;
  let photoCompletions = 0;
  let pendingLog = '';
  proxy.stdout.setEncoding('utf8').on('data', (data) => {
    const lines = (pendingLog + data).split('\n');
    pendingLog = lines.pop() ?? '';
    for (const line of lines) {
      if (line.startsWith('Owly live proxy on') || line.startsWith('PlainPaper live proxy on')) ready = true;
      if (line.startsWith('{') && JSON.parse(line).event === 'photo') photoCompletions++;
    }
  });
  await waitFor(() => {
    assert.equal(proxy.exitCode, null, 'Could not start the isolated local proxy');
    return ready;
  }, 'isolated proxy listening');
  const health = await (await fetch(new URL('/api/health', base))).json();
  assert.deepEqual(health, { live: true, model });
  browser = await chromium.launch();
  if (!helperPrebuilt) {
    // Disposable checkout / isolated binary: prove the FIRST browser photo
    // request compiles the helper. Compilation (30 s cap) and the OCR call
    // (separate 15 s cap) are both inside this probe, which is excluded from
    // the warm outcome timings below.
    assert.equal(existsSync(helperPath), false, 'Cold-start probe requires no prebuilt helper');
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
    await page.goto(new URL('app', base).href);
    const raster = await rasterize(page);
    const started = performance.now();
    const { response } = await upload(page, raster.denialFile);
    const reply = await response;
    assert.ok(reply.ok());
    const wire = await reply.json();
    assert.equal(wire.result.kind, 'card');
    await page.locator('[data-final-card]').waitFor({ timeout: 60_000 });
    const cardText = await page.locator('[data-final-card]').innerText();
    assert.match(cardText, /29 January 2027/);
    assert.equal(await page.locator('[data-contact-status]').getAttribute('data-contact-status'), 'match');
    const firstPhotoRequestEndToEndMs = Math.round(performance.now() - started);
    assert.ok(
      firstPhotoRequestEndToEndMs < DEFAULT_HELPER_BUILD_TIMEOUT_MS + DEFAULT_OCR_TIMEOUT_MS + 10_000,
      `Cold start exceeded the documented preparation + OCR caps: ${firstPhotoRequestEndToEndMs} ms`,
    );
    assert.equal(existsSync(helperPath), true, 'First request did not build the helper');
    const button = page.getByRole('button', { name: /supports the deadline/ });
    await keyboardActivate(page, button);
    await boxInViewport(page);
    assert.equal(await page.locator('.photo-box[data-box="active"]').count(), 1);
    coldStart = {
      helperPrebuiltBefore: false,
      helperBuiltByFirstRequest: true,
      firstPhotoRequestEndToEndMs,
      helperPreparationCapMs: DEFAULT_HELPER_BUILD_TIMEOUT_MS,
      warmupIncludedInPreparation: true,
      ocrCapMs: DEFAULT_OCR_TIMEOUT_MS,
      note: 'First browser photo request in a checkout with no prebuilt helper. End-to-end from upload confirmation to the rendered checked deadline: includes helper preparation (compile plus a bounded first-run OCR warm-up, 30 s cap), the separate 15 s OCR cap, mocked upstream, and rendering. Excluded from warm outcome timings.',
    };
    console.log(`PASS cold start: first browser photo request built the helper and rendered the checked deadline in ${firstPhotoRequestEndToEndMs} ms`);
    await page.close();
  }
  for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
    const page = await browser.newPage({ viewport, reducedMotion: 'reduce' });
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));
    if (viewport.width === 1280) await page.clock.setFixedTime(new Date('2027-02-15T12:00:00Z'));
    await page.goto(new URL('app', base).href);
    const raster = await rasterize(page);
    await page.getByRole('button', { name: 'Display' }).click();
    await page.getByRole('switch', { name: /High contrast/ }).click();
    await page.getByRole('switch', { name: /Larger text/ }).click();
    await page.keyboard.press('Escape');
    for (const [fixture, file] of names.map((name, i) => [name, [raster.denialFile, raster.paymentFile, raster.cropFile][i]])) {
      const before = upstreamCalls.length;
      const { response } = await upload(page, file);
      const reply = await response;
      assert.ok(reply.ok());
      const wire = await reply.json();
      assert.equal(upstreamCalls.length, before + 1);
      assert.equal(upstreamCalls.at(-1).hasDeadline, fixture === 'full-denial');
      assert.equal(wire.result.origin.routed_model, model);
      const crop = fixture === 'cropped-denial';
      let elapsed = null;
      if (crop) {
        await page.getByText('Couldn’t confirm the appeal deadline from this photo.', { exact: true }).waitFor();
        assert.equal(await page.getByRole('heading', { name: 'Take a photo of the full page' }).isVisible(), true);
        // The cropped photo stays visible next to the refusal, with no boxes and no facts.
        assert.equal(await page.locator('[data-final-card], [data-elapsed], .photo-box, [data-live-failure-offer], .paper').count(), 0);
        assert.doesNotMatch(await page.locator('main').innerText(), /January 29|29 January|555-0187/);
      } else {
        const denial = fixture === 'full-denial';
        await page.locator('[data-final-card]').waitFor();
        assert.equal(await page.locator('[data-contact-status]').getAttribute('data-contact-status'), denial ? 'match' : 'mismatch');
        const cardText = await page.locator('[data-final-card]').innerText();
        assert.match(cardText, denial ? /29 January 2027/ : /\$248\.50/);
        if (denial && viewport.width === 1280) assert.match(cardText, /already passed/);
        assert.match(cardText, denial ? /doesn’t prove the letter is real/ : /Don’t call the number on this letter|Doesn’t match/);
        assert.doesNotMatch(cardText, /987\.65|Untrusted model sender|Act now|Pay .* now/);
        if (!denial) assert.doesNotMatch(cardText, /29 January|January 29/);
        assert.equal(await page.getByRole('button', { name: /Start guided draft|Prepare summary/ }).count(), 0);
        const badge = page.locator('[data-elapsed="single"]');
        await badge.waitFor();
        elapsed = Number(await badge.getAttribute('data-final-ms'));
        assert.ok(elapsed > 0);
        assert.equal(Number(await badge.getAttribute('data-first-ms')), elapsed);
        assert.match(await page.locator('.toolbar-origin').innerText(), /Live AI reading.*upstream/);
        await page.waitForFunction(() => document.querySelector('.photo-still')?.naturalWidth > 0);
        if (denial) {
          assert.deepEqual(await page.locator('.photo-still').evaluate((img) => [img.naturalWidth, img.naturalHeight]), [raster.W, raster.H]);
        }
        const target = denial ? deadline : '(202) 555-0187';
        // A flagged number is owned by its trap card (crimson box); otherwise the phone fact row (dashed box).
        const phoneTrap = !denial && (await page.locator('[data-trap="contact_mismatch"] button.trap-btn').count()) > 0;
        const button = denial ? page.getByRole('button', { name: /supports the deadline/ })
          : phoneTrap ? page.locator('[data-trap="contact_mismatch"] button.trap-btn')
            : page.getByRole('button', { name: /supports the printed phone number/ });
        await keyboardActivate(page, button);
        await boxInViewport(page);
        assert.ok((await page.getByRole('status').textContent()).includes(target));
        const lines = wire.photo.lines.filter(({ start, end }) => start <= wire.result.source.text.indexOf(target) && end >= wire.result.source.text.indexOf(target) + target.length);
        assert.equal(lines.length, 1, 'Expected a single real Vision OCR line for the checked excerpt');
        const box = page.locator('.photo-box[data-box="active"]');
        assert.equal(await box.count(), 1);
        const rect = await box.evaluate((el) => ({ x: parseFloat(el.style.left) / 100, y: parseFloat(el.style.top) / 100, outline: getComputedStyle(el).outlineStyle }));
        assert.ok(Math.abs(rect.x - lines[0].rect.x) < 0.001 && Math.abs(rect.y - lines[0].rect.y) < 0.001);
        if (denial) assert.ok(Math.abs(rect.y - raster.deadlineY) < 0.04, 'Rotated box does not align with the known printed baseline');
        assert.equal(rect.outline, phoneTrap ? 'solid' : 'dashed');
        const duration = await page.locator('.photo-stage').evaluate((el) => parseFloat(getComputedStyle(el).transitionDuration));
        assert.ok(duration <= 0.001, 'Pan/zoom transition should be effectively instant under reduced motion');
        await page.getByRole('button', { name: 'Text', exact: true }).click();
        assert.ok((await page.locator('mark[data-active="true"]').allTextContents()).join('').includes(target));
      }
      assert.equal(await page.evaluate(() => document.documentElement.dataset.contrast), 'high');
      assert.equal(await page.evaluate(() => document.documentElement.dataset.textsize), 'large');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await page.addScriptTag({ path: axePath });
      const violations = await page.evaluate(async () => (await window.axe.run({ runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa'] })).violations.map((v) => v.id));
      assert.deepEqual(violations, []);
      outcomes.push({ mode, fixture, device: `emulated Chromium ${viewport.width}×${viewport.height}`, elapsedMs: elapsed === null ? null : Math.round(elapsed),
        outcome: crop ? 'refused; full-page retake' : fixture === 'full-denial' ? 'deadline box aligned; contact match' : 'printed phone boxed; mismatch', model });
      console.log(`PASS ${outcomes.at(-1).device} · ${fixture} · ${outcomes.at(-1).outcome}`);
      await page.getByRole('button', { name: 'New letter' }).click();
      await page.getByRole('heading', { name: /Photograph or drop a letter/ }).waitFor();
    }
    if (viewport.width === 1280) {
      // Return home while the real proxy is waiting on upstream. The request
      // should abort in the browser; completing upstream cannot restore it.
      upstreamMode = 'hold';
      const completedBeforeAbort = photoCompletions;
      const stopped = page.waitForEvent('requestfailed', { predicate: (r) => new URL(r.url()).pathname === '/api/photo' });
      const held = await upload(page, raster.denialFile);
      const noResponse = held.response.catch(() => null);
      await waitFor(() => unblock, 'upstream holding OCR result');
      await page.locator('.brand').click();
      await stopped;
      unblock();
      await waitFor(() => photoCompletions > completedBeforeAbort, 'late proxy completion after restart');
      await page.getByRole('heading', { name: /Photograph or drop a letter/ }).waitFor();
      assert.equal(await page.locator('[data-final-card], [data-elapsed], .photo-still').count(), 0);
      // Upload again after abort to exercise the explicit live-failure path.
      upstreamMode = 'fail';
      const failed = await upload(page, raster.denialFile);
      await failed.response;
      await page.locator('[data-live-failure-offer]').waitFor();
      // Wait past the existing playback animation before choosing a sample.
      await page.waitForTimeout(3_200);
      assert.equal(await page.locator('[data-final-card], [data-elapsed]').count(), 0);
      assert.doesNotMatch(await page.locator('.toolbar-origin').innerText(), /Sample playback/);
      await page.getByRole('button', { name: /Play a sample letter/ }).click();
      await page.getByRole('heading', { name: /Insurance claim decision/ }).waitFor();
      assert.match(await page.locator('.toolbar-origin').innerText(), /Sample playback/);
      assert.equal(await page.locator('[data-elapsed]').count(), 0);
      await page.close();
      await noResponse;
      upstreamMode = 'ok';
      console.log('PASS superseded photo request aborted; upstream failure required explicit sample playback');
    } else {
      await page.close();
    }
    assert.deepEqual(errors, []);
  }
  assert.deepEqual(upstreamErrors, []);
  const out = process.env.JUDGE_ACCEPTANCE_OUT ?? '/tmp/plainpaper-judge-acceptance';
  await mkdir(out, { recursive: true });
  await writeFile(resolve(out, 'integrated-acceptance.json'), JSON.stringify({ mode,
    commit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    dirty: execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim() !== '',
    coldStart,
    physicalPhone: false, screenReader: false, outcomes, abort: 'pass', explicitPlayback: 'pass',
  }, null, 2) + '\n');
  assert.ok(skepticCalls >= outcomes.length, `Expected a parallel skeptic call per read, got ${skepticCalls}`);
  console.log(`PASS ${outcomes.length} browser outcomes; receipt: ${out}/integrated-acceptance.json`);
} finally {
  unblock?.();
  await browser?.close();
  proxy?.kill();
  mock.closeAllConnections();
  mock.close();
}
