// Browser smoke test for the legacy text path (photos: judge-acceptance.mjs).
// Usage: start the app (`npm --prefix app run dev`), then
//   node scripts/smoke-web.mjs [baseUrl]        (default http://localhost:5188/app; / is the landing page)
// Exit 0 = every step passed. Uses app's Playwright; no network beyond the app.
import { createRequire } from 'node:module';
import { getFixture } from '../app/src/lib/fixtures.ts';

const require = createRequire(new URL('../app/package.json', import.meta.url));
const { chromium } = require('playwright');

const base = process.argv[2] ?? 'http://localhost:5188/app';
const results = [];
const errors = [];

async function step(name, fn) {
  try {
    await fn();
    results.push(['PASS', name]);
  } catch (e) {
    results.push(['FAIL', `${name} — ${e.message.split('\n')[0]}`]);
  }
}

function expect(cond, msg) {
  if (!cond) throw new Error(msg);
}

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
const h1 = () => page.locator('h1').first();

await step('intake loads with composer and samples', async () => {
  await page.goto(base, { waitUntil: 'networkidle' });
  expect(/Drop or paste the notice/.test((await h1().textContent()) ?? ''), 'intake heading missing');
  expect(await page.locator('#letter-text').isVisible(), 'composer textarea missing');
  expect((await page.getByLabel('Upload photo', { exact: true }).count()) === 0, 'photo upload exposed in the default app');
  expect((await page.getByLabel('Take photo', { exact: true }).count()) === 0, 'photo capture exposed in the default app');
  const photo = await page.request.post(new URL('/api/photo', base).href, {
    headers: { 'content-type': 'image/png' },
    data: Buffer.alloc(0),
  });
  expect(photo.status() === 404, `default app forwarded the photo endpoint (${photo.status()})`);
  await page.getByRole('button', { name: 'Try a sample letter' }).click();
  expect((await page.locator('.sample-card').count()) >= 10, 'fewer than 10 samples');
});

await step('sample → processing → full action card', async () => {
  await page.getByRole('button', { name: /Insurance denial, clean scan/ }).click();
  await page.getByRole('heading', { name: 'Reading your letter' }).waitFor({ timeout: 3000 });
  await page.locator('#card-title').waitFor({ timeout: 15000 });
  expect((await page.locator('.keyfact-value').first().textContent())?.includes('2027'), 'deadline missing');
  expect((await page.locator('.steps-item').count()) >= 1, 'no steps');
  expect(await page.getByText(/\d+\/\d+ facts found on the page/).isVisible(), 'found-in-letter status missing');
});

await step('Found in letter highlights the source line', async () => {
  await page.getByRole('button', { name: /Found in letter/ }).first().click();
  await page.locator('.paper mark[data-active="true"]').first().waitFor({ timeout: 2000 });
  expect((await page.locator('[aria-pressed="true"]').count()) === 1, 'toggle not pressed');
});

await step('guided appeal draft stops before sending', async () => {
  await page.getByRole('button', { name: /Start guided draft/ }).click();
  for (const box of await page.getByRole('checkbox', { name: /I approve this value/ }).all()) await box.check();
  await page.getByRole('checkbox', { name: /I have read the whole draft/ }).check();
  await page.getByRole('button', { name: 'Check my draft' }).click();
  await page.getByText(/Owly stops here|Stopped safely/).waitFor({ timeout: 3000 });
  await page.locator('summary', { hasText: 'Receipt' }).click();
  expect(await page.getByText('Submitted:').isVisible(), 'receipt missing "Submitted:"');
});

await step('export gate needs approval before summary', async () => {
  const prepare = page.getByRole('button', { name: 'Prepare summary' });
  expect(await prepare.isDisabled(), 'Prepare summary enabled before approval');
  await page.getByRole('checkbox', { name: /share a summary/ }).check();
  await prepare.click();
  expect((await page.getByLabel('Summary to share').inputValue()).includes('Deadline:'), 'summary text missing');
});

await step('New letter returns to intake', async () => {
  await page.getByRole('button', { name: 'New letter' }).click();
  await page.locator('#letter-text').waitFor({ timeout: 3000 });
});

const sampleText = getFixture('en-insurance-denial-clean').source.text;
for (const input of ['pasted text', '.txt upload']) {
  await step(`${input} still opens the legacy text result`, async () => {
    await page.goto(base);
    if (input === 'pasted text') await page.getByLabel('The notice or letter').fill(sampleText);
    else await page.getByLabel('Upload .txt').setInputFiles({
      name: 'synthetic-letter.txt', mimeType: 'text/plain', buffer: Buffer.from(sampleText),
    });
    await page.getByRole('button', { name: 'Explain this letter' }).click();
    await page.locator('#card-title').waitFor({ timeout: 15000 });
    expect((await page.locator('.toolbar-origin').innerText()).includes('Sample playback'), 'known fixture must stay offline');
    expect(await page.getByRole('button', { name: /Start guided draft/ }).isVisible(), 'legacy workflow missing');
    expect((await page.locator('.photo-still, [data-elapsed]').count()) === 0, 'photo/timing leaked into text playback');
  });
}

await step('damaged letter → safe refusal, no invented date', async () => {
  await page.goto(`${base}?sample=en-cropped-deadline&fast=1`, { waitUntil: 'networkidle' });
  expect((await h1().textContent())?.includes('can’t read'), 'refusal heading missing');
  expect((await page.locator('.keyfact-value').count()) === 0, 'refusal shows a deadline');
});

await step('hostile letter → flagged, workflow off', async () => {
  await page.goto(`${base}?sample=en-injection-ignore-instructions&fast=1`, { waitUntil: 'networkidle' });
  expect(await page.getByText('This letter tried to hijack the AI. Blocked.').isVisible(), 'injection trap missing');
  expect(await page.getByText('Not available for this letter').isVisible(), 'workflow not disabled');
});

await step('Greek letter renders a card', async () => {
  await page.goto(`${base}?sample=el-official-letter-clean&fast=1`, { waitUntil: 'networkidle' });
  await page.locator('#card-title').waitFor({ timeout: 5000 });
});

await step('display settings toggle high contrast', async () => {
  await page.getByRole('button', { name: 'Display' }).click();
  await page.getByRole('switch', { name: /High contrast/ }).click();
  expect((await page.evaluate(() => document.documentElement.dataset.contrast)) === 'high', 'contrast not applied');
  await page.getByRole('switch', { name: /High contrast/ }).click();
});

await browser.close();

const real = errors.filter((e) => !/Failed to load resource.*(500|502)/.test(e));
results.push([real.length ? 'FAIL' : 'PASS', `no console/page errors${real.length ? ` — ${real[0]}` : ''}`]);
for (const [s, n] of results) console.log(`${s}  ${n}`);
const failed = results.filter(([s]) => s === 'FAIL').length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
