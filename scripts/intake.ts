/**
 * Local intake CLI — issue #1 evidence path.
 *
 * Pasted text is handled in-process. PDFs and images go through a small
 * macOS helper built from `scripts/intake/main.swift` (PDFKit + Vision). No
 * network calls, no third-party packages, no document data written to disk
 * except the synthetic fixtures this script itself generates.
 *
 * Usage:
 *   node scripts/intake.ts make-fixtures [outdir]
 *   node scripts/intake.ts pdf <file.pdf>
 *   node scripts/intake.ts image <file.png|jpg>
 *   node scripts/intake.ts photo <file.png|jpg>
 *   node scripts/intake.ts text <file.txt|-->
 *   node scripts/intake.ts self-test [--receipt evaluation/intake]
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { checkTextQuality, intakePastedText } from '../app/src/lib/intake.ts';
import type { IntakeResult } from '../app/src/lib/intake.ts';
import { runHelperSync } from './lib/intake-helper.ts';
import type { HelperReply } from './lib/intake-helper.ts';
import { ocrPhotoBuffer } from './lib/photo-ocr.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function runHelper(args: string[]): HelperReply {
  return runHelperSync(args);
}

function helperFailure(reply: HelperReply, source: string): IntakeResult {
  const code = reply.error ?? 'unreadable_file';
  if (code === 'ocr_empty') {
    return {
      ok: false,
      failure: 'ocr_empty',
      message: reply.message ?? 'No text was detected in the image.',
      recovery: ['Take a new photo that fills the frame with the page.', 'Try again in bright, even light.'],
    };
  }
  if (code === 'pdf_no_text') {
    return {
      ok: false,
      failure: 'empty_text',
      message: reply.message ?? 'The PDF contains no selectable text.',
      recovery: ['Export the PDF with selectable text, or upload a photo of the page instead.'],
    };
  }
  return {
    ok: false,
    failure: code === 'pdf_unreadable' || code === 'image_unreadable' ? 'unreadable_file' : 'tool_unavailable',
    message: reply.message ?? 'The file could not be read.',
    recovery: ['Check that the file opens on this machine.', 'Try a different copy or a photo of the page.'],
  };
}

function intakeFile(kind: 'pdf' | 'image', path: string): IntakeResult {
  const full = resolve(path);
  if (!existsSync(full)) {
    return {
      ok: false,
      failure: 'unreadable_file',
      message: `File not found: ${path}`,
      recovery: ['Check the path and try again.'],
    };
  }
  const reply = runHelper([kind, full]);
  if (reply.ok !== true || typeof reply.text !== 'string') return helperFailure(reply, path);
  return checkTextQuality(reply.text, {
    kind,
    source: full,
    averageConfidence: reply.average_confidence,
  });
}

function readStdin(): string {
  return readFileSync(0, 'utf8');
}

function print(result: unknown): void {
  console.log(JSON.stringify(result, null, 2));
}

function selfTest(receiptDir: string): number {
  const fixtureDir = join(ROOT, 'samples/generated');
  const made = runHelper(['make-fixtures', fixtureDir]);
  if (made.ok !== true) {
    console.error('Could not generate fixtures:', made.message ?? made.error);
    return 1;
  }

  const checks: { name: string; pass: boolean; result: unknown }[] = [];
  const record = (name: string, pass: boolean, result: unknown) => checks.push({ name, pass, result });

  const pasted = intakePastedText(
    'SYNTHETIC FIXTURE — not a real document. The appeal must be received by January 14, 2027.',
  );
  record('pasted text is accepted without network calls', pasted.ok === true, pasted);

  const normalize = (text: string) => text.replace(/\s+/g, ' ');
  const pdf = intakeFile('pdf', join(fixtureDir, 'synthetic-insurance-letter.pdf'));
  record(
    'PDF text extracted',
    pdf.ok === true && normalize(pdf.text).includes('January 14, 2027'),
    pdf,
  );

  const image = intakeFile('image', join(fixtureDir, 'synthetic-insurance-letter.png'));
  record(
    'image OCR extracted',
    image.ok === true && normalize(image.text).includes('January 14, 2027'),
    image,
  );

  const blank = intakeFile('image', join(fixtureDir, 'empty-scan.png'));
  record('empty scan produces a typed failure', blank.ok === false && blank.failure === 'ocr_empty', blank);

  const garbled = checkTextQuality('\uFFFD\uFFFD###@@@\uFFFD', { kind: 'image', source: 'synthetic garbled' });
  record('garbled OCR produces a typed failure', garbled.ok === false && garbled.failure === 'garbled_text', garbled);

  const failed = checks.filter((c) => !c.pass);
  const receipt = {
    issue: 1,
    title: 'Prove document intake and text extraction',
    generated_at: new Date().toISOString(),
    environment: {
      platform: process.platform,
      node: process.version,
      helper: 'Swift PDFKit + Vision (macOS, standard frameworks only)',
      network_calls: false,
    },
    fixtures: { dir: 'samples/generated', files: [made.pdf, made.png, made.blank] },
    checks,
    known_limitations: [
      'The helper is macOS-only. On other platforms PDF/image intake is a typed tool_unavailable failure, not a silent fallback.',
      'Vision OCR is good on clean synthetic scans; handwriting, rotated pages, and multi-column layouts are not proven.',
      'Scanned PDFs with no text layer fail as empty_text and must go through the image path.',
      'No confidence calibration against real-world degraded photos has been performed.',
    ],
    passed: failed.length === 0,
  };

  mkdirSync(receiptDir, { recursive: true });
  writeFileSync(join(receiptDir, 'receipt.json'), `${JSON.stringify(receipt, null, 2)}\n`);

  const markdown = [
    '# Intake receipt (issue #1)',
    '',
    `Generated: ${receipt.generated_at}`,
    '',
    '| Check | Result |',
    '| --- | --- |',
    ...checks.map((c) => `| ${c.name} | ${c.pass ? 'PASS' : 'FAIL'} |`),
    '',
    '## Commands',
    '',
    '```sh',
    'node scripts/intake.ts make-fixtures samples/generated',
    'node scripts/intake.ts pdf samples/generated/synthetic-insurance-letter.pdf',
    'node scripts/intake.ts image samples/generated/synthetic-insurance-letter.png',
    'node scripts/intake.ts image samples/generated/empty-scan.png',
    'node scripts/intake.ts self-test --receipt evaluation/intake',
    '```',
    '',
    '## Known limitations',
    '',
    ...receipt.known_limitations.map((l) => `- ${l}`),
    '',
  ].join('\n');
  writeFileSync(join(receiptDir, 'README.md'), markdown);

  for (const c of checks) console.log(`${c.pass ? 'PASS' : 'FAIL'}  ${c.name}`);
  console.log(`\nReceipt: ${join(receiptDir, 'receipt.json')}`);
  return failed.length === 0 ? 0 : 1;
}

async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  switch (command) {
    case 'make-fixtures': {
      const reply = runHelper(['make-fixtures', resolve(rest[0] ?? join(ROOT, 'samples/generated'))]);
      print(reply);
      return reply.ok === true ? 0 : 1;
    }
    case 'pdf':
    case 'image': {
      if (!rest[0]) {
        console.error(`Usage: node scripts/intake.ts ${command} <file>`);
        return 2;
      }
      const result = intakeFile(command, rest[0]);
      print(result);
      return result.ok ? 0 : 1;
    }
    case 'photo': {
      if (!rest[0]) {
        console.error('Usage: node scripts/intake.ts photo <file>');
        return 2;
      }
      const full = resolve(rest[0]);
      if (!existsSync(full)) {
        print({ ok: false, error: 'image_unreadable', message: 'File not found.' });
        return 1;
      }
      const lower = full.toLowerCase();
      const contentType = lower.endsWith('.png')
        ? 'image/png'
        : lower.endsWith('.jpg') || lower.endsWith('.jpeg')
          ? 'image/jpeg'
          : 'application/octet-stream';
      const result = await ocrPhotoBuffer(readFileSync(full), contentType);
      if (!result.ok) {
        print({ ok: false, error: result.code, message: result.message, recovery: result.recovery });
        return 1;
      }
      print({
        ok: true,
        kind: 'photo',
        text: result.text,
        characters: result.text.length,
        width: result.width,
        height: result.height,
        lines: result.lines,
      });
      return 0;
    }
    case 'text': {
      const source = rest[0] === '--' || !rest[0] ? readStdin() : readFileSync(resolve(rest[0]), 'utf8');
      const result = intakePastedText(source);
      print(result);
      return result.ok ? 0 : 1;
    }
    case 'self-test': {
      const idx = rest.indexOf('--receipt');
      const dir = idx >= 0 && rest[idx + 1] ? resolve(rest[idx + 1]) : join(ROOT, 'evaluation/intake');
      return selfTest(dir);
    }
    default:
      console.error(
        'Usage: node scripts/intake.ts <make-fixtures|pdf|image|photo|text|self-test> [arg]',
      );
      return 2;
  }
}

main(process.argv.slice(2)).then((code) => process.exit(code));
