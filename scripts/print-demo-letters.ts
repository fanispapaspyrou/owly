/**
 * Print-ready demo letters: one US Letter page each, from the exact fixture
 * text the tests read (evaluation/fixtures/judge-demo/). Fictional issuer,
 * fictional 555-01xx phone numbers, documentation-example IBANs.
 *
 *   node scripts/print-demo-letters.ts   → evaluation/judge-demo/print/*.pdf
 *
 * 03 is a second copy of the denial for the crop beat: cut along the dotted
 * guide (blank space above the final line) and photograph the top part only.
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(new URL('../app/package.json', import.meta.url));
const { chromium } = require('playwright') as typeof import('playwright');

const LETTERS = [
  { out: '01-insurance-denial', fixture: 'full-denial', cutGuide: false },
  { out: '02-lookalike-payment-demand', fixture: 'lookalike-payment-demand', cutGuide: false },
  { out: '03-denial-to-crop', fixture: 'full-denial', cutGuide: true },
];

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const outDir = new URL('../evaluation/judge-demo/print/', import.meta.url);
mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage();
for (const l of LETTERS) {
  const text = readFileSync(new URL(`../evaluation/fixtures/judge-demo/${l.fixture}.txt`, import.meta.url), 'utf8').trimEnd();
  const lines = text.split('\n');
  const [org, label, ...body] = lines;
  const last = body.length - 1;
  const rows = body.map((line, i) => {
    const guide = l.cutGuide && i === last
      ? '<div class="cut" aria-hidden="true">✂ cut here for the crop demo ✂</div>'
      : '';
    return `${guide}<p${line ? '' : ' class="gap"'}>${line ? esc(line) : '&nbsp;'}</p>`;
  }).join('\n');
  await page.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>
    @page { size: Letter; margin: 0.9in 0.85in; }
    body { margin: 0; font: 13.5pt/1.55 Georgia, 'Times New Roman', serif; color: #111; }
    .org { font-size: 19pt; letter-spacing: 0.04em; font-weight: 700; margin: 0; }
    .label { font: 10pt/1.4 Helvetica, Arial, sans-serif; letter-spacing: 0.08em; margin: 2pt 0 28pt; color: #333; }
    p { margin: 0 0 8pt; white-space: nowrap; }
    p.gap { margin: 0 0 14pt; }
    .cut { margin: 34pt 0 34pt; border-top: 1.5pt dashed #999; padding-top: 3pt; font: 8pt Helvetica, Arial, sans-serif; color: #888; text-align: center; }
  </style></head><body>
    <p class="org">${esc(org)}</p>
    <p class="label">${esc(label)}</p>
    ${rows}
  </body></html>`);
  await page.pdf({ path: new URL(`${l.out}.pdf`, outDir).pathname, format: 'Letter', printBackground: true, preferCSSPageSize: true });
  console.log(`evaluation/judge-demo/print/${l.out}.pdf`);
}
await browser.close();
