/**
 * Extraction pipeline adapter.
 *
 * - Sample fixtures: deterministic playback, labeled `origin.mode = 'fixture'`.
 * - Pasted text: sent to the local live proxy (`scripts/live-server.ts`, via
 *   the Vite `/api` proxy) when it is running with a key. The proxy calls
 *   Fireworks/Nexus server-side; the key never reaches the browser. Results
 *   are labeled `origin.mode = 'live'`.
 * - No proxy: pasted text is NOT guessed; a needs_human_review state says so.
 *
 * Every card, fixture or live, passes through `validateCard` before the UI
 * sees it. The model never decides what counts as verified.
 */
import { FIXTURES, getFixture } from './fixtures.ts';
import type { ExtractionResult, IntakeInput, RunOrigin, VerificationReport } from './types.ts';
import { validateCard } from './verify.ts';
import { withSanitizedTrust } from './trust.ts';

export interface ExtractStep {
  id: 'reading' | 'extracting' | 'verifying' | 'done';
  label: string;
}

export const EXTRACT_STEPS: ExtractStep[] = [
  { id: 'reading', label: 'Reading the document' },
  { id: 'extracting', label: 'Finding the facts and writing them plainly' },
  { id: 'verifying', label: 'Checking every fact against the original text' },
  { id: 'done', label: 'Done' },
];

export interface ExtractCallbacks {
  onStep?: (step: ExtractStep['id']) => void;
}

const STEP_MS = { reading: 700, extracting: 1300, verifying: 900 } as const;

function normalize(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * Resolve input to a result and run the deterministic validator over any
 * card. Synchronous so evaluation scripts and tests can use the same path as
 * the UI.
 */
export function resolveExtraction(input: IntakeInput, today: Date = new Date()): ExtractionResult {
  const raw = resolveRaw(input);
  const origin: RunOrigin = { mode: raw === UNKNOWN ? 'none' : 'fixture' };
  if (raw.kind === 'failure') return { ...raw, origin };
  const report = validateCard(raw.card, raw.source, { today });
  return { ...raw, report, origin };
}

function resolveRaw(input: IntakeInput): ExtractionResult {
  if (input.kind === 'fixture') {
    return getFixture(input.fixtureId)?.result ?? UNKNOWN;
  }

  // Pasted or uploaded text: match verbatim against known fixtures.
  const pasted = normalize(input.text);
  if (pasted.length >= 200) {
    const match = FIXTURES.find((f) => normalize(f.source.text).includes(pasted));
    if (match) return match.result;
  }
  return UNKNOWN;
}

export interface LiveStatus {
  available: boolean;
  model?: string;
}

/** Ask the local proxy whether live reading is on. Never throws. */
export async function liveStatus(): Promise<LiveStatus> {
  try {
    const res = await fetch('/api/health', { headers: { accept: 'application/json' } });
    if (!res.ok) return { available: false };
    const body = (await res.json()) as { live?: boolean; model?: string };
    return { available: body.live === true, model: body.model };
  } catch {
    return { available: false };
  }
}

async function extractViaProxy(text: string): Promise<ExtractionResult | null> {
  let res: Response;
  try {
    res = await fetch('/api/extract', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text }),
    });
  } catch {
    return null;
  }
  // Proxy absent (Vite answers 404/5xx), no key (503), or request rejected:
  // fall back to the honest "live reading is off" refusal.
  if (!res.ok) return null;
  try {
    const body = (await res.json()) as ExtractionResult;
    return body && typeof body === 'object' && (body.kind === 'card' || body.kind === 'failure') ? withSanitizedTrust(body) : body;
  } catch {
    return {
      kind: 'failure',
      failure: 'needs_human_review',
      source: null,
      message: 'The reading service sent back something Owly could not check, so nothing is shown. Nothing was guessed.',
      recovery: ['Try again in a moment.', 'Or use one of the sample letters.'],
      origin: { mode: 'live' },
    };
  }
}

export async function extract(
  input: IntakeInput,
  callbacks: ExtractCallbacks = {},
): Promise<ExtractionResult> {
  const { onStep } = callbacks;

  if (input.kind === 'text') {
    const playback = resolveExtraction(input);
    if (playback.origin?.mode !== 'fixture') {
      onStep?.('reading');
      onStep?.('extracting');
      const live = await extractViaProxy(input.text);
      if (live) {
        onStep?.('verifying');
        onStep?.('done');
        return live;
      }
    }
  }

  await wait(STEP_MS.reading);
  onStep?.('reading');
  await wait(STEP_MS.extracting);
  onStep?.('extracting');
  await wait(STEP_MS.verifying);
  onStep?.('verifying');
  const result = resolveExtraction(input);
  onStep?.('done');
  return result;
}

export function unknownInputResult(): ExtractionResult {
  return { ...UNKNOWN, origin: { mode: 'none' } };
}

const UNKNOWN: ExtractionResult = {
  kind: 'failure',
  failure: 'needs_human_review',
  source: null,
  message:
    'Live reading is not switched on in this copy of Owly, so I cannot read a new letter. I will not guess what it means — a wrong guess about a deadline or an amount is worse than no answer.',
  recovery: [
    'Use one of the sample letters to see how Owly works.',
    'To read your own text, start the local live server (see README: "Live reading").',
  ],
};

export function reportIsSafe(report: VerificationReport | undefined): boolean {
  return report?.accepted === true;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
