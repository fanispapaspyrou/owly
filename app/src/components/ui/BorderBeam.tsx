import type { CSSProperties, ReactNode } from 'react';
import { cn } from '../../lib/cn';

/**
 * A thin light that travels around a card's edge in Owly's daylight
 * colours (sky blue into highlighter yellow). Pure CSS: a conic gradient
 * masked to the border, still under reduced motion.
 */
export function BorderBeam({
  children,
  duration = 7,
  radius = 20,
  width = 1.5,
  className,
}: {
  children: ReactNode;
  duration?: number;
  radius?: number;
  width?: number;
  className?: string;
}) {
  return (
    <div className={cn('relative', className)} style={{ borderRadius: radius }}>
      {children}
      <span
        aria-hidden="true"
        className="beam pointer-events-none absolute inset-0"
        style={{ '--beam-dur': `${duration}s`, '--beam-w': `${width}px`, borderRadius: radius } as CSSProperties}
      />
    </div>
  );
}
