import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

/**
 * A strip of highlighter tape that scrolls forever, laid at an angle in
 * highlighter yellow (the evidence colour), pausing under reduced motion.
 * The second copy of the content is hidden from screen readers.
 */
export function InfiniteRibbon({
  children,
  rotation = 0,
  duration = 40,
  reverse = false,
  tone = 'yellow',
  className,
}: {
  children: ReactNode;
  rotation?: number;
  duration?: number;
  reverse?: boolean;
  tone?: 'yellow' | 'ink';
  className?: string;
}) {
  return (
    <div
      className={cn(
        'ribbon relative left-1/2 w-[120vw] -translate-x-1/2 overflow-hidden py-2.5 shadow-[0_10px_30px_-12px_rgba(31,63,112,0.35)]',
        tone === 'yellow' ? 'bg-hl text-ink' : 'bg-ink text-white',
        className,
      )}
      style={{ rotate: `${rotation}deg` }}
    >
      <div
        className="ribbon-track flex w-max"
        style={{ animationDuration: `${duration}s`, animationDirection: reverse ? 'reverse' : 'normal' }}
      >
        <div className="flex shrink-0 items-center">{children}</div>
        <div className="flex shrink-0 items-center" aria-hidden="true">
          {children}
        </div>
      </div>
    </div>
  );
}
