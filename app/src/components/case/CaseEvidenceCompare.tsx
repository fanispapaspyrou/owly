import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import {
  computePhotoTransform,
  mapSpanToPhotoLines,
  validPhotoDimensions,
} from '../../lib/photo-geometry.ts';
import type { PhotoRect } from '../../lib/photo-geometry.ts';
import type {
  CaseComparisonField,
  CaseDocument,
  CaseDocumentRole,
  CaseFact,
  CaseFactField,
  CaseFinding,
  CaseFindingOutcome,
  CaseValueDiff,
} from '../../lib/case/types.ts';
import {
  AlertTriangleIcon,
  CheckCircleIcon,
  ClockIcon,
  EyeIcon,
  HelpCircleIcon,
  ShieldAlertIcon,
} from '../icons.tsx';

export interface CaseEvidenceCompareProps {
  bill: CaseDocument | null;
  receipt: CaseDocument | null;
  findings: CaseFinding[];
  selectedField: CaseComparisonField;
  selectedFactId: string | null;
  onSelectField: (field: CaseComparisonField) => void;
}

interface ComparisonRowSpec {
  field: Exclude<CaseComparisonField, 'document'>;
  label: string;
  billField: CaseFactField | null;
  receiptField: CaseFactField | null;
  mono?: boolean;
}

const COMPARISON_ROWS: readonly ComparisonRowSpec[] = [
  {
    field: 'payment_reference',
    label: 'Payment reference',
    billField: 'payment_reference',
    receiptField: 'payment_reference',
    mono: true,
  },
  {
    field: 'amount',
    label: 'Amount & currency',
    billField: 'amount',
    receiptField: 'amount',
    mono: true,
  },
  {
    field: 'party',
    label: 'Issuer & recipient',
    billField: 'issuer',
    receiptField: 'recipient',
  },
  {
    field: 'chronology',
    label: 'Dates',
    billField: 'issue_date',
    receiptField: 'completed_date',
  },
  {
    field: 'payment_status',
    label: 'Transfer status',
    billField: null,
    receiptField: 'payment_status',
  },
];

const OUTCOME_BADGE: Record<
  CaseFindingOutcome,
  { label: string; badgeClass: string; tone: 'success' | 'danger' | 'warning' | 'neutral' }
> = {
  match: { label: 'Matches', badgeClass: 'badge badge--success', tone: 'success' },
  conflict: { label: 'Different', badgeClass: 'badge badge--danger', tone: 'danger' },
  insufficient: { label: 'Unclear', badgeClass: 'badge badge--warning', tone: 'warning' },
  chronology_blocked: { label: 'Date order', badgeClass: 'badge badge--warning', tone: 'warning' },
  blocked: { label: 'Blocked', badgeClass: 'badge badge--danger', tone: 'danger' },
};

function fitCaseTransform(bounds: PhotoRect | null) {
  const base = computePhotoTransform(bounds);
  if (!bounds || base.scale <= 1) return base;
  const scale = Math.min(base.scale, 1.8, 0.92 / bounds.width);
  if (scale <= 1) return { scale: 1, tx: 0, ty: 0 };
  const clampAxis = (v: number) => Math.min(0, Math.max(1 - scale, v));
  return {
    scale,
    tx: clampAxis(0.5 - scale * (bounds.x + bounds.width / 2)),
    ty: clampAxis(0.5 - scale * (bounds.y + bounds.height / 2)),
  };
}

function boxStyle(rect: PhotoRect): CSSProperties {
  return {
    left: `${rect.x * 100}%`,
    top: `${rect.y * 100}%`,
    width: `${rect.width * 100}%`,
    height: `${rect.height * 100}%`,
  };
}

function getFactForDoc(
  doc: CaseDocument | null,
  factField: CaseFactField | null,
  preferredFactId: string | null,
): CaseFact | null {
  if (!doc || !factField) return null;
  if (preferredFactId) {
    const exact = doc.facts.find((f) => f.id === preferredFactId && f.field === factField);
    if (exact) return exact;
  }
  const anchored = doc.facts.find((f) => f.field === factField && f.status === 'anchored');
  if (anchored) return anchored;
  return doc.facts.find((f) => f.field === factField) ?? null;
}

