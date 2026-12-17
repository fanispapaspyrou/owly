import { useEffect, useId, useRef, useState } from 'react';
import {
  buildCaseDraft,
  renderCasePrintDocument,
  verifyExportPermission,
} from '../../lib/case/response.ts';
import { CASE_BOTTOM_LINE } from '../../lib/case/types.ts';
import type {
  CaseClause,
  CaseSourceIndexEntry,
  CaseState,
  CaseUiCallbacks,
} from '../../lib/case/types.ts';
import {
  CheckIcon,
  CopyIcon,
  FileTextIcon,
  LockIcon,
  MessageIcon,
  ShieldAlertIcon,
  ShieldCheckIcon,
} from '../icons.tsx';

export interface ResponseReviewProps {
  state: CaseState;
  onSelectFact: CaseUiCallbacks['onSelectFact'];
  onToggleOptionalClause: CaseUiCallbacks['onToggleOptionalClause'];
  onApproveDraft: CaseUiCallbacks['onApproveDraft'];
  onRevokeApproval: CaseUiCallbacks['onRevokeApproval'];
  onCopyDraft: CaseUiCallbacks['onCopyDraft'];
  onPrintDraft: CaseUiCallbacks['onPrintDraft'];
}

function getBlockedExplanation(state: CaseState): string {
  switch (state.verdict) {
    case 'needs_documents':
      return 'Add both the bill and the payment receipt before Owly can prepare a reply draft.';
    case 'blocked':
      return 'Drafting is blocked until the flagged document issue is resolved.';
    case 'conflict':
      return 'Drafting is withdrawn because the bill and receipt disagree on key details.';
    case 'insufficient':
      return 'Drafting is paused because a required field could not be confirmed from the photos.';
    case 'chronology_blocked':
      return 'No pre-notice crediting reply is drafted when the receipt date is on or after the bill issue date.';
    case 'match_ready':
      return 'The reply draft is being updated from the current documents.';
  }
}

function stripTrailingCitationMarkers(text: string, citationNumbers: readonly number[]): string {
  let result = text;
  for (let i = citationNumbers.length - 1; i >= 0; i--) {
    const marker = ` [${citationNumbers[i]}]`;
    if (result.endsWith(marker)) {
      result = result.slice(0, -marker.length);
    }
  }
  return result;
}

function pickPrimaryFactId(clause: CaseClause, source: CaseSourceIndexEntry): string | null {
  const refFact = clause.supportingFactIds.find((id) => id.includes(':payment_reference:'));
  if (refFact) return refFact;
  if (clause.supportingFactIds.length > 0) return clause.supportingFactIds[0];
  if (source.factIds.length > 0) return source.factIds[0];
  return null;
}

/**
 * Allowlisted reply review & approval-bound export panel (M3).
 *
 * Guarantees:
 * - Renders no stale draft text, no print preview DOM, and no export controls when
 *   evidence is not `match_ready` or the draft no longer matches active documents.
 * - Re-checks `verifyExportPermission(state)` synchronously inside click handlers
 *   and on Ctrl/Cmd+P keyboard shortcuts before permitting copy or print.
 * - Never injects raw HTML or auto-sends any message.
 */
