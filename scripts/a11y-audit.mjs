#!/usr/bin/env node
/**
 * Accessibility audit harness for the PlainPaper web demo.
 *
 * Runs axe-core on intake, result, and refusal views, walks the core flow with
 * the keyboard only, and captures the evidence screenshots. This is automated
 * evidence, not a screen-reader pass.
 *
 * Usage (dependencies are intentionally not vendored; point NODE_PATH at a
 * node_modules that contains playwright and axe-core):
 *   NODE_PATH=/path/to/node_modules node scripts/a11y-audit.mjs
 *
 * Environment:
 *   A11Y_BASE_URL  default http://localhost:5188
 *   A11Y_OUT       default evaluation/a11y
 *   SHOT_OUT       default evaluation/screenshots/a11y
 */
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const axePath = require.resolve('axe-core/axe.min.js');
const axeVersion = require('axe-core/package.json').version;
const playwrightVersion = require('playwright/package.json').version;

const BASE = process.env.A11Y_BASE_URL ?? 'http://localhost:5188';
const OUT = process.env.A11Y_OUT ?? 'evaluation/a11y';
const SHOTS = process.env.SHOT_OUT ?? 'evaluation/screenshots/a11y';
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];

const axeRuns = [];
const keyboard = [];
const consoleErrors = [];
const screenshots = [];

const DESCRIBE = `(el) => {
  if (!el) return null;
  const raw = (el.getAttribute && (el.getAttribute('aria-label') || el.getAttribute('placeholder'))) ||
    (el.labels && el.labels[0] && el.labels[0].textContent) ||
    el.textContent || '';
  const name = raw.replace(/\\s+/g, ' ').trim().slice(0, 200);
  return {
    tag: el.tagName.toLowerCase(),
    role: el.getAttribute ? el.getAttribute('role') : null,
    type: el.getAttribute ? el.getAttribute('type') : null,
    name,
    className: typeof el.className === 'string' ? el.className : null,
    disabled: el.disabled === true,
    pressed: el.getAttribute ? el.getAttribute('aria-pressed') : null,
    expanded: el.getAttribute ? el.getAttribute('aria-expanded') : null,
    heading: el.hasAttribute ? el.hasAttribute('data-view-heading') : false,
  };
}`;

function commit() {
  try {
    return execSync('git rev-parse --short HEAD', { encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
}

function branch() {
  try {
    return execSync('git rev-parse --abbrev-ref HEAD', { encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
}

async function active(page) {
  return page.evaluate((src) => {
    const describe = (0, eval)(`(${src})`);
    return describe(document.activeElement);
  }, DESCRIBE);
}

async function tabUntil(page, predicate, { max = 160, shift = false, label = '' } = {}) {
  const seen = [];
  for (let i = 0; i < max; i++) {
    await page.keyboard.press(shift ? 'Shift+Tab' : 'Tab');
    const el = await page.evaluate((src) => {
      const describe = (0, eval)(`(${src})`);
      return describe(document.activeElement);
    }, DESCRIBE);
    seen.push(el);
    if (predicate(el)) return { el, seen, steps: i + 1 };
  }
  throw new Error(
    `Tab target not found: ${label}. Focus trail: ${JSON.stringify(seen.map((e) => `${e.tag}:${e.name.slice(0, 40)}`))}`,
  );
}

async function axeRun(page, view, extra = {}) {
  await page.addScriptTag({ path: axePath });
  const result = await page.evaluate(
    async ({ tags }) => {
      const r = await window.axe.run(document, {
        runOnly: { type: 'tag', values: tags },
        resultTypes: ['violations', 'incomplete'],
      });
      return {
        url: location.href,
        violations: r.violations,
        incomplete: r.incomplete,
        passes: r.passes.map((p) => ({ id: p.id, nodes: p.nodes.length })),
        testEngine: r.testEngine,
      };
    },
    { tags: AXE_TAGS },
  );
  const summary = {
    view,
    ...extra,
    url: result.url,
    violations: result.violations.map((v) => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      nodes: v.nodes.map((n) => ({ target: n.target, html: n.html, summary: n.failureSummary })),
    })),
    incomplete: result.incomplete.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length })),
    passCount: result.passes.length,
    testEngine: result.testEngine,
  };
  axeRuns.push(summary);
  await writeReports();
  console.log(`${view}: ${summary.violations.length} violations`);
  for (const v of summary.violations) console.log(`  [${v.impact}] ${v.id} — ${v.help}`);
  return summary;
}

async function writeReports() {
  const meta = {
    generatedAt: new Date().toISOString(),
    commit: commit(),
    branch: branch(),
    baseUrl: BASE,
    axeVersion,
    playwrightVersion,
    axeTags: AXE_TAGS,
    viewports: { desktop: '1280x900', narrow: '390x844' },
    screenReader: 'not run — see docs/ACCESSIBILITY-SCREEN-READER-CHECKLIST.md',
  };
  await fs.writeFile(path.join(OUT, 'axe-report.json'), JSON.stringify({ meta, runs: axeRuns }, null, 2));
  await fs.writeFile(path.join(OUT, 'keyboard-log.json'), JSON.stringify({ meta, keyboard, consoleErrors }, null, 2));
  await fs.writeFile(path.join(OUT, 'screenshots.json'), JSON.stringify({ meta, screenshots }, null, 2));
}

async function screenshot(page, name, { fullPage = true } = {}) {
  const file = path.join(SHOTS, `${name}.png`);
  await page.screenshot({ path: file, fullPage });
  const buf = await fs.readFile(file);
  screenshots.push({ name, file, commit: commit(), sha256: crypto.createHash('sha256').update(buf).digest('hex') });
  await writeReports();
}

async function newPage(browser, viewport = { width: 1280, height: 900 }, query = '') {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push({ url: page.url(), text: msg.text() });
  });
  page.on('pageerror', (err) => consoleErrors.push({ url: page.url(), text: String(err) }));
  await page.goto(`${BASE}/app${query}`, { waitUntil: 'networkidle' });
  return { context, page };
}