function getFactGeometry(
  doc: CaseDocument | null,
  fact: CaseFact | null,
): { bounds: PhotoRect; rects: PhotoRect[] } | null {
  if (!doc || !fact?.anchor) return null;
  if (fact.anchor.bounds) {
    const rects =
      fact.anchor.lines.length > 0
        ? fact.anchor.lines.map((line) => line.rect)
        : [fact.anchor.bounds];
    return { bounds: fact.anchor.bounds, rects };
  }
  const mapped = mapSpanToPhotoLines(fact.anchor.contextSpan, doc.ocr.lines, doc.ocr.text);
  if (!mapped) return null;
  return { bounds: mapped.bounds, rects: mapped.lines.map((line) => line.rect) };
}

function displayFactValue(fact: CaseFact | null): string | null {
  if (!fact) return null;
  if (fact.typedValue) {
    switch (fact.typedValue.kind) {
      case 'reference':
        return fact.typedValue.verbatim;
      case 'money':
        return fact.typedValue.formatted || fact.rawValue;
      case 'party':
        return fact.typedValue.display || fact.rawValue;
      case 'date':
        return `${fact.rawValue} (${fact.typedValue.iso})`;
      case 'payment_status':
        return fact.rawValue;
    }
  }
  return fact.rawValue || null;
}

/**
 * Produce a plain-language, screen-reader-safe explanation of character differences
 * (e.g. "Digit 6 differs: 9 on bill versus 8 on receipt.") that does not depend on
 * visual zoom or color.
 */
export function describeValueDiff(diff: CaseValueDiff): string {
  const billChars = Array.from(diff.billValue);
  const receiptChars = Array.from(diff.receiptValue);
  if (diff.diffIndices.length === 0) return '';

  const allNumeric = /^\d+$/.test(diff.billValue) && /^\d+$/.test(diff.receiptValue);
  const unit = allNumeric ? 'Digit' : 'Character';
  const unitPlural = allNumeric ? 'Digits' : 'Characters';

  if (diff.diffIndices.length === 1) {
    const idx = diff.diffIndices[0];
    const billChar = billChars[idx] ?? 'missing';
    const receiptChar = receiptChars[idx] ?? 'missing';
    return `${unit} ${idx + 1} differs: ${billChar} on bill versus ${receiptChar} on receipt.`;
  }

  if (diff.diffIndices.length <= 3) {
    const parts = diff.diffIndices.map((idx) => {
      const billChar = billChars[idx] ?? 'missing';
      const receiptChar = receiptChars[idx] ?? 'missing';
      return `position ${idx + 1} (${billChar} vs ${receiptChar})`;
    });
    return `${unitPlural} differ at ${parts.join(', ')}.`;
  }

  const first = (diff.firstDiffIndex ?? diff.diffIndices[0]) + 1;
  return `Values differ starting at ${unit.toLowerCase()} ${first}: "${diff.billValue}" on bill versus "${diff.receiptValue}" on receipt.`;
}

function DiffValueText({
  value,
  diff,
  side,
  mono,
}: {
  value: string;
  diff: CaseValueDiff | null;
  side: CaseDocumentRole;
  mono?: boolean;
}) {
  const diffSet = useMemo(() => new Set(diff?.diffIndices ?? []), [diff]);
  const chars = useMemo(() => Array.from(value), [value]);
  const hasDiff = diff !== null && diffSet.size > 0;

  return (
    <span className={mono ? 'case-val case-mono case-selectable' : 'case-val case-selectable'}>
      {hasDiff
        ? chars.map((ch, idx) =>
            diffSet.has(idx) ? (
              <mark
                key={`${side}-${idx}`}
                className="case-diff-char"
                data-diff-char="true"
                data-diff-index={idx}
                data-side={side}
              >
                {ch}
              </mark>
            ) : (
              <span key={`${side}-${idx}`}>{ch}</span>
            ),
          )
        : value}
    </span>
  );
}