export function ResponseReview({
  state,
  onSelectFact,
  onToggleOptionalClause,
  onApproveDraft,
  onRevokeApproval,
  onCopyDraft,
  onPrintDraft,
}: ResponseReviewProps) {
  const headingId = useId();
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [actionStatus, setActionStatus] = useState<string>('');

  const stateRef = useRef(state);
  stateRef.current = state;
  const onPrintRef = useRef(onPrintDraft);
  onPrintRef.current = onPrintDraft;

  const currentDigest = state.draft?.draftDigest ?? null;

  // Clear transient copy/status feedback immediately on any revision or draft change.
  useEffect(() => {
    setCopyState('idle');
    setActionStatus('');
  }, [state.revision, currentDigest]);

  // Intercept Ctrl/Cmd+P so unapproved or invalidated drafts cannot slip through browser print.
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'p') {
        event.preventDefault();
        const check = verifyExportPermission(stateRef.current);
        if (!check.allowed) {
          setActionStatus(`Print blocked: ${check.message}`);
          return;
        }
        const ok = onPrintRef.current();
        setActionStatus(
          ok
            ? 'Opened print dialog for the reviewed reply. Nothing was sent automatically.'
            : 'Could not open browser print for this draft.',
        );
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  // Verify the displayed draft strictly against active evidence so stale text can never render.
  const canonicalDraft =
    state.verdict === 'match_ready' && state.draft !== null
      ? buildCaseDraft(state, state.selectedOptionalClauseIds)
      : null;

  const activeDraft =
    canonicalDraft !== null &&
    state.draft !== null &&
    state.draft.revision === state.revision &&
    state.draft.draftDigest === canonicalDraft.draftDigest &&
    state.draft.renderedText === canonicalDraft.renderedText
      ? canonicalDraft
      : null;

  const invalidationAnnouncement =
    state.lastInvalidation &&
    (state.lastInvalidation.revokedDraft || state.lastInvalidation.revokedApproval)
      ? state.lastInvalidation.announcement
      : '';

  const liveAnnouncement = actionStatus || invalidationAnnouncement;

  if (!activeDraft) {
    return (
      <section
        className="panel case-review case-review--unavailable"
        aria-labelledby={headingId}
        data-draft-ready="false"
      >
        <header className="panel-head">
          <h2 id={headingId} className="panel-title">
            <LockIcon /> Reply draft unavailable
          </h2>
          <span className="badge badge--warning">Export locked</span>
        </header>
        <div className="panel-body stack">
          {invalidationAnnouncement ? (
            <div className="case-review-invalidation" role="alert">
              <ShieldAlertIcon />
              <p>{invalidationAnnouncement}</p>
            </div>
          ) : null}
          <p className="muted">{getBlockedExplanation(state)}</p>
          <p className="subtle">{CASE_BOTTOM_LINE}</p>
          <div className="sr-only" role="status" aria-live="polite">
            {liveAnnouncement}
          </div>
        </div>
      </section>
    );
  }

  const exportCheck = verifyExportPermission(state);
  const isApproved = exportCheck.allowed;
  const printModel = isApproved ? renderCasePrintDocument(exportCheck.draft) : null;

  const selectedClauses = activeDraft.clauses.filter((clause) => clause.selected);
  const optionalClauses = activeDraft.clauses.filter((clause) => !clause.required);
  const sourceByIndex = new Map<number, CaseSourceIndexEntry>(
    activeDraft.sourceIndex.map((entry) => [entry.index, entry]),
  );

  async function handleCopyClick(): Promise<void> {
    const revisionAtClick = stateRef.current.revision;
    const freshCheck = verifyExportPermission(stateRef.current);
    if (!freshCheck.allowed) {
      setCopyState('idle');
      setActionStatus(`Copy blocked: ${freshCheck.message}`);
      return;
    }
    try {
      const ok = await onCopyDraft();
      if (stateRef.current.revision !== revisionAtClick) return;
      setCopyState(ok ? 'copied' : 'failed');
      setActionStatus(
        ok
          ? 'Reviewed reply copied to the clipboard. Nothing was sent automatically.'
          : 'Could not copy to the clipboard. You can print or save a PDF instead.',
      );
    } catch {
      if (stateRef.current.revision !== revisionAtClick) return;
      setCopyState('failed');
      setActionStatus('Could not copy to the clipboard. You can print or save a PDF instead.');
    }
  }

  function handlePrintClick(): void {
    const freshCheck = verifyExportPermission(state);
    if (!freshCheck.allowed) {
      setActionStatus(`Print blocked: ${freshCheck.message}`);
      return;
    }
    const ok = onPrintDraft();
    setActionStatus(
      ok
        ? 'Opened print dialog for the reviewed reply. Nothing was sent automatically.'
        : 'Could not open browser print for this draft.',
    );
  }

  return (
    <section
      className="panel case-review"
      aria-labelledby={headingId}
      data-draft-ready="true"
      data-export-allowed={isApproved ? 'true' : 'false'}
    >
      <div className="case-review-screen">
        <header className="panel-head">
          <h2 id={headingId} className="panel-title">
            <MessageIcon /> Review your reply draft
          </h2>
          <span className={isApproved ? 'badge badge--success' : 'badge badge--info'}>
            {isApproved ? (
              <>
                <ShieldCheckIcon size={14} /> Approved to export
              </>
            ) : (
              'Review required'
            )}
          </span>
        </header>

        <div className="panel-body stack">
          {invalidationAnnouncement ? (
            <p className="subtle case-review-revocation-note">{invalidationAnnouncement}</p>
          ) : null}

          <p className="muted">
            Every factual sentence below is built strictly from matching printed lines on your bill
            and receipt. Select a citation to inspect the original line. Owly never sends
            messages automatically.
          </p>

          <div className="case-draft-preview" aria-label="Draft reply preview">
            <p className="case-draft-prose">
              {selectedClauses.map((clause, clauseIdx) => {
                const bodyText = stripTrailingCitationMarkers(clause.text, clause.citationNumbers);
                return (
                  <span key={clause.id} className="case-draft-clause">
                    {clauseIdx > 0 ? ' ' : ''}
                    <span>{bodyText}</span>
                    {clause.citationNumbers.map((num) => {
                      const source = sourceByIndex.get(num);
                      const primaryFactId = source ? pickPrimaryFactId(clause, source) : null;
                      if (!source || !primaryFactId) return null;
                      return (
                        <span key={`${clause.id}-cite-${num}`}>
                          {' '}
                          <button
                            type="button"
                            className="case-citation-btn"
                            onClick={() => onSelectFact(source.documentId, primaryFactId)}
                            aria-label={`Inspect source ${num}: ${source.role === 'bill' ? 'Bill' : 'Receipt'}`}
                          >
                            [{num}]
                          </button>
                        </span>
                      );
                    })}
                  </span>
                );
              })}
            </p>
          </div>

          {optionalClauses.length > 0 ? (
            <fieldset className="case-optional-clauses">
              <legend className="label">Optional neutral question</legend>
              <p className="subtle">
                Adding or removing an optional question updates the draft and revokes any prior
                review approval.
              </p>
              {optionalClauses.map((clause) => {
                const checkboxId = `${headingId}-opt-${clause.id}`;
                return (
                  <label key={clause.id} className="checkbox" htmlFor={checkboxId}>
                    <input
                      id={checkboxId}
                      type="checkbox"
                      checked={clause.selected}
                      onChange={(event) => onToggleOptionalClause(clause.id, event.target.checked)}
                    />
                    <span>{clause.text}</span>
                  </label>
                );
              })}
            </fieldset>
          ) : null}

          <div className="case-source-index">
            <h3 className="label">Sources cited</h3>
            <ol className="case-source-list">
              {activeDraft.sourceIndex.map((entry) => {
                const firstFactId = entry.factIds[0] ?? null;
                return (
                  <li key={entry.documentId} className="case-source-item">
                    <span className="case-source-marker">[{entry.index}]</span>{' '}
                    <strong>{entry.label}</strong>
                    <span className="muted"> — {entry.excerpt}</span>
                    {firstFactId ? (
                      <>
                        {' '}
                        <button
                          type="button"
                          className="btn btn--ghost btn--sm"
                          onClick={() => onSelectFact(entry.documentId, firstFactId)}
                        >
                          Inspect {entry.role === 'bill' ? 'bill' : 'receipt'}
                        </button>
                      </>
                    ) : null}
                  </li>
                );
              })}
            </ol>
          </div>

          <div className="case-attachment-checklist">
            <h3 className="label">What you may attach separately</h3>
            <p className="subtle">
              Owly never attaches files or fills in a recipient address. Send through a
              contact channel you have verified yourself.
            </p>
            <ul className="case-checklist">
              {activeDraft.attachmentChecklist.map((item) => (
                <li key={item.id}>
                  <strong>{item.label}:</strong> <span className="muted">{item.note}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="case-approval-box">
            <label className="checkbox" htmlFor={`${headingId}-approve`}>
              <input
                id={`${headingId}-approve`}
                type="checkbox"
                checked={isApproved}
                onChange={(event) => {
                  if (event.target.checked) {
                    onApproveDraft();
                    setActionStatus(
                      'Draft approved for export. You can now copy or print this version.',
                    );
                  } else {
                    onRevokeApproval();
                    setActionStatus('Export approval removed.');
                  }
                }}
              />
              <span>
                I have reviewed this draft against both documents. Nothing is sent automatically,
                and {CASE_BOTTOM_LINE}
              </span>
            </label>
          </div>

          <div className="actions">
            <button
              type="button"
              className="btn btn--primary"
              disabled={!isApproved}
              onClick={() => void handleCopyClick()}
            >
              {copyState === 'copied' ? <CheckIcon /> : <CopyIcon />}{' '}
              {copyState === 'copied' ? 'Copied reply' : 'Copy reply'}
            </button>
            <button
              type="button"
              className="btn btn--secondary"
              disabled={!isApproved}
              onClick={handlePrintClick}
            >
              <FileTextIcon /> Print / Save PDF
            </button>
          </div>

          <p className="subtle case-bottom-line">{activeDraft.footerNotice}</p>

          <div className="sr-only" role="status" aria-live="polite">
            {liveAnnouncement}
          </div>
        </div>
      </div>

      {isApproved && printModel ? (
        <section
          className="case-print-sheet"
          aria-label="Printable review copy"
          data-revision={printModel.revision}
          data-draft-digest={printModel.draftDigest}
        >
          <h3>{printModel.title}</h3>
          <p className="case-print-body">{printModel.bodyText}</p>
          <h4>Sources cited</h4>
          <ol>
            {printModel.sourceIndex.map((entry) => (
              <li key={`print-src-${entry.index}`}>
                [{entry.index}] {entry.label} — {entry.excerpt}
              </li>
            ))}
          </ol>
          <h4>Optional attachments to include yourself</h4>
          <ul>
            {printModel.attachmentChecklist.map((item) => (
              <li key={`print-att-${item.id}`}>
                {item.label}: {item.note}
              </li>
            ))}
          </ul>
          <footer className="case-print-footer">
            <p>{printModel.footerNotice}</p>
            <p>
              Owly does not send messages, attach files, or verify contact details. Send this
              only through a contact channel you have verified yourself.
            </p>
          </footer>
        </section>
      ) : null}
    </section>
  );
}
