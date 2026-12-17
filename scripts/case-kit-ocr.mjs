import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { anchorAndVerifyCaseFacts } from './lib/case-anchor.ts';
import { ocrPhotoBuffer } from './lib/photo-ocr.ts';
import { buildV3DemoKitSheets, renderSheetHtml } from './print-v3-demo-kit.ts';

const require = createRequire(new URL('../app/package.json', import.meta.url));
const { chromium } = require('playwright');
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 800, height: 1130 }, deviceScaleFactor: 2 });
  for (const sheet of buildV3DemoKitSheets({ idCollision: true })) {
    await page.setContent(renderSheetHtml(sheet));
    const image = await page.screenshot({ fullPage: true });
    const ocr = await ocrPhotoBuffer(image, 'image/png');
    assert.ok(ocr.ok, `${sheet.id}: OCR failed`);
    const candidates = sheet.fields.map(({ key, label, value }) => ({
      field: key, raw_value: value, label_quote: label, context_quote: `${label}: ${value}`,
    }));
    if (sheet.role === 'bill') {
      const issuer = ocr.text.split('\n')[0];
      assert.equal(issuer.toLowerCase(), sheet.issuer.toLowerCase());
      candidates.push({ field: 'issuer', raw_value: issuer, label_quote: null, context_quote: issuer });
    }
    const { facts } = anchorAndVerifyCaseFacts({
      documentId: sheet.id, ocrText: ocr.text, ocrLines: ocr.lines, candidates,
    });
    for (const candidate of candidates) {
      assert.ok(facts.some(fact => fact.field === candidate.field && fact.status === 'anchored' && fact.anchor?.bounds),
        `${sheet.id}: could not anchor ${candidate.context_quote}`);
    }
    console.log(`PASS ${sheet.id}: ${facts.length} fields (rendered image, Vision OCR, fixture candidates; no model)`);
  }
} finally {
  await browser.close();
}