function renderOcrExcerptLines(doc: CaseDocument, fact: CaseFact | null) {
  const lines = doc.ocr.text.split('\n');
  if (!fact?.anchor) {
    return lines.slice(0, 8).map((line, i) => (
      <div key={i} className="case-ocr-line">
        {line}
      </div>
    ));
  }

  const ctxStart = fact.anchor.contextSpan.start;
  const ctxEnd = fact.anchor.contextSpan.end;
  const valStart = fact.anchor.valueSpan.start;
  const valEnd = fact.anchor.valueSpan.end;

  let cursor = 0;
  const lineEntries = lines.map((text, idx) => {
    const start = cursor;
    const end = start + text.length;
    cursor = end + 1;
    const isHit = start < ctxEnd && end > ctxStart;
    return { idx, text, start, end, isHit };
  });

  const firstHit = lineEntries.findIndex((entry) => entry.isHit);
  const windowStart = firstHit === -1 ? 0 : Math.max(0, firstHit - 1);
  const windowEnd = firstHit === -1 ? Math.min(lines.length, 6) : Math.min(lines.length, firstHit + 2);
  const visible = lineEntries.slice(windowStart, windowEnd);

  return visible.map((entry) => {
    if (!entry.isHit) {
      return (
        <div key={entry.idx} className="case-ocr-line case-ocr-line--context">
          {entry.text}
        </div>
      );
    }

    const relValStart = Math.max(0, valStart - entry.start);
    const relValEnd = Math.min(entry.text.length, valEnd - entry.start);
    if (relValEnd > relValStart) {
      return (
        <div key={entry.idx} className="case-ocr-line case-ocr-line--active">
          <span>{entry.text.slice(0, relValStart)}</span>
          <mark className="case-ocr-mark">{entry.text.slice(relValStart, relValEnd)}</mark>
          <span>{entry.text.slice(relValEnd)}</span>
        </div>
      );
    }

    return (
      <div key={entry.idx} className="case-ocr-line case-ocr-line--active">
        <mark className="case-ocr-mark">{entry.text}</mark>
      </div>
    );
  });
}

function OutcomeIcon({ outcome }: { outcome: CaseFindingOutcome }) {
  switch (outcome) {
    case 'match':
      return <CheckCircleIcon size={14} />;
    case 'conflict':
    case 'blocked':
      return <ShieldAlertIcon size={14} />;
    case 'chronology_blocked':
      return <ClockIcon size={14} />;
    case 'insufficient':
      return <HelpCircleIcon size={14} />;
  }
}

interface SourceCropCardProps {
  role: CaseDocumentRole;
  doc: CaseDocument | null;
  fact: CaseFact | null;
  fieldLabel: string;
  outcome: CaseFindingOutcome | null;
  diff: CaseValueDiff | null;
  mono?: boolean;
  expandBtnRef: (el: HTMLButtonElement | null) => void;
  onExpand: (role: CaseDocumentRole) => void;
}

function SourceCropCard({
  role,
  doc,
  fact,
  fieldLabel,
  outcome,
  diff,
  mono,
  expandBtnRef,
  onExpand,
}: SourceCropCardProps) {
  const [imageFailed, setImageFailed] = useState(false);
  const roleTitle = role === 'bill' ? 'Bill' : 'Receipt';

  useEffect(() => {
    setImageFailed(false);
  }, [doc?.id, doc?.image?.imageUrl]);

  const geometry = useMemo(() => getFactGeometry(doc, fact), [doc, fact]);
  const validDims = doc?.image ? validPhotoDimensions(doc.image.width, doc.image.height) : null;
  const showPhoto = Boolean(doc?.image && validDims && !imageFailed);

  const transform = useMemo(
    () => fitCaseTransform(geometry?.bounds ?? null),
    [geometry?.bounds],
  );
  const zoomed = transform.scale > 1.01 || transform.tx !== 0 || transform.ty !== 0;
  const boxTone = outcome === 'conflict' || outcome === 'blocked' ? 'conflict' : 'fact';

  const valueText =
    diff !== null
      ? role === 'bill'
        ? diff.billValue
        : diff.receiptValue
      : displayFactValue(fact);

  return (
    <article className="case-crop-card" data-crop-role={role}>
      <header className="case-crop-head">
        <div className="case-crop-label">
          <span className="case-role-tag" data-role={role}>
            {roleTitle}
          </span>
          <span className="subtle">{fieldLabel}</span>
        </div>
        {doc ? (
          <button
            ref={expandBtnRef}
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={() => onExpand(role)}
          >
            <EyeIcon size={14} /> Expand full page
          </button>
        ) : null}
      </header>

      {!doc ? (
        <div className="case-crop-empty">
          <p className="subtle">No {roleTitle.toLowerCase()} loaded yet.</p>
        </div>
      ) : showPhoto && doc.image && validDims ? (
        <div className="case-crop-viewport">
          <div
            className="case-crop-frame"
            style={
              {
                aspectRatio: `${validDims.width} / ${validDims.height}`,
                width: `min(100%, calc(22rem * ${validDims.width / validDims.height}))`,
              } as CSSProperties
            }
          >
            <div
              className="photo-stage case-crop-stage"
              data-zoomed={zoomed ? 'true' : 'false'}
              style={{
                transform: `translate(${transform.tx * 100}%, ${transform.ty * 100}%) scale(${transform.scale})`,
              }}
            >
              <img
                className="photo-still"
                src={doc.image.imageUrl}
                alt={doc.image.alt ?? `${roleTitle} photo`}
                draggable={false}
                onError={() => setImageFailed(true)}
              />
              {geometry ? (
                <div className="photo-overlay" aria-hidden="true">
                  {geometry.rects.map((rect, idx) => (
                    <div
                      key={`${role}-box-${idx}`}
                      className="case-crop-box"
                      data-tone={boxTone}
                      style={boxStyle(rect)}
                    />
                  ))}
                </div>
              ) : null}
            </div>
          </div>
          {!geometry && fact ? (
            <p className="subtle case-crop-caption">
              OCR did not return a line box for this value; showing the full page.
            </p>
          ) : null}
        </div>
      ) : (
        <div className="case-text-crop" role="region" aria-label={`${roleTitle} printed excerpt`}>
          <div className="case-ocr-paper">{renderOcrExcerptLines(doc, fact)}</div>
        </div>
      )}

      <div className="case-crop-foot">
        <div className="case-crop-value-row">
          <span className="case-crop-value-label">{roleTitle} printed value</span>
          {valueText ? (
            <DiffValueText value={valueText} diff={diff} side={role} mono={mono} />
          ) : (
            <span className="subtle">
              {fact?.status === 'ambiguous'
                ? `Unclear (${fact.rawValue})`
                : 'Not clearly printed on this page'}
            </span>
          )}
        </div>
        {fact?.anchor?.contextSpan.excerpt ? (
          <p className="case-crop-line-quote case-selectable">
            <span className="sr-only">Printed line on {roleTitle.toLowerCase()}: </span>
            “{fact.anchor.contextSpan.excerpt}”
          </p>
        ) : null}
      </div>
    </article>
  );
}

