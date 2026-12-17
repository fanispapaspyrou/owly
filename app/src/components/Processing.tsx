import { EXTRACT_STEPS, type ExtractStep } from '../lib/extract';
import { CheckCircleIcon, CircleDashedIcon } from './icons';

/**
 * Processing state. The step list is visual; one polite live region announces
 * the current step once per change.
 */
export function Processing({ step }: { step: ExtractStep['id'] }) {
  const visible = EXTRACT_STEPS.filter((s) => s.id !== 'done');
  const currentIndex = EXTRACT_STEPS.findIndex((s) => s.id === step);
  const progress = Math.min(1, (currentIndex + 1) / visible.length);
  const current = EXTRACT_STEPS[currentIndex];

  return (
    <div className="page">
      <section className="panel processing enter" aria-labelledby="processing-title">
        <div className="progress" aria-hidden="true">
          <div className="progress-bar" style={{ transform: `scaleX(${progress})` }} />
        </div>
        <div className="processing-body">
          <h1 id="processing-title" className="processing-title" data-view-heading tabIndex={-1}>
            Reading your letter
          </h1>
          <p className="processing-lead">
            Each fact is checked against the original text before you see it.
          </p>
          <p className="sr-only" role="status" aria-live="polite">
            {current && current.id !== 'done' ? current.label : ''}
          </p>
          <ol className="step-list">
            {visible.map((s, index) => {
              const state = currentIndex > index ? 'done' : currentIndex === index ? 'active' : 'pending';
              return (
                <li key={s.id} className="step" data-state={state}>
                  {state === 'done' ? (
                    <CheckCircleIcon size={16} />
                  ) : state === 'active' ? (
                    <span className="spinner" aria-hidden="true" />
                  ) : (
                    <CircleDashedIcon size={16} />
                  )}
                  <span>{s.label}</span>
                  <span className="sr-only">
                    {state === 'done' ? ' — finished' : state === 'active' ? ' — in progress' : ' — waiting'}
                  </span>
                </li>
              );
            })}
          </ol>
        </div>
      </section>
    </div>
  );
}
