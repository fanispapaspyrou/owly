import { useEffect, useId, useRef, type CSSProperties } from 'react';
import { IRIS_MASK, OWL_COLORS, OWL_EYES, OWL_H, OWL_ROWS, OWL_W, PUPIL_COLOR, runs } from './owl-art';
import '../../styles/owl.css';

/**
 * What the owl is doing. `working` reads left to right, `thinking` looks up,
 * `waiting` bobs while it waits for you, `blocked` narrows its eyes and
 * `done` smiles with its eyes and hops. A happy mood smiles too.
 */
export type OwlState = 'idle' | 'thinking' | 'working' | 'waiting' | 'blocked' | 'done';
export type OwlMood = 'neutral' | 'happy';

const BODY = runs(OWL_ROWS, (k) => OWL_COLORS[k] ?? null);
const IRIS_RUNS = runs(IRIS_MASK, (k) => (k === '#' ? '#' : null));
const FACE = OWL_COLORS.W;
const LINE = OWL_COLORS.o;

/**
 * Owly's mascot: a pixel-art white owl (grid in owl-art.ts), drawn as
 * crisp SVG rects. It blinks and, unless `followPointer` is off, looks toward
 * the pointer one pixel at a time. Decorative unless `label` is set. Size
 * comes from `size` or CSS. Under prefers-reduced-motion it holds still.
 */
export function OwlMascot({
  state = 'idle',
  mood = 'neutral',
  size,
  label = '',
  followPointer = true,
  className,
  style,
}: {
  state?: OwlState;
  mood?: OwlMood;
  size?: number;
  label?: string;
  followPointer?: boolean;
  className?: string;
  style?: CSSProperties;
}) {
  const uid = useId().replace(/:/g, '');
  const host = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const el = host.current;
    if (!el || !followPointer || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let frame = 0;
    let last: PointerEvent | null = null;
    // Whole pixels only: -1, 0 or 1 on each axis, with a dead zone around the owl.
    const step = (d: number, zone: number) => (d > zone ? 1 : d < -zone ? -1 : 0);
    const apply = () => {
      frame = 0;
      if (!last) return;
      const r = el.getBoundingClientRect();
      const zone = Math.max(40, r.width * 0.6);
      el.style.setProperty('--owl-x', String(step(last.clientX - (r.left + r.width / 2), zone)));
      el.style.setProperty('--owl-y', String(step(last.clientY - (r.top + r.height * 0.35), zone)));
    };
    const onMove = (e: PointerEvent) => {
      last = e;
      if (!frame) frame = requestAnimationFrame(apply);
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    return () => {
      window.removeEventListener('pointermove', onMove);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [followPointer]);

  const happy = mood === 'happy' || state === 'done';

  return (
    <span
      ref={host}
      className={['owl-mascot', className].filter(Boolean).join(' ')}
      data-state={state}
      data-happy={happy || undefined}
      role={label ? 'img' : undefined}
      aria-label={label || undefined}
      aria-hidden={label ? undefined : true}
      style={{ ...(size ? { width: size, height: size } : null), ...style }}
    >
      <svg viewBox={`0 0 ${OWL_W} ${OWL_H}`} width="100%" height="100%" shapeRendering="crispEdges" focusable="false" aria-hidden="true">
        <g className="owl-pose">
          {BODY.map((r, i) => (
            <rect key={i} x={r.x} y={r.y} width={r.w} height={1} fill={r.fill} />
          ))}
          {OWL_EYES.map((eye, i) => (
            <g key={i}>
              <clipPath id={`${uid}-iris${i}`}>
                {IRIS_RUNS.map((r, j) => (
                  <rect key={j} x={eye.x + r.x} y={eye.y + r.y} width={r.w} height={1} />
                ))}
              </clipPath>
              <g clipPath={`url(#${uid}-iris${i})`}>
                <g className="owl-pupil">
                  <rect x={eye.x + 1} y={eye.y + 1} width={2} height={2} fill={PUPIL_COLOR} />
                  <rect x={eye.x + 1} y={eye.y + 1} width={1} height={1} fill="#ffffff" />
                </g>
              </g>
              {/* Closed (blink) */}
              <g className="owl-lid-closed">
                <rect x={eye.x} y={eye.y} width={4} height={4} fill={FACE} />
                <rect x={eye.x} y={eye.y + 2} width={4} height={1} fill={LINE} />
              </g>
              {/* Narrowed from above (blocked) */}
              <g className="owl-lid-upper">
                <rect x={eye.x} y={eye.y} width={4} height={2} fill={FACE} />
                <rect x={eye.x} y={eye.y + 1} width={4} height={1} fill={LINE} />
              </g>
              {/* Smiling squint from below (happy) */}
              <rect className="owl-lid-lower" x={eye.x} y={eye.y + 2} width={4} height={2} fill={FACE} />
            </g>
          ))}
        </g>
      </svg>
    </span>
  );
}
