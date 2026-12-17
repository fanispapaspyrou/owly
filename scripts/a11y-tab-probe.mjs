#!/usr/bin/env node
/**
 * Prints the first keyboard tab stops from a fresh page load. Used to prove
 * the skip link and header controls are reachable before the intake heading.
 *
 * Usage: NODE_PATH=/path/to/node_modules node scripts/a11y-tab-probe.mjs [label]
 */
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const BASE = process.env.A11Y_BASE_URL ?? 'http://localhost:5188';
const label = process.argv[2] ?? 'probe';
const OUT = process.env.A11Y_OUT ?? 'evaluation/a11y';

function git(cmd) {
  try {
    return execSync(cmd, { encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
}

const describe = `(el) => {
  if (!el) return null;
  const raw = (el.getAttribute && (el.getAttribute('aria-label') || el.getAttribute('placeholder'))) ||
    (el.labels && el.labels[0] && el.labels[0].textContent) ||
    el.textContent || '';
  return {
    tag: el.tagName.toLowerCase(),
    className: typeof el.className === 'string' ? el.className : null,
    name: raw.replace(/\\s+/g, ' ').trim().slice(0, 120),
  };
}`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
await page.goto(`${BASE}/app`, { waitUntil: 'networkidle' });

const stops = [];
stops.push({ index: 0, focus: await page.evaluate((src) => (0, eval)(`(${src})`)(document.activeElement), describe) });
for (let i = 1; i <= 16; i++) {
  await page.keyboard.press('Tab');
  stops.push({ index: i, focus: await page.evaluate((src) => (0, eval)(`(${src})`)(document.activeElement), describe) });
}
await browser.close();

const result = {
  label,
  baseUrl: BASE,
  capturedAt: new Date().toISOString(),
  commit: git('git rev-parse --short HEAD'),
  appBlob: git('git hash-object app/src/App.tsx'),
  stops,
};
await fs.mkdir(OUT, { recursive: true });
await fs.writeFile(path.join(OUT, `tab-probe-${label}.json`), JSON.stringify(result, null, 2));
for (const s of stops) console.log(String(s.index).padStart(2, '0'), s.focus?.tag, s.focus?.className ?? '', '|', s.focus?.name);
