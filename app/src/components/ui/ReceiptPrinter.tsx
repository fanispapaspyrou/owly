import type { ReactNode } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { cn } from '../../lib/cn';

/**
 * A till that prints the chosen receipt: the paper feeds out of the slot with
 * a slight curl, and the previous one is torn off. Under reduced motion it
 * swaps in place.
 */
export function ReceiptPrinter({ printKey, children, className }: { printKey: string; children: ReactNode; className?: string }) {
  const reduced = useReducedMotion();
  return (
    <div className={cn('relative mx-auto w-full max-w-[22rem]', className)}>
      {/* The till head and its slot */}
      <div aria-hidden="true" className="till relative z-10 h-14 rounded-[18px] px-5">
        <span className="absolute top-1/2 left-5 size-2 -translate-y-1/2 rounded-full bg-[#7be0a5] shadow-[0_0_8px_#7be0a5]" />
        <span className="absolute top-1/2 left-9 -translate-y-1/2 font-mono text-[0.625rem] tracking-[0.2em] text-white/55 uppercase">
          Harborview Bank
        </span>
        <span className="till-slot absolute right-4 bottom-2.5 left-4 h-[5px] rounded-full" />
      </div>
      <div className="relative -mt-4 overflow-hidden px-6 pt-4 pb-6 [perspective:900px]">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={printKey}
            className="receipt-paper origin-top"
            initial={reduced ? { opacity: 0 } : { y: '-102%', rotateX: -14 }}
            animate={reduced ? { opacity: 1 } : { y: '0%', rotateX: 0 }}
            exit={reduced ? { opacity: 0 } : { y: '24%', opacity: 0, rotate: 2.5, transition: { duration: 0.22, ease: 'easeIn' } }}
            transition={{ type: 'spring', stiffness: 70, damping: 17, mass: 0.9 }}
          >
            {children}
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}

/** A barcode drawn from a reference: deterministic bars, decorative. */
export function Barcode({ value, className }: { value: string; className?: string }) {
  const bars: number[] = [];
  for (const ch of value.padEnd(12, '0')) {
    const n = ch.charCodeAt(0);
    bars.push(1 + (n % 3), 1 + ((n >> 2) % 2), 2 + (n % 2), 1);
  }
  let x = 0;
  return (
    <svg aria-hidden="true" className={className} viewBox={`0 0 ${bars.reduce((a, b) => a + b, 0)} 20`} preserveAspectRatio="none">
      {bars.map((w, i) => {
        const r = i % 2 === 0 ? <rect key={i} x={x} y={0} width={w} height={20} fill="currentColor" /> : null;
        x += w;
        return r;
      })}
    </svg>
  );
}
