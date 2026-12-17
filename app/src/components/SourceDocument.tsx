import { useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import type { InkRect, SourceDocument as SourceDoc, VerifiedSpan } from '../lib/types';
import type { PhotoEvidence, PhotoRect } from '../lib/photo';
import { mapSpanToPhotoLines, computePhotoTransform, validPhotoDimensions } from '../lib/photo-geometry';
import { ShieldAlertIcon } from './icons';

export interface EvidenceItem {
  id: string;
  /** What fact this excerpt backs, e.g. "the deadline". */
  label: string;
  span: VerifiedSpan | null;
  /** `trap` items are drawn in crimson with an icon, never by colour alone. */
  tone?: 'fact' | 'trap';
  /** Server-mapped OCR bounds; used only when local line mapping fails. */
  bounds?: InkRect | null;
}

interface Interval {
  start: number;
  end: number;
}

function mergeIntervals(intervals: Interval[]): Interval[] {
  const sorted = [...intervals].sort((a, b) => a.start - b.start);
  const merged: Interval[] = [];
  for (const i of sorted) {
    const last = merged[merged.length - 1];
    if (last && i.start <= last.end) last.end = Math.max(last.end, i.end);
    else merged.push({ ...i });
  }
  return merged;
}

interface Segment {
  start: number;
  end: number;
  active: boolean;
  subtle: boolean;
  flagged: boolean;
}

function buildSegments(textLen: number, subtle: Interval[], active: Interval | null, flagged: Interval[]): Segment[] {
  const points = new Set<number>([0, textLen]);
  for (const i of [...subtle, ...flagged]) {
    points.add(i.start);
    points.add(i.end);
  }
  if (active) {
    points.add(active.start);
    points.add(active.end);
  }
  const sorted = [...points].sort((a, b) => a - b);
  const segments: Segment[] = [];
  for (let k = 0; k < sorted.length - 1; k++) {
    const start = sorted[k];
    const end = sorted[k + 1];
    if (end <= start) continue;
    segments.push({
      start,
      end,
      subtle: subtle.some((i) => i.start <= start && end <= i.end),
      active: active !== null && active.start <= start && end <= active.end,
      flagged: flagged.some((i) => i.start <= start && end <= i.end),
    });
  }
  return segments;
}

function boxStyle(rect: PhotoRect) {
  return {
    left: `${rect.x * 100}%`,
    top: `${rect.y * 100}%`,
    width: `${rect.width * 100}%`,
    height: `${rect.height * 100}%`,
  };
}

/**
 * Pan/zoom to the target, but never so far that the target line itself is
 * cut: cap the scale at 1.8 and keep the whole line width inside the frame.
 */
function fitTransform(bounds: PhotoRect | null) {
  const base = computePhotoTransform(bounds);
  if (!bounds || base.scale <= 1) return base;
  const scale = Math.min(base.scale, 1.8, 0.94 / bounds.width);
  if (scale <= 1) return { scale: 1, tx: 0, ty: 0 };
  const clampAxis = (v: number) => Math.min(0, Math.max(1 - scale, v));
  return {
    scale,
    tx: clampAxis(0.5 - scale * (bounds.x + bounds.width / 2)),
    ty: clampAxis(0.5 - scale * (bounds.y + bounds.height / 2)),
  };
}

/** Map a span to photo geometry: exact OCR line mapping first, then server bounds. */
function mapToPhoto(span: VerifiedSpan, bounds: InkRect | null | undefined, photo: PhotoEvidence, text: string) {
  const mapped = mapSpanToPhotoLines(span, photo.lines, text);
  if (mapped) return { rects: mapped.lines.map((l) => l.rect), bounds: mapped.bounds };
  if (bounds) return { rects: [bounds], bounds };
  return null;
}

/**
 * The original letter. On the photo path: the corrected still, panned and
 * zoomed to the exact OCR line behind the selected fact or trap. On the text
 * path: the letter text with highlighter marks. Marks are not interactive —
 * selection happens from the card, and a live region there announces the
 * excerpt. Focus never leaves the activating control.
 */
export function SourceDocument({
  source,
  evidence,
  activeId,
  flaggedLines = [],
  compact = false,
  photo,
  onReset,
}: {
  source: SourceDoc;
  evidence: EvidenceItem[];
  activeId: string | null;
  /** Exact source lines the validator flagged as instructions to the system. */
  flaggedLines?: string[];
  compact?: boolean;
  photo?: PhotoEvidence;
  /** Clears the selection ("Whole page"). */
  onReset?: () => void;
}) {
  const activeRef = useRef<HTMLElement | null>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const [imageState, setImageState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const imageRenderable = imageState !== 'failed' && !!photo?.imageUrl &&
    validPhotoDimensions(photo.width, photo.height) !== null;
  const [mode, setMode] = useState<'photo' | 'text'>(imageRenderable ? 'photo' : 'text');
  const effectiveMode: 'photo' | 'text' = imageRenderable ? mode : 'text';

  useEffect(() => {
    if (!imageRenderable && mode !== 'text') setMode('text');
  }, [imageRenderable, mode]);

  const activeItem = useMemo(
    () => evidence.find((e) => e.id === activeId && e.span !== null) ?? null,
    [evidence, activeId],
  );
  const active = activeItem?.span ?? null;
  const activeTone = activeItem?.tone ?? 'fact';

  const subtle = useMemo(
    () => mergeIntervals(evidence
      .filter((e) => e.span !== null && e.id !== activeId && e.tone !== 'trap')
      .map((e) => ({ start: e.span!.start, end: e.span!.end }))),
    [evidence, activeId],
  );

  const flagged = useMemo(() => {
    const fromLines = flaggedLines
      .map((line) => ({ start: source.text.indexOf(line), end: source.text.indexOf(line) + line.length }))
      .filter((i) => i.start !== -1 && i.end > i.start);
    const fromTraps = evidence
      .filter((e) => e.tone === 'trap' && e.span && e.id !== activeId)
      .map((e) => ({ start: e.span!.start, end: e.span!.end }));
    return mergeIntervals([...fromLines, ...fromTraps]);
  }, [source.text, flaggedLines, evidence, activeId]);

  const segments = useMemo(
    () => buildSegments(source.text.length, subtle, active, flagged),
    [source.text, subtle, active, flagged],
  );

  const photoReady = !!photo && imageRenderable && imageState === 'ready';

  const activeMapping = useMemo(() => {
    if (!photoReady || !activeItem?.span) return null;
    return mapToPhoto(activeItem.span, activeItem.bounds, photo!, source.text);
  }, [photoReady, photo, activeItem, source.text]);

  // Faint crimson outlines on every trap line, so a blocked page shows where
  // the problems are before anything is selected.
  const trapRects = useMemo(() => {
    if (!photoReady) return [];
    return evidence
      .filter((e) => e.tone === 'trap' && e.span && e.id !== activeId)
      .flatMap((e) => mapToPhoto(e.span!, e.bounds, photo!, source.text)?.rects ?? []);
  }, [photoReady, photo, evidence, activeId, source.text]);

  const transform = fitTransform(activeMapping?.bounds ?? null);
  const zoomed = transform.scale !== 1 || transform.tx !== 0 || transform.ty !== 0;
  const fallbackExcerpt = effectiveMode === 'photo' && activeItem?.span && !activeMapping && imageState === 'ready'
    ? activeItem.span.excerpt
    : null;

  useEffect(() => {
    if (effectiveMode !== 'text') return;
    const mark = activeRef.current;
    const canvas = canvasRef.current;
    if (!mark || !canvas) return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    // Scroll inside the viewer only, so the card the person is reading stays put.
    const top = mark.getBoundingClientRect().top - canvas.getBoundingClientRect().top + canvas.scrollTop - canvas.clientHeight / 3;
    canvas.scrollTo({ top: Math.max(0, top), behavior: reduce ? 'auto' : 'smooth' });
    if (window.matchMedia?.('(max-width: 63.99rem)').matches) {
      canvas.scrollIntoView({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' });
    }
  }, [activeId, effectiveMode]);

  useEffect(() => {
    if (effectiveMode !== 'photo' || !activeId) return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    // Stacked (mobile) layout: bring the photo into view without moving focus.
    if (window.matchMedia?.('(max-width: 63.99rem)').matches) {
      frameRef.current?.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
    }
  }, [activeId, effectiveMode]);

  let activeAssigned = false;

  return (
    <section className="letter" aria-labelledby="source-title" data-view-mode={effectiveMode}>
      <header className="letter-head">
        <h2 id="source-title" className="letter-title">Original letter</h2>
        <div className="letter-tools">
          {onReset && activeId ? (
            <button type="button" className="btn btn--ghost btn--sm" onClick={onReset}>
              Whole page
            </button>
          ) : null}
          {imageRenderable ? (
            <div className="segmented" role="group" aria-label="Source view">
              <button type="button" className="segmented-btn" aria-pressed={effectiveMode === 'photo'} onClick={() => setMode('photo')}>
                Photo
              </button>
              <button type="button" className="segmented-btn" aria-pressed={effectiveMode === 'text'} onClick={() => setMode('text')}>
                Text
              </button>
            </div>
          ) : null}
        </div>
      </header>

      {effectiveMode === 'photo' && photo ? (
        <div className="photo-viewer">
          <div className="photo-frame" ref={frameRef} style={{ aspectRatio: `${photo.width} / ${photo.height}`, '--ratio': photo.width / photo.height } as CSSProperties}>
            <div
              className="photo-stage"
              data-zoomed={zoomed ? 'true' : 'false'}
              style={{ transform: `translate(${transform.tx * 100}%, ${transform.ty * 100}%) scale(${transform.scale})` }}
            >
              <img
                className="photo-still"
                src={photo.imageUrl}
                alt={photo.alt ?? `${source.label}: photo of the page`}
                draggable={false}
                onLoad={({ currentTarget: img }) => setImageState(
                  img.naturalWidth === photo.width && img.naturalHeight === photo.height ? 'ready' : 'failed',
                )}
                onError={() => setImageState('failed')}
              />
              <div className="photo-overlay" aria-hidden="true">
                {trapRects.map((rect, i) => (
                  <div key={`trap-${i}`} className="photo-box" data-box="trap" style={boxStyle(rect)} />
                ))}
                {(activeMapping?.rects ?? []).map((rect, i) => (
                  <div key={`active-${i}`} className="photo-box" data-box="active" data-tone={activeTone} style={boxStyle(rect)}>
                    {activeTone === 'trap' && i === 0 ? (
                      <span className="photo-box-flag"><ShieldAlertIcon size={14} /></span>
                    ) : null}
                  </div>
                ))}
              </div>
            </div>
          </div>

          {fallbackExcerpt !== null ? (
            <div className="viewer-fallback" role="note">
              <p className="viewer-fallback-title">Couldn’t place this line on the photo. Here it is from the text:</p>
              <p className="viewer-fallback-quote"><mark>{fallbackExcerpt}</mark></p>
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => setMode('text')}>
                Show the letter text
              </button>
            </div>
          ) : null}
        </div>
      ) : (
        <div
          className="viewer-canvas"
          ref={canvasRef}
          style={compact ? { maxHeight: '28rem' } : undefined}
          tabIndex={0}
          role="region"
          aria-label={`Original letter text: ${source.label}`}
        >
          <div className="paper" lang={source.language === 'other' ? undefined : source.language}>
            {segments.map((seg, index) => {
              const text = source.text.slice(seg.start, seg.end);
              if (seg.active) {
                const first = !activeAssigned;
                activeAssigned = true;
                return (
                  <mark
                    key={index}
                    data-active="true"
                    data-tone={activeTone}
                    ref={first ? (el) => { activeRef.current = el; } : undefined}
                  >
                    {text}
                  </mark>
                );
              }
              if (seg.flagged) {
                return (
                  <mark key={index} className="flag">
                    <span className="sr-only">Flagged: </span>
                    {text}
                  </mark>
                );
              }
              if (seg.subtle) return <mark key={index}>{text}</mark>;
              return <span key={index}>{text}</span>;
            })}
          </div>
        </div>
      )}
    </section>
  );
}
