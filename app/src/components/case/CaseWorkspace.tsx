import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { CASE_FIXTURES } from '../../../../tests/case-fixtures.ts';
import { compareCase } from '../../lib/case/compare.ts';
import { readCaseDocument, releaseCaseDocumentMedia } from '../../lib/case/read.ts';
import {
  buildCaseDraft,
  renderCaseDraftText,
  verifyExportPermission,
} from '../../lib/case/response.ts';
import { createInitialCaseState, transitionCase } from '../../lib/case/state.ts';
import { CASE_BOTTOM_LINE } from '../../lib/case/types.ts';
import type {
  CaseAction,
  CaseClauseId,
  CaseComparisonField,
  CaseDocument,
  CaseDocumentRole,
  CaseFactField,
  CaseLiveIntake,
  CaseState,
  CaseTransitionOptions,
  CaseVerdict,
} from '../../lib/case/types.ts';
import {
  AlertTriangleIcon,
  ArrowLeftIcon,
  CheckCircleIcon,
  ChevronDownIcon,
  ClockIcon,
  HelpCircleIcon,
  ShieldAlertIcon,
} from '../icons.tsx';
import { CaseEvidenceCompare } from './CaseEvidenceCompare.tsx';
import { CaseSlotCard } from './CaseSlotCard.tsx';
import { PaperLab } from './PaperLab.tsx';
import { ResponseReview } from './ResponseReview.tsx';

export interface CaseWorkspaceProps {
  onBackToSingleLetter: () => void;
  livePhotoEnabled?: boolean;
}

const TRANSITION_OPTIONS: CaseTransitionOptions = {
  compare: compareCase,
  buildDraft: buildCaseDraft,
};

const VERDICT_PILL: Record<
  CaseVerdict,
  { label: string; tone: 'neutral' | 'danger' | 'warning' | 'success' }
> = {
  needs_documents: { label: 'Two documents needed', tone: 'neutral' },
  blocked: { label: 'Blocked', tone: 'danger' },
  conflict: { label: 'Difference found', tone: 'danger' },
  insufficient: { label: 'More evidence needed', tone: 'warning' },
  chronology_blocked: { label: 'Date order', tone: 'warning' },
  match_ready: { label: 'Details match', tone: 'success' },
};

function factFieldToComparisonField(field: CaseFactField): CaseComparisonField {
  switch (field) {
    case 'payment_reference':
    case 'transaction_id':
      return 'payment_reference';
    case 'amount':
      return 'amount';
    case 'issuer':
    case 'recipient':
      return 'party';
    case 'issue_date':
    case 'due_date':
    case 'completed_date':
      return 'chronology';
    case 'payment_status':
      return 'payment_status';
  }
}

function defaultFieldForState(state: CaseState): CaseComparisonField {
  const nonDocFinding = state.findings.find((f) => f.field !== 'document');
  return nonDocFinding ? nonDocFinding.field : 'payment_reference';
}

function formatMs(value: number | null): string {
  if (value === null) return '—';
  return `${Math.round(value)} ms`;
}

function formatCost(value: number | null): string {
  if (value === null) return 'Not reported';
  if (value === 0) return '$0.00';
  return `$${value.toFixed(4)}`;
}

function VerdictIcon({ verdict }: { verdict: CaseVerdict }) {
  switch (verdict) {
    case 'match_ready':
      return <CheckCircleIcon size={15} />;
    case 'conflict':
    case 'blocked':
      return <ShieldAlertIcon size={15} />;
    case 'chronology_blocked':
      return <ClockIcon size={15} />;
    case 'insufficient':
      return <AlertTriangleIcon size={15} />;
    case 'needs_documents':
      return <HelpCircleIcon size={15} />;
  }
}

/**
 * V3 Case Investigation workspace ("Does this receipt belong to this bill?").
 *
 * Enforces synchronous invalidation, per-slot AbortController cancellation,
 * Blob URL revocation, explicit live-vs-fixture provenance, and approval-bound
 * export gating.
 */
