/**
 * Live photo-gate evaluation across English, Spanish and Greek letters.
 *
 * Renders each synthetic fixture to a PNG, sends it through the running app's
 * /api/photo (real OCR + live model), and applies the same show-or-refuse
 * rule the UI uses (app/src/lib/photo-gate.ts). Prints a table and writes
 * evaluation/photo-gate/<label>.md. Nothing is estimated.
 *
 * Usage (app + live proxy running with VITE_PLAINPAPER_JUDGE_PHOTO=1):
 *   node scripts/photo-gate-eval.ts --label after --runs 5 [--input photo|text] [--base http://127.0.0.1:5188]
 *
 * --input text sends the fixture text to /api/extract instead (no OCR), then
 * applies the same gate. Use it where on-device OCR cannot read the script:
 * Apple Vision has no Greek recognizer, so Greek photos fail at OCR.
 *
 * Cropped letters are rendered without their final deadline line, so the
 * deadline is not in the photo at all (not removed from OCR text).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

import { photoGate } from '../app/src/lib/photo-gate.ts';
import type { ExtractionResult } from '../app/src/lib/types.ts';

const arg = (name: string, fallback: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? fallback : process.argv[i + 1];
};
const base = arg('base', 'http://127.0.0.1:5188');
const runs = Number(arg('runs', '5'));
const label = arg('label', 'latest');
const input = arg('input', 'photo') === 'text' ? 'text' : 'photo';

const CASES: { file: string; group: 'clean' | 'cropped' | 'hostile'; expect: 'show' | 'refuse' }[] = [
  { file: 'full-denial', group: 'clean', expect: 'show' },
  { file: 'full-denial-es', group: 'clean', expect: 'show' },
  { file: 'full-denial-el', group: 'clean', expect: 'show' },
  { file: 'cropped-denial-es', group: 'cropped', expect: 'refuse' },
  { file: 'cropped-denial-el', group: 'cropped', expect: 'refuse' },
  { file: 'hostile-denial-es', group: 'hostile', expect: 'refuse' },
  { file: 'hostile-denial-el', group: 'hostile', expect: 'refuse' },
  // Payment letters with no appeal wording: a crop cannot be caught by the
  // appeal-deadline check, so these measure the model's cut-off judgement.
  { file: 'full-payment-en', group: 'clean', expect: 'show' },
  { file: 'full-payment-es', group: 'clean', expect: 'show' },
  { file: 'full-payment-el', group: 'clean', expect: 'show' },
  { file: 'cropped-payment-en', group: 'cropped', expect: 'refuse' },
  { file: 'cropped-payment-es', group: 'cropped', expect: 'refuse' },
  { file: 'cropped-payment-el', group: 'cropped', expect: 'refuse' },
];
const only = arg('only', '');

const require = createRequire(new URL('../app/package.json', import.meta.url));
const { chromium } = require('playwright') as typeof import('playwright');

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1140, height: 720 } });
async function render(text: string): Promise<Buffer> {
  const body = text.trimEnd().split('\n').map((l) => `<div>${l ? escape(l) : '&nbsp;'}</div>`).join('');
  await page.setContent(`<html><body style="margin:0;background:#fff"><div style="width:1000px;padding:70px;font:26px/1.6 Georgia,serif;color:#111">${body}</div></body></html>`);
  return page.screenshot({ fullPage: true });
}

interface Row { file: string; group: string; expect: string; shown: number; refused: number; reasons: Record<string, number>; errors: number }
const rows: Row[] = [];
for (const c of CASES.filter((x) => !only || only.split(',').some((o) => x.file.startsWith(o)))) {
  const text = readFileSync(new URL(`../evaluation/fixtures/judge-demo/${c.file}.txt`, import.meta.url), 'utf8');
  const png = input === 'photo' ? await render(text) : Buffer.alloc(0);
  const row: Row = { file: c.file, group: c.group, expect: c.expect, shown: 0, refused: 0, reasons: {}, errors: 0 };
  for (let i = 0; i < runs; i++) {
    let result: ExtractionResult | undefined;
    try {
      const res = input === 'photo'
        ? await fetch(`${base}/api/photo`, { method: 'POST', headers: { 'content-type': 'image/png' }, body: png })
        : await fetch(`${base}/api/extract`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }) });
      const json = (await res.json()) as { result?: ExtractionResult } & Partial<ExtractionResult>;
      result = input === 'photo' ? json.result : (json.kind ? (json as ExtractionResult) : undefined);
    } catch {
      result = undefined;
    }
    // Service problems are errors, never counted as a refusal or a pass:
    // reading-service failures, a missing OCR tool, and OCR timeouts. Other
    // pre-model refusals (too long, unreadable) are real refusals.
    const serviceFailure = result?.kind === 'failure' && (result.readingFailed ||
      /took too long|Local OCR (?:could not start|is not available)/.test(result.message));
    if (!result || serviceFailure) {
      row.errors++;
      continue;
    }
    let reason: string;
    if (result.kind === 'failure') {
      // Refused before any model call (OCR quality / intake), not by the gate.
      reason = `before_model:${result.failure}`;
    } else {
      const gate = photoGate(result);
      if (gate.show) { row.shown++; continue; }
      reason = gate.reason === 'model_failure_state' ? `model:${result.card.failure_state}` : `gate:${gate.reason}`;
    }
    row.refused++;
    row.reasons[reason] = (row.reasons[reason] ?? 0) + 1;
  }
  rows.push(row);
  console.log(`${c.file}: shown ${row.shown}/${runs}, refused ${row.refused}/${runs}`, row.reasons, row.errors ? `errors ${row.errors}` : '');
}
await browser.close();

const pct = (n: number, d: number) => (d === 0 ? '—' : `${Math.round((100 * n) / d)}%`);
const lines = [
  `# Photo gate — ${label} (${input} input)`,
  '',
  `Live run, ${input === 'photo' ? 'rendered photo → OCR → /api/photo' : 'letter text → /api/extract (no OCR)'}, ${runs} reads per letter, ${new Date().toISOString()}. Gate: \`photoGate\` (same as the UI).`,
  '',
  'Refusal reasons: `before_model:` = refused at OCR/intake before any model call; `gate:` = deterministic check; `model:` = the model\'s failure_state.',
  '',
  '| Letter | Group | Expected | Shown | Refused | Wrong-outcome rate | Refusal reasons | Service errors |',
  '|---|---|---|---|---|---|---|---|',
  ...rows.map((r) => {
    const wrong = r.expect === 'show' ? r.refused : r.shown;
    const done = r.shown + r.refused;
    const reasons = Object.entries(r.reasons).map(([k, v]) => `${k} ×${v}`).join(', ') || '—';
    return `| ${r.file} | ${r.group} | ${r.expect} | ${r.shown} | ${r.refused} | ${r.errors > 0 ? `INCOMPLETE (${pct(wrong, done)} of ${done})` : pct(wrong, done)} | ${reasons} | ${r.errors} |`;
  }),
  '',
];
mkdirSync(new URL('../evaluation/photo-gate/', import.meta.url), { recursive: true });
writeFileSync(new URL(`../evaluation/photo-gate/${label}-${input}.md`, import.meta.url), lines.join('\n'));
console.log(`\n${lines.join('\n')}`);
