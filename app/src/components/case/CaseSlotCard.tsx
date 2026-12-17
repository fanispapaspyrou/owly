import { useId, useState } from 'react';
import type { ChangeEvent, DragEvent, RefObject } from 'react';
import { PHOTO_ACCEPT } from '../../lib/photo.ts';
import type {
  CaseDocument,
  CaseDocumentRole,
  CaseFact,
  CaseFactField,
  CaseSlot,
} from '../../lib/case/types.ts';
import {
  AlertTriangleIcon,
  CameraIcon,
  CheckCircleIcon,
  FileTextIcon,
  ShieldAlertIcon,
  UploadIcon,
  XCircleIcon,
} from '../icons.tsx';

export interface CaseSlotCardProps {
  slot: CaseSlot;
  canRetry: boolean;
  livePhotoEnabled?: boolean;
  fileInputRef: RefObject<HTMLInputElement | null>;
  onSubmitPhoto: (role: CaseDocumentRole, file: File) => void;
  onRetrySlot: (role: CaseDocumentRole) => void;
  onRemoveSlot: (role: CaseDocumentRole) => void;
}

const ROLE_COPY: Record<
  CaseDocumentRole,
  {
    title: string;
    subtitle: string;
    uploadLabel: string;
    replaceLabel: string;
    readingLabel: string;
    dropCta: string;
    dropHint: string;
  }
> = {
  bill: {
    title: 'Bill',
    subtitle: 'Notice or statement requesting payment',
    uploadLabel: 'Upload bill photo',
    replaceLabel: 'Replace bill',
    readingLabel: 'Reading bill photo…',
    dropCta: 'Add bill photo',
    dropHint: 'Drop or choose a JPEG or PNG',
  },
  receipt: {
    title: 'Receipt',
    subtitle: 'Bank transfer or payment confirmation',
    uploadLabel: 'Upload receipt photo',
    replaceLabel: 'Replace receipt',
    readingLabel: 'Reading receipt photo…',
    dropCta: 'Add receipt photo',
    dropHint: 'Drop or choose a JPEG or PNG',
  },
};

function findAnchoredFact(doc: CaseDocument, field: CaseFactField): CaseFact | null {
  const matches = doc.facts.filter((f) => f.field === field && f.status === 'anchored');
  return matches.length === 1 ? matches[0] : null;
}

function summarizeDocumentFacts(doc: CaseDocument): Array<{ label: string; value: string; mono?: boolean }> {
  const rows: Array<{ label: string; value: string; mono?: boolean }> = [];
  if (doc.role === 'bill') {
    const issuer = findAnchoredFact(doc, 'issuer');
    const amount = findAnchoredFact(doc, 'amount');
    const ref = findAnchoredFact(doc, 'payment_reference');
    const date = findAnchoredFact(doc, 'issue_date');
    if (issuer) rows.push({ label: 'Issuer', value: issuer.typedValue?.kind === 'party' ? issuer.typedValue.display : issuer.rawValue });
    if (amount) rows.push({ label: 'Amount', value: amount.typedValue?.kind === 'money' ? amount.typedValue.formatted : amount.rawValue, mono: true });
    if (ref) rows.push({ label: 'Reference', value: ref.rawValue, mono: true });
    if (date) rows.push({ label: 'Issued', value: date.rawValue });
  } else {
    const recipient = findAnchoredFact(doc, 'recipient');
    const amount = findAnchoredFact(doc, 'amount');
    const ref = findAnchoredFact(doc, 'payment_reference');
    const date = findAnchoredFact(doc, 'completed_date');
    const status = findAnchoredFact(doc, 'payment_status');
    if (recipient) rows.push({ label: 'Recipient', value: recipient.typedValue?.kind === 'party' ? recipient.typedValue.display : recipient.rawValue });
    if (amount) rows.push({ label: 'Amount', value: amount.typedValue?.kind === 'money' ? amount.typedValue.formatted : amount.rawValue, mono: true });
    if (ref) rows.push({ label: 'Reference', value: ref.rawValue, mono: true });
    if (date) rows.push({ label: 'Completed', value: date.rawValue });
    if (status) rows.push({ label: 'Status', value: status.rawValue });
  }
  return rows;
}

