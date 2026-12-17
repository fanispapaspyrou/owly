import type { VerifiedSpan } from './types.ts';

/**
 * Shared photo geometry contract.
 *
 * Offsets are UTF-16 code units, half-open, into the exact source text used
 * for validation. Rectangles are normalized [0, 1] with a top-left origin.
 * The browser string APIs (`length`, `slice`) use the same UTF-16 units.
 */
export interface PhotoRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PhotoLine {
  start: number;
  end: number;
  rect: PhotoRect;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function validRect(rect: unknown): PhotoRect | null {
  if (!rect || typeof rect !== 'object') return null;
  const r = rect as Record<string, unknown>;
  if (typeof r.x !== 'number' || typeof r.y !== 'number' || typeof r.width !== 'number' || typeof r.height !== 'number') {
    return null;
  }
  if (![r.x, r.y, r.width, r.height].every(Number.isFinite)) return null;
  if (r.width <= 0 || r.height <= 0) return null;
  if (r.x < 0 || r.y < 0 || r.x + r.width > 1.000001 || r.y + r.height > 1.000001) return null;
  const x = clamp01(r.x);
  const y = clamp01(r.y);
  const width = Math.min(clamp01(r.width), 1 - x);
  const height = Math.min(clamp01(r.height), 1 - y);
  if (width <= 0 || height <= 0) return null;
  return { x, y, width, height };
}

/**
 * Keep only ordered, in-range, non-overlapping lines. Invalid geometry is
 * dropped rather than shifted or guessed, so a box is never placed wrongly.
 */
export function sanitizePhotoLines(text: string, lines: unknown): PhotoLine[] {
  if (!Array.isArray(lines)) return [];
  const out: PhotoLine[] = [];
  let previousEnd = 0;
  for (const candidate of lines) {
    if (!candidate || typeof candidate !== 'object') continue;
    const line = candidate as Record<string, unknown>;
    if (typeof line.start !== 'number' || typeof line.end !== 'number') continue;
    if (!Number.isInteger(line.start) || !Number.isInteger(line.end)) continue;
    if (line.start < 0 || line.end <= line.start || line.end > text.length) continue;
    const rect = validRect(line.rect);
    if (!rect) continue;
    // Don't pick a winner when two plausible rows compete for the same text
    // or the OCR table is out of order. Keep checked text, with no boxes.
    if (line.start < previousEnd) return [];
    out.push({ start: line.start, end: line.end, rect });
    previousEnd = line.end;
  }
  return out;
}

export function validPhotoDimensions(width: unknown, height: unknown): { width: number; height: number } | null {
  if (typeof width !== 'number' || typeof height !== 'number') return null;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) return null;
  return { width, height };
}

/** Require complete non-whitespace coverage of the exact UTF-16 span. */
export function mapSpanToPhotoLines(span: VerifiedSpan, lines: PhotoLine[], text: string) {
  if (!Number.isInteger(span.start) || !Number.isInteger(span.end) || span.start < 0 ||
    span.end > text.length || span.start >= span.end || text.slice(span.start, span.end) !== span.excerpt) return null;
  const valid = sanitizePhotoLines(text, lines);
  const selected = valid.filter((line) => line.start < span.end && line.end > span.start);
  if (selected.length === 0) return null;
  const rectKey = ({ rect }: PhotoLine) => [rect.x, rect.y, rect.width, rect.height].map((n) => n.toFixed(5)).join(',');
  const counts = new Map<string, number>();
  for (const line of valid) {
    const key = rectKey(line);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  let next = span.start;
  for (const line of selected) {
    if (counts.get(rectKey(line)) !== 1 || (line.start > next && /\S/.test(text.slice(next, line.start)))) return null;
    next = line.end;
  }
  if (next < span.end && /\S/.test(text.slice(next, span.end))) return null;
  const x = Math.min(...selected.map(({ rect: r }) => r.x));
  const y = Math.min(...selected.map(({ rect: r }) => r.y));
  const width = Math.max(...selected.map(({ rect: r }) => r.x + r.width)) - x;
  const height = Math.max(...selected.map(({ rect: r }) => r.y + r.height)) - y;
  return { lines: selected, bounds: { x, y, width, height } };
}

/** Fit the complete union of checked lines without guessing letter positions. */
export function computePhotoTransform(bounds: PhotoRect | null) {
  if (!bounds) return { scale: 1, tx: 0, ty: 0 };
  const scale = Math.min(2.5, Math.max(1, Math.min(0.9 / bounds.width, 0.5 / bounds.height)));
  const clampAxis = (v: number) => Math.min(0, Math.max(1 - scale, v));
  return {
    scale,
    tx: clampAxis(0.5 - scale * (bounds.x + bounds.width / 2)),
    ty: clampAxis(0.5 - scale * (bounds.y + bounds.height / 2)),
  };
}
