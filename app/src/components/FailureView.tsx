import { useMemo, useState } from 'react';
import type { CSSProperties } from 'react';
import type { ExtractionResult, FailureStateValue, Trap } from '../lib/types';
import type { PhotoEvidence } from '../lib/photo';
import { UI_COPY } from '../lib/ui-copy';
import { SourceDocument } from './SourceDocument';
import { VerificationStrip } from './VerificationStrip';
import { NextSteps, VerdictHead } from './VerdictParts';
import type { Tone } from './VerdictParts';
import { Split, TrapList, trapEvidence, useEvidenceSelection } from './result-shared';
import type { Icon } from './icons';
import { AlertTriangleIcon, ArrowLeftIcon, FileTextIcon, HelpCircleIcon, ShieldCheckIcon } from './icons';

const FAILURE_UI: Record<FailureStateValue, { title: string; pill: string; tone: Tone; Icon: Icon }> = {
  none: { title: 'I can’t read this letter yet', pill: 'Stopped', tone: 'neutral', Icon: HelpCircleIcon },
  needs_better_scan: { title: 'I can’t read this letter safely', pill: 'Needs a better copy', tone: 'warning', Icon: AlertTriangleIcon },
  needs_human_review: { title: 'I can’t read this letter yet', pill: 'Needs a person', tone: 'neutral', Icon: HelpCircleIcon },
  conflicting_information: { title: 'This letter contradicts itself', pill: 'Contradicts itself', tone: 'danger', Icon: AlertTriangleIcon },
};

/**
 * Refusal is a product state, not an error page: one calm bold line, the
 * page that was read, and one primary way forward. Nothing is guessed.
 */
export function FailureView({
  failure,
  onRestart,
  onSample,
  photoPath = false,
  photo,
  traps = [],
}: {
  failure: Extract<ExtractionResult, { kind: 'failure' }>;
  onRestart: () => void;
  /** Explicit sample-playback offer for live failures. Never called automatically. */
  onSample?: () => void;
  /** True when the failure came from photo intake. */
  photoPath?: boolean;
  photo?: PhotoEvidence;
  traps?: Trap[];
}) {
  const ui = FAILURE_UI[failure.failure];
  const copy = UI_COPY.en;
  const evidence = useMemo(() => trapEvidence(traps), [traps]);
  const { activeId, onEvidence, announcement, reset } = useEvidenceSelection(evidence);
  const retake = photoPath && failure.failure === 'needs_better_scan';
  const source = failure.source;
  const [imageFailed, setImageFailed] = useState(false);

  const left = (
    <article className="verdict" aria-labelledby="failure-title" data-failure={failure.failure}>
      <VerdictHead
        id="failure-title"
        title={photoPath && !failure.readingFailed ? failure.message : ui.title}
        sub={photoPath && !failure.readingFailed ? 'Owly stopped instead of guessing.' : failure.message}
        pill={{ tone: ui.tone, Icon: ui.Icon, label: retake ? copy.pill.fullPage : ui.pill }}
      />

      <TrapList traps={traps} activeId={activeId} onEvidence={onEvidence} copy={copy} canShow={!!source} />

      {retake ? (
        <section className="retake" aria-labelledby="retake-title">
          <h2 id="retake-title" className="retake-title">Take a photo of the full page</h2>
          <p className="retake-body">Get all four edges in the frame, including the bottom. Owly won’t guess a missing date.</p>
          <button type="button" className="btn btn--primary btn--lg" onClick={onRestart}>
            Retake full page
          </button>
        </section>
      ) : (
        <>
          <NextSteps title="What you can do" steps={failure.recovery} />
          <p className="safe-note">
            <ShieldCheckIcon size={16} /> A wrong date or amount can cost you money or a right you still have. No answer is better than a guess.
          </p>
        </>
      )}

      {onSample ? (
        <div className="sample-offer" role="note" data-live-failure-offer>
          <p className="sample-offer-title">Live reading didn’t complete</p>
          <p className="sample-offer-body">Nothing switches on its own. You can play a sample letter instead; it is labeled as a sample.</p>
          <button type="button" className="btn btn--secondary" onClick={onSample}>
            <FileTextIcon /> Play a sample letter
          </button>
        </div>
      ) : null}

      {!retake ? (
        <div className="actions">
          <button type="button" className="btn btn--primary" onClick={onRestart}>
            <ArrowLeftIcon /> Try another letter
          </button>
        </div>
      ) : null}
    </article>
  );

  // A photo refusal withholds what it could not confirm: show the still only.
  // The OCR text is offered only when traps need to point at exact lines.
  const showText = source && (!photoPath || traps.length > 0);
  const right = showText ? (
    <SourceDocument source={source} evidence={evidence} activeId={activeId} photo={photo} onReset={reset} />
  ) : photo && !imageFailed ? (
    <section className="letter" aria-label="Your photo">
      <div className="photo-viewer">
        <div className="photo-frame" style={{ aspectRatio: `${photo.width} / ${photo.height}`, '--ratio': photo.width / photo.height } as CSSProperties}>
          <img className="photo-still" src={photo.imageUrl} alt={photo.alt ?? 'Photo of the page you sent'} onError={() => setImageFailed(true)} />
        </div>
      </div>
    </section>
  ) : (
    <div className="letter letter--empty">
      <FileTextIcon size={28} />
      <p>No readable text came back from this letter.</p>
    </div>
  );

  return (
    <Split kind="failure" finalCard={false} onRestart={onRestart} announcement={announcement} left={left} right={right}
      strip={<VerificationStrip origin={failure.origin} telemetry={failure.verificationTelemetry} warnings={traps.length} photoPath={photoPath} />} />
  );
}
