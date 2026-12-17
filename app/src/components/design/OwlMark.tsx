import { OWL_EYES, OWL_H, OWL_ROWS, OWL_W, isBeak, runs } from './owl-art';

/** The pixel owl in two tones: body in currentColor, eyes and beak in --owl-eye. */
const MARK = runs(OWL_ROWS, (k, _x, y) =>
  k === '.' ? null : k === 'Y' || k === 'y' || isBeak(k, y) ? 'var(--owl-eye, #ffffff)' : 'currentColor',
);

/**
 * The flat owl mark: the mascot's pixel grid (owl-art.ts) as a small static
 * icon for buttons and the brand lockup. Decorative: pair it with visible text.
 */
export function OwlMark({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox={`0 0 ${OWL_W} ${OWL_H}`} shapeRendering="crispEdges" aria-hidden="true" focusable="false">
      {MARK.map((r, i) => (
        <rect key={i} x={r.x} y={r.y} width={r.w} height={1} fill={r.fill} />
      ))}
      {OWL_EYES.map((e) => (
        <rect key={e.x} x={e.x + 1} y={e.y + 1} width={2} height={2} fill="currentColor" />
      ))}
    </svg>
  );
}