async function openDisplay(page, name) {
  await page.getByRole('button', { name: 'Display' }).click();
  await page.getByRole('switch', { name: new RegExp(name, 'i') }).click();
  await page.keyboard.press('Escape');
  // Let theme/type transitions finish before capturing evidence.
  await page.waitForTimeout(700);
}

async function openSample(page, sampleName, headingName) {
  await page.getByRole('button', { name: 'Try a sample letter' }).click();
  await page.getByRole('button', { name: sampleName }).click();
  await page.getByRole('heading', { name: headingName }).waitFor({ timeout: 12000 });
}

function overflow(page) {
  return page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    overflowing: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
  }));
}

const main = async () => {
  await fs.mkdir(OUT, { recursive: true });
  await fs.mkdir(SHOTS, { recursive: true });

  const browser = await chromium.launch();

  // 1. Intake: automated audit + screenshot.
  {
    const { context, page } = await newPage(browser);
    await screenshot(page, 'intake');
    await axeRun(page, 'intake');
    await context.close();
  }

  // 2. Keyboard-only walkthrough through the core flow.
  {
    const { context, page } = await newPage(browser);
    keyboard.push({ step: 'load', focus: await active(page) });

    await page.keyboard.press('Tab');
    const first = await active(page);
    keyboard.push({
      step: 'first-tab',
      focus: first,
      pass: first?.className === 'skip-link',
      expect: 'skip link is first',
    });

    await page.keyboard.press('Tab');
    keyboard.push({ step: 'brand-reached', focus: await active(page) });
    await page.keyboard.press('Tab');
    keyboard.push({ step: 'display-reached', focus: await active(page) });

    // Open the sample drawer from the keyboard, then choose the clean insurance sample.
    const drawer = await tabUntil(page, (el) => el.tag === 'button' && /Try a sample letter/.test(el.name), { label: 'sample drawer' });
    keyboard.push({ step: 'sample-drawer-reached', steps: drawer.steps, focus: drawer.el });
    await page.keyboard.press('Enter');

    // Tab to the clean insurance sample and choose it with Enter.
    const sample = await tabUntil(
      page,
      (el) => el.tag === 'button' && /Insurance denial, clean scan/.test(el.name),
      { label: 'insurance sample' },
    );
    keyboard.push({ step: 'sample-reached', steps: sample.steps, focus: sample.el });
    await page.keyboard.press('Enter');

    // Processing state: record the live-region text once.
    await page.getByRole('heading', { name: 'Reading your letter' }).waitFor({ timeout: 5000 });
    const processingLive = await page.locator('[role="status"]').first().textContent();
    keyboard.push({
      step: 'processing',
      focus: await active(page),
      live: (processingLive ?? '').trim(),
    });
    await page.getByRole('heading', { name: 'Reading your letter' }).waitFor({ state: 'detached', timeout: 8000 });

    const resultHeading = page.locator('[data-view-heading]').first();
    await resultHeading.waitFor({ timeout: 5000 });
    await page.waitForTimeout(200);
    keyboard.push({
      step: 'result-heading-focused',
      focus: await active(page),
      headingText: (await resultHeading.textContent())?.trim(),
      pass: (await active(page))?.heading === true,
    });

    // Tab to the deadline evidence control, activate it with Enter.
    const evidence = await tabUntil(
      page,
      (el) => el.tag === 'button' && el.pressed !== null && /supports the deadline/.test(el.name),
      { label: 'deadline evidence control' },
    );
    keyboard.push({ step: 'evidence-control-reached', steps: evidence.steps, focus: evidence.el });
    await page.keyboard.press('Enter');
    await page.waitForTimeout(600);
    const evidenceState = await page.evaluate(() => {
      const btn = document.activeElement;
      const live = Array.from(document.querySelectorAll('[role="status"]'))
        .map((n) => n.textContent?.trim())
        .filter(Boolean)
        .join(' | ');
      return {
        pressed: btn?.getAttribute('aria-pressed'),
        name: btn?.textContent?.replace(/\s+/g, ' ').trim(),
        live,
        activeMarks: document.querySelectorAll('mark[data-active="true"]').length,
        activeMarkText: document.querySelector('mark[data-active="true"]')?.textContent?.trim(),
      };
    });
    keyboard.push({
      step: 'evidence-activated',
      ...evidenceState,
      pass: evidenceState.pressed === 'true' && evidenceState.activeMarks > 0 && evidenceState.live.length > 0,
    });
    await screenshot(page, 'focus-evidence');
    await screenshot(page, 'focus-evidence-viewport', { fullPage: false });

    // Result view audit with the evidence highlight active.
    await axeRun(page, 'result', { sample: 'en-insurance-denial-clean' });

    // Tab to the approval checkbox, approve with Space, then prepare summary.
    const checkbox = await tabUntil(page, (el) => el.tag === 'input' && el.type === 'checkbox', {
      label: 'export approval checkbox',
    });
    keyboard.push({ step: 'approval-reached', steps: checkbox.steps, focus: checkbox.el });
    await page.keyboard.press('Space');
    const checked = await page.evaluate(() => document.activeElement?.checked === true);
    keyboard.push({ step: 'approval-checked', checked, pass: checked });

    const prepare = await tabUntil(page, (el) => el.tag === 'button' && /Prepare summary/.test(el.name), {
      label: 'prepare summary button',
    });
    keyboard.push({ step: 'prepare-reached', steps: prepare.steps, focus: prepare.el, pass: prepare.el.disabled === false });
    await page.keyboard.press('Enter');
    const summaryVisible = await page.getByLabel('Summary to share').isVisible();
    keyboard.push({ step: 'summary-shown', visible: summaryVisible, pass: summaryVisible });

    // Keyboard restart: Shift+Tab back to "New letter", activate it.
    const restart = await tabUntil(page, (el) => el.tag === 'button' && /New letter/.test(el.name), {
      shift: true,
      label: 'new letter button',
    });
    keyboard.push({ step: 'restart-reached', steps: restart.steps, focus: restart.el });
    await page.keyboard.press('Enter');
    await page.getByRole('heading', { name: /(Photograph or drop|Drop or paste) (a letter|the notice)/ }).waitFor({ timeout: 5000 });
    await page.waitForTimeout(200);
    keyboard.push({ step: 'restarted', focus: await active(page), pass: (await active(page))?.heading === true });

    await context.close();
  }

  // 3. Refusal view: automated audit + screenshot.
  {
    const { context, page } = await newPage(browser);
    await openSample(page, /Cropped page, deadline missing/, /I can’t read this letter safely/);
    await screenshot(page, 'refusal');
    await axeRun(page, 'refusal', { sample: 'en-cropped-deadline' });
    await context.close();
  }

  // 4. High contrast result.
  {
    const { context, page } = await newPage(browser);
    await openSample(page, /Insurance denial, clean scan/, /Insurance claim decision/);
    await openDisplay(page, 'High contrast');
    const contrast = await page.evaluate(() => document.documentElement.dataset.contrast);
    await screenshot(page, 'high-contrast');
    await axeRun(page, 'result-high-contrast', { sample: 'en-insurance-denial-clean', contrast });
    await context.close();
  }

  // 5. Large text result.
  {
    const { context, page } = await newPage(browser);
    await openSample(page, /Insurance denial, clean scan/, /Insurance claim decision/);
    await openDisplay(page, 'Larger text');
    const textsize = await page.evaluate(() => document.documentElement.dataset.textsize);
    const size = await page.evaluate(() => ({
      body: getComputedStyle(document.body).fontSize,
      h1: getComputedStyle(document.querySelector('h1')).fontSize,
    }));
    await screenshot(page, 'large-text');
    await axeRun(page, 'result-large-text', { sample: 'en-insurance-denial-clean', textsize, size, overflow: await overflow(page) });
    await context.close();
  }

  // 6. Narrow width (390x844, iPhone 12-ish) intake and result.
  {
    const { context, page } = await newPage(browser, { width: 390, height: 844 });
    await openSample(page, /Insurance denial, clean scan/, /Insurance claim decision/);
    await screenshot(page, 'narrow-width');
    await axeRun(page, 'result-narrow-width', { sample: 'en-insurance-denial-clean', overflow: await overflow(page) });
    await page.goto(`${BASE}/app`, { waitUntil: 'networkidle' });
    await screenshot(page, 'narrow-width-intake');
    await context.close();
  }

  await browser.close();
  await writeReports();

  const total = axeRuns.reduce((n, r) => n + r.violations.length, 0);
  console.log(`\naxe runs: ${axeRuns.length}, total violations: ${total}`);
  const failedKeyboard = keyboard.filter((k) => k.pass === false);
  console.log(`keyboard checks failed: ${failedKeyboard.length}`);
  for (const k of failedKeyboard) console.log('  failed:', k.step, JSON.stringify(k));
  if (consoleErrors.length) console.log(`console errors: ${consoleErrors.length}`);
  process.exitCode = total === 0 && failedKeyboard.length === 0 ? 0 : 2;
};

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
