import { useEffect, useId, useRef, useState } from 'react';
import type { DisplayPrefs } from '../hooks/useDisplayPrefs';
import { OwlMascot, type OwlMood, type OwlState } from './design/OwlMascot';
import { SlidersIcon } from './icons';

/** What the owl in the top bar shows, derived from the current view. */
export interface OwlStatus {
  state: OwlState;
  mood: OwlMood;
  /** Short status line beside the name, e.g. "Ready". Announced politely. */
  label: string;
}

export type JourneyStep = 'vet' | 'receipts' | 'reply';

export interface JourneyProgress {
  current: JourneyStep;
  /** Steps the person can jump to right now. The current step is always reachable. */
  reachable: ReadonlySet<JourneyStep>;
  /** Steps already finished, marked with a check. */
  done: ReadonlySet<JourneyStep>;
  onStep: (step: JourneyStep) => void;
}

const STEPS: ReadonlyArray<{ id: JourneyStep; label: string; short: string }> = [
  { id: 'vet', label: 'Vet the notice', short: 'Notice' },
  { id: 'receipts', label: 'Check receipts', short: 'Receipts' },
  { id: 'reply', label: 'Review the reply', short: 'Reply' },
];

const stroke = {
  width: 14,
  height: 14,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2.25,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
  focusable: false,
} as const;

/**
 * The app's one bar: the live owl and its status, the three-step journey
 * (vet the notice, check receipts, review the reply) and display settings.
 * The stepper is navigation: finished and current steps are buttons, later
 * steps are plain text until the evidence unlocks them.
 */
export function AppHeader({
  prefs,
  owl,
  progress,
  onHome,
  onLanding,
}: {
  prefs: DisplayPrefs;
  owl: OwlStatus;
  progress: JourneyProgress;
  onHome: () => void;
  onLanding: () => void;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    }
    function onPointer(e: PointerEvent) {
      const t = e.target as Node;
      if (!panelRef.current?.contains(t) && !triggerRef.current?.contains(t)) setOpen(false);
    }
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    panelRef.current?.querySelector<HTMLElement>('button')?.focus();
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
    };
  }, [open]);

  const currentIndex = STEPS.findIndex((s) => s.id === progress.current);

  return (
    <header className="topbar">
      <div className="topbar-inner">
        <div className="bar-brand">
          <a
            className="brand"
            href="/"
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
              e.preventDefault();
              onLanding();
            }}
          >
            <OwlMascot className="bar-owl" size={40} state={owl.state} mood={owl.mood} />
            <span className="brand-word">Owly</span>
          </a>
          <span className="bar-status" role="status">
            <span className="bar-dot" data-state={owl.state} aria-hidden="true" />
            {owl.label}
          </span>
        </div>

        <nav className="stepper" aria-label="Your progress">
          <ol>
            {STEPS.map((step, i) => {
              const isCurrent = step.id === progress.current;
              const isDone = progress.done.has(step.id);
              const reachable = isCurrent || progress.reachable.has(step.id);
              const content = (
                <>
                  <span className="step-mark" aria-hidden="true">
                    {isDone && !isCurrent ? (
                      <svg {...stroke}><path d="M5 12.5 10 17 19 7" /></svg>
                    ) : (
                      i + 1
                    )}
                  </span>
                  <span className="step-label">{step.label}</span>
                  <span className="step-short" aria-hidden="true">{step.short}</span>
                  {isDone && !isCurrent ? <span className="sr-only"> (done)</span> : null}
                </>
              );
              return (
                <li
                  key={step.id}
                  className="step"
                  data-state={isCurrent ? 'current' : isDone ? 'done' : i < currentIndex ? 'done' : 'later'}
                >
                  {reachable ? (
                    <button
                      type="button"
                      className="step-btn"
                      aria-current={isCurrent ? 'step' : undefined}
                      onClick={() => progress.onStep(step.id)}
                    >
                      {content}
                    </button>
                  ) : (
                    <span className="step-btn" aria-disabled="true">{content}</span>
                  )}
                </li>
              );
            })}
          </ol>
        </nav>

        <div className="topbar-actions">
          <button type="button" className="btn btn--ghost bar-new" onClick={onHome}>
            New check
          </button>
          <div className="popover-anchor">
            <button
              ref={triggerRef}
              type="button"
              className="btn btn--ghost"
              aria-expanded={open}
              aria-controls={`${id}-display`}
              onClick={() => setOpen((v) => !v)}
            >
              <SlidersIcon /> <span className="bar-display-word">Display</span>
            </button>
            {open ? (
              <div ref={panelRef} id={`${id}-display`} className="popover" role="group" aria-label="Display settings">
                <div className="popover-label">Display</div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={prefs.highContrast}
                  className="switch-row"
                  onClick={prefs.toggleContrast}
                >
                  <span className="switch-row-text">
                    High contrast
                    <small>White on black, stronger outlines</small>
                  </span>
                  <span className="switch" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  role="switch"
                  aria-checked={prefs.largeText}
                  className="switch-row"
                  onClick={prefs.toggleLargeText}
                >
                  <span className="switch-row-text">
                    Larger text
                    <small>Scales the whole page by 20%</small>
                  </span>
                  <span className="switch" aria-hidden="true" />
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </header>
  );
}