export function CaseWorkspace({
  onBackToSingleLetter,
  livePhotoEnabled = true,
}: CaseWorkspaceProps) {
  const [state, setState] = useState<CaseState>(() => createInitialCaseState());
  const stateRef = useRef<CaseState>(state);
  const [selectedField, setSelectedField] = useState<CaseComparisonField>('payment_reference');
  const [selectedFactId, setSelectedFactId] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState<string>('');

  const headingRef = useRef<HTMLHeadingElement>(null);
  const compareSectionRef = useRef<HTMLDivElement>(null);
  const billInputRef = useRef<HTMLInputElement>(null);
  const receiptInputRef = useRef<HTMLInputElement>(null);

  const abortRefs = useRef<Record<CaseDocumentRole, AbortController | null>>({
    bill: null,
    receipt: null,
  });
  const lastFileRefs = useRef<
    Record<CaseDocumentRole, { file: Blob | File; intake: CaseLiveIntake } | null>
  >({
    bill: null,
    receipt: null,
  });

  const disclosureId = useId();
  const receiptSummaryId = useId();

  const dispatchSync = useCallback((action: CaseAction): CaseState => {
    const next = transitionCase(stateRef.current, action, TRANSITION_OPTIONS);
    stateRef.current = next;
    setState(next);
    if (next.lastInvalidation?.announcement) {
      setAnnouncement(next.lastInvalidation.announcement);
    }
    return next;
  }, []);

  // Release any active Blob URLs and abort in-flight fetches on unmount.
  useEffect(() => {
    return () => {
      abortRefs.current.bill?.abort();
      abortRefs.current.receipt?.abort();
      abortRefs.current.bill = null;
      abortRefs.current.receipt = null;
      releaseCaseDocumentMedia(stateRef.current.slots.bill.document);
      releaseCaseDocumentMedia(stateRef.current.slots.receipt.document);
    };
  }, []);

  // Automatically surface the highest-priority compared field whenever findings change.
  useEffect(() => {
    const preferred = defaultFieldForState(state);
    setSelectedField(preferred);
    setSelectedFactId(null);
  }, [state.revision]);

  const startLiveRead = useCallback(
    async (
      role: CaseDocumentRole,
      file: Blob | File,
      intake: CaseLiveIntake,
      mode: 'start' | 'retry',
    ) => {
      // 1. Synchronously abort any superseded in-flight request for this slot.
      abortRefs.current[role]?.abort();
      const controller = new AbortController();
      abortRefs.current[role] = controller;

      // 2. Remember file so Retry can genuinely re-run it.
      lastFileRefs.current[role] = { file, intake };

      // 3. Synchronously revoke any existing Blob URL for this slot.
      releaseCaseDocumentMedia(stateRef.current.slots[role].document);

      // 4. Synchronously invalidate draft/approval & bump slot generation BEFORE awaiting network.
      const sourceLabel =
        file instanceof File && file.name.trim().length > 0
          ? file.name
          : 'name' in file && typeof file.name === 'string' && file.name.trim().length > 0
            ? file.name
            : intake === 'paper_lab'
              ? role === 'bill'
                ? 'Generated bill PNG'
                : 'Generated receipt PNG'
              : role === 'bill'
                ? 'Bill photo'
                : 'Receipt photo';
      const nextState = dispatchSync({
        type: mode === 'retry' ? 'RETRY_SLOT' : 'START_READ',
        role,
        sourceLabel,
        intake,
        startedAt: new Date().toISOString(),
      });
      const expectedGeneration = nextState.slots[role].generation;

      // 5. Perform real read against POST /api/case/read (never falls back to fixtures).
      const result = await readCaseDocument(file, role, {
        signal: controller.signal,
        intake,
      });

      // 6. Discard stale or aborted responses immediately and revoke any created media URL.
      const isStale =
        controller.signal.aborted ||
        abortRefs.current[role] !== controller ||
        stateRef.current.slots[role].generation !== expectedGeneration;

      if (isStale) {
        releaseCaseDocumentMedia(result.ok ? result.document : result.document);
        return;
      }

      abortRefs.current[role] = null;

      if (result.ok) {
        dispatchSync({
          type: 'RESOLVE_READ',
          role,
          generation: expectedGeneration,
          document: result.document,
        });
        return;
      }

      if (result.error.code === 'cancelled') {
        releaseCaseDocumentMedia(result.document);
        return;
      }

      dispatchSync({
        type: 'FAIL_READ',
        role,
        generation: expectedGeneration,
        error: result.error,
        document: result.document ?? null,
      });
    },
    [dispatchSync],
  );

  const handleSubmitPhoto = useCallback(
    (role: CaseDocumentRole, file: Blob | File, intake: CaseLiveIntake = 'photo') => {
      void startLiveRead(role, file, intake, 'start');
    },
    [startLiveRead],
  );

  const handleRetrySlot = useCallback(
    (role: CaseDocumentRole) => {
      const saved = lastFileRefs.current[role];
      if (!saved) return;
      void startLiveRead(role, saved.file, saved.intake, 'retry');
    },
    [startLiveRead],
  );

  const handleRemoveSlot = useCallback(
    (role: CaseDocumentRole) => {
      abortRefs.current[role]?.abort();
      abortRefs.current[role] = null;
      lastFileRefs.current[role] = null;
      releaseCaseDocumentMedia(stateRef.current.slots[role].document);
      dispatchSync({ type: 'REMOVE_SLOT', role });
      requestAnimationFrame(() => {
        const input = role === 'bill' ? billInputRef.current : receiptInputRef.current;
        input?.focus();
      });
    },
    [dispatchSync],
  );

  const handleClearCase = useCallback(() => {
    abortRefs.current.bill?.abort();
    abortRefs.current.receipt?.abort();
    abortRefs.current.bill = null;
    abortRefs.current.receipt = null;
    lastFileRefs.current.bill = null;
    lastFileRefs.current.receipt = null;
    releaseCaseDocumentMedia(stateRef.current.slots.bill.document);
    releaseCaseDocumentMedia(stateRef.current.slots.receipt.document);
    dispatchSync({ type: 'CLEAR_CASE' });
    setSelectedField('payment_reference');
    setSelectedFactId(null);
    requestAnimationFrame(() => {
      headingRef.current?.focus({ preventScroll: true });
    });
  }, [dispatchSync]);

  const loadFixtureIntoSlot = useCallback(
    (role: CaseDocumentRole, doc: CaseDocument) => {
      const prev = stateRef.current;
      const hadApproval = prev.approval !== null;
      const hadDraft = prev.draft !== null;

      abortRefs.current[role]?.abort();
      abortRefs.current[role] = null;
      lastFileRefs.current[role] = null;
      releaseCaseDocumentMedia(prev.slots[role].document);

      const started = dispatchSync({
        type: 'START_READ',
        role,
        sourceLabel: doc.sourceLabel,
        intake: 'fixture',
        startedAt: new Date().toISOString(),
      });
      const resolved = dispatchSync({
        type: 'RESOLVE_READ',
        role,
        generation: started.slots[role].generation,
        document: doc,
      });

      if (hadApproval || hadDraft) {
        const revokedMsg =
          hadApproval && hadDraft
            ? 'Previous draft and approval were withdrawn because the document changed.'
            : hadApproval
              ? 'Previous approval was revoked because the document changed.'
              : 'Previous draft was withdrawn because the document changed.';
        setAnnouncement(`${revokedMsg} ${resolved.headline}`);
      }
    },
    [dispatchSync],
  );

  const handleLoadSamplePairAB = useCallback(() => {
    loadFixtureIntoSlot('bill', CASE_FIXTURES.sheetA);
    loadFixtureIntoSlot('receipt', CASE_FIXTURES.sheetB);
    setAnnouncement('Loaded offline sample pair: Bill A and matching Receipt B (no AI call).');
  }, [loadFixtureIntoSlot]);

  const handleSelectFact = useCallback((documentId: string, factId: string) => {
    const billDoc = stateRef.current.slots.bill.document;
    const receiptDoc = stateRef.current.slots.receipt.document;
    const targetDoc =
      billDoc?.id === documentId ? billDoc : receiptDoc?.id === documentId ? receiptDoc : null;
    const fact = targetDoc?.facts.find((f) => f.id === factId) ?? null;

    if (fact) {
      setSelectedField(factFieldToComparisonField(fact.field));
      setSelectedFactId(fact.id);
      setAnnouncement(
        `Inspecting ${fact.field.replace(/_/g, ' ')} on the ${targetDoc?.role === 'bill' ? 'bill' : 'receipt'}: ${fact.rawValue}.`,
      );
    } else {
      setSelectedField('payment_reference');
      setSelectedFactId(null);
    }

    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    compareSectionRef.current?.scrollIntoView({
      block: 'nearest',
      behavior: reduce ? 'auto' : 'smooth',
    });
  }, []);

  const handleToggleOptionalClause = useCallback(
    (clauseId: CaseClauseId, selected: boolean) => {
      const current = stateRef.current.selectedOptionalClauseIds;
      const nextIds = selected
        ? Array.from(new Set([...current, clauseId]))
        : current.filter((id) => id !== clauseId);
      dispatchSync({
        type: 'SET_OPTIONAL_CLAUSES',
        selectedOptionalClauseIds: nextIds,
      });
    },
    [dispatchSync],
  );

  const handleApproveDraft = useCallback(() => {
    const next = dispatchSync({
      type: 'APPROVE_DRAFT',
      approvedAt: new Date().toISOString(),
    });
    if (next.approval) {
      setAnnouncement('Draft approved for export. Copy and print are now enabled.');
    }
  }, [dispatchSync]);

  const handleRevokeApproval = useCallback(() => {
    dispatchSync({ type: 'REVOKE_APPROVAL' });
  }, [dispatchSync]);

  const handleCopyDraft = useCallback(async (): Promise<boolean> => {
    const check = verifyExportPermission(stateRef.current);
    if (!check.allowed) return false;
    try {
      const text = renderCaseDraftText(check.draft);
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }, []);

  const handlePrintDraft = useCallback((): boolean => {
    const check = verifyExportPermission(stateRef.current);
    if (!check.allowed) return false;
    if (typeof window === 'undefined' || typeof window.print !== 'function') return false;
    window.print();
    return true;
  }, []);

  const billDoc = state.slots.bill.document;
  const receiptDoc = state.slots.receipt.document;
  const hasAnySlotContent =
    state.slots.bill.status !== 'empty' || state.slots.receipt.status !== 'empty';
  const showCompare = Boolean(billDoc || receiptDoc);
  const verdictMeta = VERDICT_PILL[state.verdict];
  const loadedDocs: CaseDocument[] = [billDoc, receiptDoc].filter(
    (d): d is CaseDocument => d !== null,
  );
  const anyLiveLoaded = loadedDocs.some((d) => d.origin.mode === 'live');
  const anyFixtureLoaded = loadedDocs.some((d) => d.origin.mode === 'fixture');
  const isMixed = anyLiveLoaded && anyFixtureLoaded;
  const allLiveLoaded = loadedDocs.length > 0 && anyLiveLoaded && !anyFixtureLoaded;
  const totalReceiptMs = loadedDocs.reduce((sum, d) => sum + d.receipt.total_ms, 0);

  return (
    <div
      className="case-page enter"
      data-case-verdict={state.verdict}
      data-case-revision={state.revision}
    >
      <div className="case-screen-only">
        <div className="case-toolbar">
          <button type="button" className="back-link case-back-btn" onClick={onBackToSingleLetter}>
            <ArrowLeftIcon size={15} /> Single letter mode
          </button>

          <div className="case-toolbar-right">
            {loadedDocs.length > 0 ? (
              <span
                className={allLiveLoaded ? 'badge badge--info' : isMixed ? 'badge badge--warning' : 'badge'}
                data-case-provenance={allLiveLoaded ? 'live' : isMixed ? 'mixed' : 'fixture'}
              >
                {allLiveLoaded
                  ? 'Live reading'
                  : isMixed
                    ? 'Mixed: live + offline sample'
                    : 'Sample playback · offline'}
              </span>
            ) : null}

            {hasAnySlotContent ? (
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={handleClearCase}
              >
                Clear case
              </button>
            ) : null}
          </div>
        </div>

        <header className="case-hero">
          <div className="case-hero-meta">
            <span className="pill" data-tone={verdictMeta.tone}>
              <VerdictIcon verdict={state.verdict} />
              <span>{verdictMeta.label}</span>
            </span>
          </div>

          <h1
            ref={headingRef}
            className="case-title"
            data-view-heading
            tabIndex={-1}
          >
            {state.headline}
          </h1>

          <div className="case-next-action" data-tone={verdictMeta.tone}>
            <span className="case-next-label">Next step</span>
            <p className="case-next-text">{state.nextAction}</p>
          </div>
        </header>

        <div className="sr-only" role="status" aria-live="polite" data-case-live-region="true">
          {announcement}
        </div>

        <section className="case-disclosure" aria-labelledby={disclosureId}>
          <p id={disclosureId} className="subtle">
            {livePhotoEnabled ? (
              <>
                <strong>Before you upload:</strong> OCR runs locally on this Mac. Extracted OCR text
                is sent to Fireworks AI for structured reading. Use fictional or permission-cleared
                documents only.
              </>
            ) : (
              <>
                <strong>Platform limit:</strong> Live photo reading requires the local macOS Vision
                proxy started with <code>VITE_PLAINPAPER_JUDGE_PHOTO=1</code>. You can still test
                the comparison and draft-revocation rules offline with the sample pairs below.
              </>
            )}
          </p>
        </section>

        <section className="case-slots-grid" aria-label="Bill and receipt documents">
          <CaseSlotCard
            slot={state.slots.bill}
            canRetry={Boolean(lastFileRefs.current.bill)}
            livePhotoEnabled={livePhotoEnabled}
            fileInputRef={billInputRef}
            onSubmitPhoto={(role, file) => handleSubmitPhoto(role, file, 'photo')}
            onRetrySlot={handleRetrySlot}
            onRemoveSlot={handleRemoveSlot}
          />
          <CaseSlotCard
            slot={state.slots.receipt}
            canRetry={Boolean(lastFileRefs.current.receipt)}
            livePhotoEnabled={livePhotoEnabled}
            fileInputRef={receiptInputRef}
            onSubmitPhoto={(role, file) => handleSubmitPhoto(role, file, 'photo')}
            onRetrySlot={handleRetrySlot}
            onRemoveSlot={handleRemoveSlot}
          />
        </section>

        <details className="case-samples" open={!livePhotoEnabled}>
          <summary>
            <span>Load sample pair (offline playback · no AI call)</span>
            <ChevronDownIcon size={16} className="chev" />
          </summary>
          <div className="case-samples-body">
            <p className="subtle">
              Offline fixtures test the comparison rules and synchronous draft withdrawal without
              running OCR or calling Fireworks AI. Uploading a photo above always uses live reading.
            </p>
            <div className="actions">
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={handleLoadSamplePairAB}
              >
                Bill A + Matching Receipt B (842719)
              </button>
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={() => loadFixtureIntoSlot('receipt', CASE_FIXTURES.sheetC)}
              >
                Swap receipt to C (842718 · 1 digit off)
              </button>
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={() => loadFixtureIntoSlot('receipt', CASE_FIXTURES.sheetB)}
              >
                Restore Receipt B (842719)
              </button>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => loadFixtureIntoSlot('receipt', CASE_FIXTURES.ambiguousRef)}
              >
                Unclear reference receipt
              </button>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => loadFixtureIntoSlot('receipt', CASE_FIXTURES.refusedHostile)}
              >
                Hostile receipt
              </button>
            </div>
          </div>
        </details>

        <details className="case-paper-lab">
          <summary>
            <span>Paper Lab — generate test sheets with your own numbers</span>
            <span className="disclosure-meta">
              <span className={livePhotoEnabled ? 'badge badge--info' : 'badge'}>
                {livePhotoEnabled ? 'Live reading' : 'PNG export only'}
              </span>
              <ChevronDownIcon size={16} className="chev" />
            </span>
          </summary>
          <div className="case-paper-lab-body">
            <PaperLab livePhotoEnabled={livePhotoEnabled} onSubmitPhoto={handleSubmitPhoto} />
          </div>
        </details>

        {state.verdict === 'blocked' && state.findings.length > 0 ? (
          <section className="case-blockers" aria-label="Document blockers">
            {state.findings
              .filter((f) => f.outcome === 'blocked')
              .map((finding) => (
                <div key={finding.ruleId} className="callout callout--danger" role="alert">
                  <span className="callout-icon" aria-hidden="true">
                    <ShieldAlertIcon size={18} />
                  </span>
                  <div>
                    <p className="callout-title">{finding.headline}</p>
                    <p className="callout-body">{finding.reason}</p>
                  </div>
                </div>
              ))}
          </section>
        ) : null}

        {showCompare ? (
          <div ref={compareSectionRef} className="case-section">
            <CaseEvidenceCompare
              bill={billDoc}
              receipt={receiptDoc}
              findings={state.findings}
              selectedField={selectedField}
              selectedFactId={selectedFactId}
              onSelectField={(field) => {
                setSelectedField(field);
                setSelectedFactId(null);
              }}
            />
          </div>
        ) : null}
      </div>

      {/* ResponseReview renders both the interactive review panel (.case-review-screen)
          and, ONLY when approved, the print-only sheet (.case-print-sheet). */}
      <div className="case-section case-review-wrap">
        <ResponseReview
          state={state}
          onSelectFact={handleSelectFact}
          onToggleOptionalClause={handleToggleOptionalClause}
          onApproveDraft={handleApproveDraft}
          onRevokeApproval={handleRevokeApproval}
          onCopyDraft={handleCopyDraft}
          onPrintDraft={handlePrintDraft}
        />
      </div>

      <div className="case-screen-only">
        {loadedDocs.length > 0 ? (
          <details className="panel checks case-receipt">
            <summary aria-labelledby={receiptSummaryId}>
              <span id={receiptSummaryId} className="panel-title">
                Reading receipt
              </span>
              <span className="disclosure-meta">
                <span className="subtle case-mono">
                  {allLiveLoaded
                    ? `${Math.round(totalReceiptMs)} ms total`
                    : isMixed
                      ? `${Math.round(totalReceiptMs)} ms (mixed: live + offline)`
                      : 'Offline sample · no AI call'}
                </span>
                <ChevronDownIcon size={16} className="chev" />
              </span>
            </summary>
            <div className="checks-body">
              {loadedDocs.map((doc) => (
                <div key={doc.id} className="case-receipt-doc">
                  <div className="case-receipt-doc-head">
                    <h3 className="label">
                      {doc.role === 'bill' ? 'Bill' : 'Receipt'} — {doc.sourceLabel}
                    </h3>
                    <span className={doc.origin.mode === 'live' ? 'badge badge--info' : 'badge'}>
                      {doc.origin.mode === 'live'
                        ? `Live reading (${doc.origin.intake})`
                        : 'Sample playback · offline'}
                    </span>
                  </div>
                  <dl className="receipt-grid">
                    <div>
                      <dt>OCR</dt>
                      <dd>{formatMs(doc.receipt.ocr_ms)}</dd>
                    </div>
                    <div>
                      <dt>Extractor</dt>
                      <dd>
                        {formatMs(doc.receipt.extract_ms)} · {doc.receipt.extract_model ?? 'none'} (
                        {doc.receipt.extractorStatus})
                      </dd>
                    </div>
                    <div>
                      <dt>Skeptic</dt>
                      <dd>
                        {formatMs(doc.receipt.skeptic_ms)} · {doc.receipt.skeptic_model ?? 'none'} (
                        {doc.receipt.skeptic.status})
                      </dd>
                    </div>
                    <div>
                      <dt>Local verify</dt>
                      <dd>{formatMs(doc.receipt.verify_ms)}</dd>
                    </div>
                    <div>
                      <dt>Total</dt>
                      <dd>{formatMs(doc.receipt.total_ms)}</dd>
                    </div>
                    <div>
                      <dt>Reported cost</dt>
                      <dd>{formatCost(doc.receipt.cost_usd)}</dd>
                    </div>
                    <div>
                      <dt>Retries</dt>
                      <dd>{doc.receipt.retries}</dd>
                    </div>
                  </dl>
                </div>
              ))}
            </div>
          </details>
        ) : null}

        <footer className="case-footer-bar" aria-label="Important reminder">
          <p className="case-bottom-line-bar">{CASE_BOTTOM_LINE}</p>
        </footer>
      </div>
    </div>
  );
}
