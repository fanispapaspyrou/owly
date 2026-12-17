#!/usr/bin/env node
/**
 * Lighthouse accessibility user flow for intake, result, and refusal.
 *
 * The app has no URL routes for the result and refusal views, so a normal
 * Lighthouse navigation would only ever see intake. This flow navigates once,
 * clicks a synthetic sample, and snapshots the accessibility category on each
 * view.
 *
 * Usage:
 *   CHROME_PATH=/path/to/chrome \
 *   NODE_PATH=/path/to/lighthouse-node_modules node scripts/a11y-lighthouse-flow.mjs
 */
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { startFlow, generateReport } = require('lighthouse');
const puppeteer = require('puppeteer-core');

const BASE = process.env.A11Y_BASE_URL ?? 'http://localhost:5188';
const OUT = process.env.A11Y_OUT ?? 'evaluation/a11y';
const CHROME_PATH = process.env.CHROME_PATH;

if (!CHROME_PATH) {
  console.error('Set CHROME_PATH to a Chrome/Chromium executable.');
  process.exit(1);
}

async function clickSample(page, title) {
  const clicked = await page.evaluate((needle) => {
    const button = Array.from(document.querySelectorAll('button')).find((b) =>
      (b.textContent ?? '').includes(needle),
    );
    if (!button) return false;
    button.click();
    return true;
  }, title);
  if (!clicked) throw new Error(`Sample button not found: ${title}`);
}

async function waitForHeading(page, text) {
  await page.waitForFunction(
    (needle) => {
      const h1 = document.querySelector('h1');
      return h1 && (h1.textContent ?? '').includes(needle);
    },
    { timeout: 15000 },
    text,
  );
  // Let the live region and evidence highlight settle.
  await new Promise((resolve) => setTimeout(resolve, 500));
}

const browser = await puppeteer.launch({
  executablePath: CHROME_PATH,
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 900, deviceScaleFactor: 1 });
  const flow = await startFlow(page, { name: 'PlainPaper accessibility' });

  await flow.navigate(`${BASE}/app`, { name: 'intake' });
  await flow.snapshot({ name: 'intake' });

  await clickSample(page, 'Insurance denial, clean scan');
  await waitForHeading(page, 'Insurance claim decision');
  await flow.snapshot({ name: 'result' });

  // Exercise the evidence highlight before the final result snapshot.
  await page.evaluate(() => {
    const button = Array.from(document.querySelectorAll('button')).find((b) =>
      (b.textContent ?? '').includes('supports the deadline'),
    );
    button?.click();
  });
  await new Promise((resolve) => setTimeout(resolve, 500));
  await flow.snapshot({ name: 'result-evidence' });

  await flow.navigate(`${BASE}/app`, { name: 'refusal-start' });
  await clickSample(page, 'Cropped page, deadline missing');
  await waitForHeading(page, 'I can’t read this letter safely');
  await flow.snapshot({ name: 'refusal' });

  const result = await flow.createFlowResult();
  const report = await generateReport(result, 'json');
  await fs.mkdir(OUT, { recursive: true });
  await fs.writeFile(path.join(OUT, 'lighthouse-flow.json'), report);

  for (const step of result.steps) {
    const lhr = step.lhr;
    const score = lhr?.categories?.accessibility?.score;
    console.log(`${step.name}: accessibility ${score}`);
    if (score !== null && score < 1) {
      for (const ref of lhr.categories.accessibility.auditRefs) {
        const audit = lhr.audits[ref.id];
        if (audit && audit.score !== null && audit.score < 1) console.log(`  FAIL ${audit.id}: ${audit.title}`);
      }
    }
  }
  process.exitCode = result.steps.some((s) => (s.lhr?.categories?.accessibility?.score ?? 1) < 1) ? 2 : 0;
} finally {
  await browser.close();
}