function ProvenanceBadge({ doc }: { doc: CaseDocument }) {
  if (doc.origin.mode === 'live') {
    return (
      <span className="badge badge--info" data-provenance="live">
        Live reading
      </span>
    );
  }
  return (
    <span className="badge" data-provenance="fixture">
      Sample playback · offline
    </span>
  );
}

/**
 * Single document capture/status card for the Bill or Receipt slot.
 * Honest live status only — never shows fake scanning animations or confidence percentages.
 */
export function CaseSlotCard({
  slot,
  canRetry,
  livePhotoEnabled = true,
  fileInputRef,
  onSubmitPhoto,
  onRetrySlot,
  onRemoveSlot,
}: CaseSlotCardProps) {
  const [dragActive, setDragActive] = useState(false);
  const headingId = useId();
  const inputId = useId();
  const copy = ROLE_COPY[slot.role];

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) onSubmitPhoto(slot.role, file);
  }

  function handleDragOver(event: DragEvent) {
    event.preventDefault();
    if (!livePhotoEnabled) return;
    setDragActive(true);
  }

  function handleDragLeave(event: DragEvent) {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setDragActive(false);
    }
  }

  function handleDrop(event: DragEvent) {
    event.preventDefault();
    setDragActive(false);
    if (!livePhotoEnabled) return;
    const file = event.dataTransfer.files?.[0];
    if (file) onSubmitPhoto(slot.role, file);
  }

  function triggerFilePicker() {
    if (!livePhotoEnabled) return;
    fileInputRef.current?.click();
  }

  const doc = slot.document;
  const warningIssues = doc ? doc.issues.filter((i) => i.severity === 'warning') : [];
  const errorIssues = doc ? doc.issues.filter((i) => i.severity === 'error') : [];
  const summaryRows = doc && slot.status === 'ready' ? summarizeDocumentFacts(doc) : [];
  const isHostile =
    slot.error?.code === 'hostile_document' ||
    Boolean(doc && (doc.injectionSpans.length > 0 || doc.issues.some((i) => i.code === 'hostile_instruction')));

  return (
    <section
      className="panel case-slot"
      aria-labelledby={headingId}
      data-slot-role={slot.role}
      data-slot-status={slot.status}
      data-drag={dragActive ? 'true' : 'false'}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <input
        ref={fileInputRef}
        id={inputId}
        className="sr-only"
        type="file"
        accept={PHOTO_ACCEPT}
        tabIndex={slot.status === 'empty' && livePhotoEnabled ? 0 : -1}
        disabled={!livePhotoEnabled}
        aria-label={copy.uploadLabel}
        onChange={handleFileChange}
      />

      <header className="panel-head case-slot-head">
        <div className="case-slot-title-wrap">
          <h2 id={headingId} className="panel-title">
            <FileTextIcon size={16} />
            <span>{copy.title}</span>
          </h2>
          <p className="subtle">{copy.subtitle}</p>
        </div>
        <div className="case-slot-badges">
          {slot.status === 'ready' && doc ? (
            <>
              <ProvenanceBadge doc={doc} />
              <span className="badge badge--success">
                <CheckCircleIcon size={12} /> Ready
              </span>
            </>
          ) : null}
          {slot.status === 'reading' ? (
            <span className="badge badge--info">Reading</span>
          ) : null}
          {slot.status === 'failed' ? (
            <>
              {doc ? <ProvenanceBadge doc={doc} /> : null}
              <span className={isHostile ? 'badge badge--danger' : 'badge badge--warning'}>
                {isHostile ? <ShieldAlertIcon size={12} /> : <XCircleIcon size={12} />}
                {isHostile ? 'Blocked' : 'Needs attention'}
              </span>
            </>
          ) : null}
        </div>
      </header>

      <div className="panel-body case-slot-body">
        {slot.status === 'empty' ? (
          livePhotoEnabled ? (
            <label className="case-slot-drop" htmlFor={inputId}>
              <span className="case-slot-drop-icon" aria-hidden="true">
                <CameraIcon size={22} />
              </span>
              <span className="case-slot-drop-cta">{copy.dropCta}</span>
              <span className="case-slot-drop-hint">{copy.dropHint}</span>
            </label>
          ) : (
            <div className="case-slot-drop case-slot-drop--disabled" role="note">
              <span className="case-slot-drop-icon" aria-hidden="true">
                <CameraIcon size={22} />
              </span>
              <span className="case-slot-drop-cta">Live photo reading unavailable in this build</span>
              <span className="case-slot-drop-hint">
                Run locally on macOS with VITE_PLAINPAPER_JUDGE_PHOTO=1, or load an offline sample below.
              </span>
            </div>
          )
        ) : null}

        {slot.status === 'reading' ? (
          <div className="case-slot-reading" role="status" aria-live="polite">
            <div className="case-slot-reading-row">
              <span className="spinner" aria-hidden="true" />
              <div className="case-slot-reading-text">
                <p className="case-slot-reading-title">{copy.readingLabel}</p>
                {slot.pending?.sourceLabel ? (
                  <p className="subtle">{slot.pending.sourceLabel}</p>
                ) : null}
              </div>
            </div>
            <div className="actions">
              <button type="button" className="btn btn--secondary btn--sm" onClick={triggerFilePicker}>
                <UploadIcon size={14} /> {copy.replaceLabel}
              </button>
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => onRemoveSlot(slot.role)}>
                Cancel
              </button>
            </div>
          </div>
        ) : null}

        {slot.status === 'ready' && doc ? (
          <div className="case-slot-ready stack">
            <div className="case-slot-meta">
              {doc.image ? (
                <div className="case-slot-thumb">
                  <img src={doc.image.imageUrl} alt={doc.image.alt ?? `${copy.title} photo preview`} />
                </div>
              ) : null}
              <div className="case-slot-summary">
                <p className="case-slot-source">{doc.sourceLabel}</p>
                {summaryRows.length > 0 ? (
                  <dl className="case-slot-facts">
                    {summaryRows.map((row) => (
                      <div key={row.label} className="case-slot-fact">
                        <dt>{row.label}</dt>
                        <dd className={row.mono ? 'case-mono case-selectable' : 'case-selectable'}>
                          {row.value}
                        </dd>
                      </div>
                    ))}
                  </dl>
                ) : (
                  <p className="subtle">No uniquely anchored fields found on this page.</p>
                )}
              </div>
            </div>

            {warningIssues.length > 0 ? (
              <div className="case-slot-warning" role="note">
                <AlertTriangleIcon size={16} />
                <div>
                  {warningIssues.map((issue, idx) => (
                    <p key={`${issue.code}-${idx}`}>{issue.message}</p>
                  ))}
                </div>
              </div>
            ) : null}

            <div className="actions">
              {livePhotoEnabled ? (
                <button type="button" className="btn btn--secondary btn--sm" onClick={triggerFilePicker}>
                  <UploadIcon size={14} /> {copy.replaceLabel}
                </button>
              ) : null}
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => onRemoveSlot(slot.role)}>
                Remove
              </button>
            </div>
          </div>
        ) : null}

        {slot.status === 'failed' ? (
          <div className="case-slot-failed stack">
            <div className={isHostile ? 'callout callout--danger' : 'callout callout--warning'} role="alert">
              <span className="callout-icon" aria-hidden="true">
                {isHostile ? <ShieldAlertIcon size={18} /> : <AlertTriangleIcon size={18} />}
              </span>
              <div>
                <p className="callout-title">
                  {slot.error?.message ??
                    errorIssues[0]?.message ??
                    `Could not accept this ${slot.role} photo.`}
                </p>
                {slot.error?.recovery && slot.error.recovery.length > 0 ? (
                  <ul className="case-slot-recovery">
                    {slot.error.recovery.map((step) => (
                      <li key={step}>{step}</li>
                    ))}
                  </ul>
                ) : null}
                {doc?.injectionSpans.length ? (
                  <blockquote className="quote">{doc.injectionSpans[0].excerpt}</blockquote>
                ) : null}
              </div>
            </div>

            <div className="actions">
              {canRetry && slot.error?.retryable !== false ? (
                <button
                  type="button"
                  className="btn btn--primary btn--sm"
                  onClick={() => onRetrySlot(slot.role)}
                >
                  Retry
                </button>
              ) : null}
              {livePhotoEnabled ? (
                <button type="button" className="btn btn--secondary btn--sm" onClick={triggerFilePicker}>
                  <UploadIcon size={14} /> {copy.replaceLabel}
                </button>
              ) : null}
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => onRemoveSlot(slot.role)}>
                Remove
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}
