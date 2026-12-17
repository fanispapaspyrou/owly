import { useEffect, useState } from 'react';
import { useReducedMotion } from 'motion/react';

/**
 * Random characters settle into the real text, left to right: digits decode
 * from digits, letters from letters, spaces and punctuation stay. Screen
 * readers get the final text once; the scramble is hidden from them.
 */
const DIGITS = '0123456789';
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

export function TextDecode({
  children,
  duration = 900,
  replayKey = 0,
  className,
}: {
  children: string;
  duration?: number;
  replayKey?: string | number;
  className?: string;
}) {
  const reduced = useReducedMotion();
  const [shown, setShown] = useState(children);

  useEffect(() => {
    if (reduced) {
      setShown(children);
      return;
    }
    const chars = children.split('');
    const start = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const settled = Math.floor(t * chars.length);
      setShown(
        chars
          .map((ch, i) => {
            if (i < settled) return ch;
            if (/[0-9]/.test(ch)) return DIGITS[Math.floor(Math.random() * 10)];
            if (/[A-Za-z]/.test(ch)) return LETTERS[Math.floor(Math.random() * LETTERS.length)];
            return ch;
          })
          .join(''),
      );
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [children, duration, replayKey, reduced]);

  return (
    <span className={className}>
      <span className="sr-only">{children}</span>
      <span aria-hidden="true">{shown}</span>
    </span>
  );
}