interface FullPageModalProps {
  role: CaseDocumentRole;
  doc: CaseDocument;
  fact: CaseFact | null;
  outcome: CaseFindingOutcome | null;
  onClose: () => void;
}

function FullPageModal({ role, doc, fact, outcome, onClose }: FullPageModalProps) {
  const titleId = useId();
  const modalRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const validDims = doc.image ? validPhotoDimensions(doc.image.width, doc.image.height) : null;
  const [viewMode, setViewMode] = useState<'photo' | 'text'>(doc.image && validDims ? 'photo' : 'text');
  const geometry = useMemo(() => getFactGeometry(doc, fact), [doc, fact]);
  const roleTitle = role === 'bill' ? 'Bill' : 'Receipt';
  const boxTone = outcome === 'conflict' || outcome === 'blocked' ? 'conflict' : 'fact';

  // Move focus into the modal once on mount without stealing focus on subsequent re-renders.
  useEffect(() => {
    closeBtnRef.current?.focus();
  }, []);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key === 'Tab' && modalRef.current) {
        const focusables = Array.from(
          modalRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;
        if (event.shiftKey) {
          if (!active || active === first || !modalRef.current.contains(active)) {
            event.preventDefault();
            last.focus();
          }
        } else if (!active || active === last || !modalRef.current.contains(active)) {
          event.preventDefault();
          first.focus();
        }
      }
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div
      className="case-modal-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={modalRef}
        className="case-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <header className="case-modal-head">
          <div>
            <h2 id={titleId} className="panel-title">
              {roleTitle} — Full page
            </h2>
            <p className="subtle">{doc.sourceLabel}</p>
          </div>
          <div className="case-modal-actions">
            {doc.image && validDims ? (
              <div className="segmented" role="group" aria-label="Full page view mode">
                <button
                  type="button"
                  className="segmented-btn"
                  aria-pressed={viewMode === 'photo'}
                  onClick={() => setViewMode('photo')}
                >
                  Photo
                </button>
                <button
                  type="button"
                  className="segmented-btn"
                  aria-pressed={viewMode === 'text'}
                  onClick={() => setViewMode('text')}
                >
                  OCR text
                </button>
              </div>
            ) : null}
            <button
              ref={closeBtnRef}
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={onClose}
            >
              Close
            </button>
          </div>
        </header>

        <div className="case-modal-body">
          {viewMode === 'photo' && doc.image && validDims ? (
            <div className="case-modal-photo-wrap">
              <div
                className="case-modal-photo-frame"
                style={{ aspectRatio: `${validDims.width} / ${validDims.height}` }}
              >
                <img
                  className="photo-still"
                  src={doc.image.imageUrl}
                  alt={doc.image.alt ?? `Full page of ${roleTitle.toLowerCase()}`}
                  draggable={false}
                />
                {geometry ? (
                  <div className="photo-overlay" aria-hidden="true">
                    {geometry.rects.map((rect, idx) => (
                      <div
                        key={`full-${idx}`}
                        className="case-crop-box"
                        data-tone={boxTone}
                        style={boxStyle(rect)}
                      />
                    ))}
                  </div>
                ) : null}
              </div>
            </div>
          ) : (
            <div className="case-modal-text" tabIndex={0} role="region" aria-label={`${roleTitle} full OCR text`}>
              <pre className="case-full-ocr case-selectable">{doc.ocr.text}</pre>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Side-by-side Bill & Receipt evidence inspector + keyboard-accessible text comparison.
 * Highlights only the differing digit(s) in the transcript with explicit screen-reader text,
 * and outlines only true OCR line boxes on the photo stills.
 */
export function CaseEvidenceCompare({
  bill,
  receipt,
  findings,
  selectedField,
  selectedFactId,
  onSelectField,
}: CaseEvidenceCompareProps) {
  const headingId = useId();
  const [expandedRole, setExpandedRole] = useState<CaseDocumentRole | null>(null);
  const expandTriggerRefs = useRef<Record<CaseDocumentRole, HTMLButtonElement | null>>({
    bill: null,
    receipt: null,
  });

  const findingByField = useMemo(() => {
    const map = new Map<CaseComparisonField, CaseFinding>();
    for (const finding of findings) {
      if (!map.has(finding.field)) {
        map.set(finding.field, finding);
      }
    }
    return map;
  }, [findings]);

  // Close modal automatically if the underlying document disappears or changes.
  useEffect(() => {
    if (expandedRole === 'bill' && !bill) setExpandedRole(null);
    if (expandedRole === 'receipt' && !receipt) setExpandedRole(null);
  }, [expandedRole, bill, receipt]);

  const activeRow =
    COMPARISON_ROWS.find((row) => row.field === selectedField) ?? COMPARISON_ROWS[0];
  const activeFinding = findingByField.get(activeRow.field) ?? null;

  const activeBillFact = getFactForDoc(bill, activeRow.billField, selectedFactId);
  const activeReceiptFact = getFactForDoc(receipt, activeRow.receiptField, selectedFactId);

  const activeDiffText = activeFinding?.diff ? describeValueDiff(activeFinding.diff) : '';
  const expandedDoc =
    expandedRole === 'bill' ? bill : expandedRole === 'receipt' ? receipt : null;
  const expandedFact =
    expandedRole === 'bill'
      ? activeBillFact
      : expandedRole === 'receipt'
        ? activeReceiptFact
        : null;

  const handleCloseModal = useCallback(() => {
    const roleToRestore = expandedRole;
    setExpandedRole(null);
    if (roleToRestore) {
      expandTriggerRefs.current[roleToRestore]?.focus();
    }
  }, [expandedRole]);

  return (
    <section
      className="panel case-compare"
      aria-labelledby={headingId}
      data-selected-field={activeRow.field}
    >
      <header className="panel-head case-compare-head">
        <div>
          <h2 id={headingId} className="panel-title">
            Side-by-side evidence
          </h2>
          <p className="subtle">
            Inspecting <strong>{activeRow.label}</strong> on both documents. Select any field below to move the highlight.
          </p>
        </div>
        {activeFinding ? (
          <span className={OUTCOME_BADGE[activeFinding.outcome].badgeClass}>
            <OutcomeIcon outcome={activeFinding.outcome} />
            {OUTCOME_BADGE[activeFinding.outcome].label}
          </span>
        ) : null}
      </header>

      <div className="panel-body stack">
        {activeDiffText ? (
          <div className="case-diff-banner" role="note" data-diff-banner="true">
            <AlertTriangleIcon size={18} />
            <div>
              <p className="case-diff-banner-title">{activeDiffText}</p>
              {activeFinding?.reason ? <p className="muted">{activeFinding.reason}</p> : null}
            </div>
          </div>
        ) : null}

        <div className="case-crops-grid" aria-label="Paired source crops">
          <SourceCropCard
            role="bill"
            doc={bill}
            fact={activeBillFact}
            fieldLabel={activeRow.label}
            outcome={activeFinding?.outcome ?? null}
            diff={activeFinding?.diff ?? null}
            mono={activeRow.mono}
            expandBtnRef={(el) => {
              expandTriggerRefs.current.bill = el;
            }}
            onExpand={(role) => setExpandedRole(role)}
          />
          <SourceCropCard
            role="receipt"
            doc={receipt}
            fact={activeReceiptFact}
            fieldLabel={activeRow.label}
            outcome={activeFinding?.outcome ?? null}
            diff={activeFinding?.diff ?? null}
            mono={activeRow.mono}
            expandBtnRef={(el) => {
              expandTriggerRefs.current.receipt = el;
            }}
            onExpand={(role) => setExpandedRole(role)}
          />
        </div>

        <div className="case-table-section">
          <h3 className="label">Field-by-field comparison</h3>
          <ul className="case-field-list" aria-label="Compared fields">
            {COMPARISON_ROWS.map((row) => {
              const finding = findingByField.get(row.field) ?? null;
              const isSelected = activeRow.field === row.field;
              const billFact = getFactForDoc(bill, row.billField, null);
              const receiptFact = getFactForDoc(receipt, row.receiptField, null);
              const billVal =
                finding?.diff?.billValue ?? displayFactValue(billFact);
              const receiptVal =
                finding?.diff?.receiptValue ?? displayFactValue(receiptFact);
              const diffText = finding?.diff ? describeValueDiff(finding.diff) : '';
              const badge = finding ? OUTCOME_BADGE[finding.outcome] : null;

              return (
                <li
                  key={row.field}
                  className="case-field-row"
                  data-field={row.field}
                  data-selected={isSelected ? 'true' : 'false'}
                  data-outcome={finding?.outcome ?? 'none'}
                  onClick={() => {
                    if (window.getSelection()?.toString()) return;
                    onSelectField(row.field);
                  }}
                >
                  <div className="case-field-row-top">
                    <div className="case-field-row-heading">
                      <span className="case-field-name">{row.label}</span>
                      {badge && finding ? (
                        <span className={badge.badgeClass}>
                          <OutcomeIcon outcome={finding.outcome} />
                          {badge.label}
                        </span>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm case-inspect-btn"
                      aria-pressed={isSelected}
                      onClick={(event) => {
                        event.stopPropagation();
                        onSelectField(row.field);
                      }}
                    >
                      {isSelected ? 'Inspecting' : `Inspect ${row.label.toLowerCase()}`}
                    </button>
                  </div>

                  <div className="case-field-values">
                    <div className="case-field-side">
                      <span className="case-field-side-label">Bill</span>
                      {row.billField === null ? (
                        <span className="subtle">Not applicable</span>
                      ) : billVal ? (
                        <DiffValueText
                          value={billVal}
                          diff={finding?.diff ?? null}
                          side="bill"
                          mono={row.mono}
                        />
                      ) : (
                        <span className="subtle">
                          {billFact?.status === 'ambiguous'
                            ? `Unclear (${billFact.rawValue})`
                            : bill
                              ? 'Missing'
                              : 'Waiting for bill'}
                        </span>
                      )}
                    </div>

                    <div className="case-field-side">
                      <span className="case-field-side-label">Receipt</span>
                      {receiptVal ? (
                        <DiffValueText
                          value={receiptVal}
                          diff={finding?.diff ?? null}
                          side="receipt"
                          mono={row.mono}
                        />
                      ) : (
                        <span className="subtle">
                          {receiptFact?.status === 'ambiguous'
                            ? `Unclear (${receiptFact.rawValue})`
                            : receipt
                              ? 'Missing'
                              : 'Waiting for receipt'}
                        </span>
                      )}
                    </div>
                  </div>

                  {diffText ? (
                    <p className="case-field-diff-note">{diffText}</p>
                  ) : null}
                  {finding ? (
                    <p className="subtle case-field-reason">{finding.reason}</p>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      </div>

      {expandedRole && expandedDoc ? (
        <FullPageModal
          role={expandedRole}
          doc={expandedDoc}
          fact={expandedFact}
          outcome={activeFinding?.outcome ?? null}
          onClose={handleCloseModal}
        />
      ) : null}
    </section>
  );
}
