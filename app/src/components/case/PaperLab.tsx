import { useEffect, useId, useRef, useState } from 'react';
import {
  buildPaperLabDocumentSpec,
  DEFAULT_PAPER_LAB_CONFIG,
  flipReferenceDigit,
  formatEuroAmount,
  generateUnseenReference,
  PAPER_LAB_MAX_AMOUNT_CENTS,
  parseEuroInputToCents,
  renderPaperLabPngBlob,
  renderPaperLabToCanvas,
} from '../../lib/case/paper-lab-render.ts';
import type { PaperLabConfig, PaperLabLayout } from '../../lib/case/paper-lab-render.ts';
import type { CaseDocumentRole, CaseLiveIntake } from '../../lib/case/types.ts';

export interface PaperLabProps {
  livePhotoEnabled: boolean;
  /** Hide "send bill & receipt": the caller already has its bill (the vetted notice). */
  receiptOnly?: boolean;
  onSubmitPhoto: (role: CaseDocumentRole, file: Blob | File, intake: CaseLiveIntake) => void;
}

const MAX_AMOUNT_CENTS = PAPER_LAB_MAX_AMOUNT_CENTS;
const MAX_REFERENCE_LENGTH = 32;

function centsToInputValue(cents: number): string {
  const safe = Math.max(1, Math.round(cents));
  return (safe / 100).toFixed(2);
}

function validateReference(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return 'Enter a non-empty payment reference.';
  if (trimmed.length > MAX_REFERENCE_LENGTH) {
    return `Reference must be ${MAX_REFERENCE_LENGTH} characters or fewer.`;
  }
  return null;
}

function validateEuroInput(raw: string): string | null {
  return parseEuroInputToCents(raw) === null
    ? 'Enter a valid EUR amount between 0.01 and 999,999.99 (e.g. 1240.00).'
    : null;
}

function triggerPngDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}

/**
 * Paper Lab (M5 — Judge Challenge Generator).
 *
 * Lets a skeptical judge type an unseen reference, flip any single digit on
 * the receipt, tweak an amount by €0.01, or switch to an alternate layout with
 * a distracting Transaction ID beside the Payment Ref. Renders genuine PNG
 * bytes via `<canvas>` and submits only raw bytes to the ordinary live reader
 * (`POST /api/case/read`) — or downloads the exact same PNG bytes for manual
 * upload verification.
 */
export function PaperLab({ livePhotoEnabled, receiptOnly = false, onSubmitPhoto }: PaperLabProps) {
  const [config, setConfig] = useState<PaperLabConfig>(DEFAULT_PAPER_LAB_CONFIG);
  const [sharedRefInput, setSharedRefInput] = useState<string>(
    DEFAULT_PAPER_LAB_CONFIG.billReference,
  );
  const [billAmountInput, setBillAmountInput] = useState<string>(
    centsToInputValue(DEFAULT_PAPER_LAB_CONFIG.billAmountCents),
  );
  const [receiptAmountInput, setReceiptAmountInput] = useState<string>(
    centsToInputValue(DEFAULT_PAPER_LAB_CONFIG.receiptAmountCents),
  );
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string>('');

  const billCanvasRef = useRef<HTMLCanvasElement>(null);
  const receiptCanvasRef = useRef<HTMLCanvasElement>(null);

  const sharedRefId = useId();
  const sharedRefErrId = useId();
  const receiptRefId = useId();
  const receiptRefErrId = useId();
  const billAmountId = useId();
  const billAmountErrId = useId();
  const receiptAmountId = useId();
  const receiptAmountErrId = useId();
  const layoutGroupId = useId();

  const billRefError = validateReference(config.billReference);
  const receiptRefError = validateReference(config.receiptReference);
  const billAmountError = validateEuroInput(billAmountInput);
  const receiptAmountError = validateEuroInput(receiptAmountInput);
  const billValid = billRefError === null && billAmountError === null;
  const receiptValid = receiptRefError === null && receiptAmountError === null;

  useEffect(() => {
    if (billCanvasRef.current) {
      renderPaperLabToCanvas(billCanvasRef.current, buildPaperLabDocumentSpec(config, 'bill'));
    }
    if (receiptCanvasRef.current) {
      renderPaperLabToCanvas(
        receiptCanvasRef.current,
        buildPaperLabDocumentSpec(config, 'receipt'),
      );
    }
  }, [config]);

  const handleSharedRefChange = (nextRef: string) => {
    setSharedRefInput(nextRef);
    setConfig((prev) => ({
      ...prev,
      billReference: nextRef,
      receiptReference: nextRef,
    }));
  };

  const handleSyncToBoth = () => {
    const token =
      sharedRefInput.trim() ||
      config.billReference.trim() ||
      DEFAULT_PAPER_LAB_CONFIG.billReference;
    setSharedRefInput(token);
    setConfig((prev) => ({
      ...prev,
      billReference: token,
      receiptReference: token,
    }));
    setStatusMessage(`Synced reference ${token} to both bill and receipt.`);
  };

  const handleRandomUnseenRef = () => {
    const nextRef = generateUnseenReference();
    setSharedRefInput(nextRef);
    setConfig((prev) => ({
      ...prev,
      billReference: nextRef,
      receiptReference: nextRef,
    }));
    setStatusMessage(`Generated unseen reference ${nextRef} on both sheets.`);
  };

  const handleFlipReceiptDigit = (index: number, delta: 1 | -1 = 1) => {
    setConfig((prev) => {
      const nextReceiptRef = flipReferenceDigit(prev.receiptReference, index, delta);
      return { ...prev, receiptReference: nextReceiptRef };
    });
  };

  const handleReceiptRefChange = (nextRef: string) => {
    setConfig((prev) => ({ ...prev, receiptReference: nextRef }));
  };

  const handleBillAmountChange = (raw: string) => {
    setBillAmountInput(raw);
    const parsed = parseEuroInputToCents(raw);
    if (parsed !== null) {
      setConfig((prev) => ({ ...prev, billAmountCents: parsed }));
    }
  };

  const handleReceiptAmountChange = (raw: string) => {
    setReceiptAmountInput(raw);
    const parsed = parseEuroInputToCents(raw);
    if (parsed !== null) {
      setConfig((prev) => ({ ...prev, receiptAmountCents: parsed }));
    }
  };

  const handleBumpReceiptCent = () => {
    if (config.receiptAmountCents >= MAX_AMOUNT_CENTS) {
      setStatusMessage('Receipt amount is already at the maximum supported value (EUR 999,999.99).');
      return;
    }
    const nextCents = Math.min(MAX_AMOUNT_CENTS, config.receiptAmountCents + 1);
    setConfig((prev) => ({ ...prev, receiptAmountCents: nextCents }));
    setReceiptAmountInput(centsToInputValue(nextCents));
    setStatusMessage('Added €0.01 to the receipt amount.');
  };

  const handleLayoutChange = (layout: PaperLabLayout) => {
    setConfig((prev) => ({ ...prev, layout }));
  };

  const handleReset = () => {
    setConfig(DEFAULT_PAPER_LAB_CONFIG);
    setSharedRefInput(DEFAULT_PAPER_LAB_CONFIG.billReference);
    setBillAmountInput(centsToInputValue(DEFAULT_PAPER_LAB_CONFIG.billAmountCents));
    setReceiptAmountInput(centsToInputValue(DEFAULT_PAPER_LAB_CONFIG.receiptAmountCents));
    setStatusMessage('Reset Paper Lab to default test sheets (842719, EUR 1,240.00).');
  };

  const handleSendBothLive = async () => {
    if (!livePhotoEnabled || busyAction !== null || !billValid || !receiptValid) return;
    setBusyAction('send-both');
    setStatusMessage('');
    try {
      const [billBlob, receiptBlob] = await Promise.all([
        renderPaperLabPngBlob(config, 'bill'),
        renderPaperLabPngBlob(config, 'receipt'),
      ]);
      onSubmitPhoto('bill', billBlob, 'paper_lab');
      onSubmitPhoto('receipt', receiptBlob, 'paper_lab');
      setStatusMessage('Sent generated bill and receipt PNG bytes to the live reader.');
    } catch {
      setStatusMessage('Could not encode Paper Lab sheets as PNG in this browser.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSendReceiptLive = async () => {
    if (!livePhotoEnabled || busyAction !== null || !receiptValid) return;
    setBusyAction('send-receipt');
    setStatusMessage('');
    try {
      const receiptBlob = await renderPaperLabPngBlob(config, 'receipt');
      onSubmitPhoto('receipt', receiptBlob, 'paper_lab');
      setStatusMessage('Sent updated receipt PNG bytes to the live reader.');
    } catch {
      setStatusMessage('Could not encode the receipt sheet as PNG in this browser.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadPng = async (role: CaseDocumentRole) => {
    const roleValid = role === 'bill' ? billValid : receiptValid;
    if (busyAction !== null || !roleValid) return;
    setBusyAction(`download-${role}`);
    setStatusMessage('');
    try {
      const blob = await renderPaperLabPngBlob(config, role);
      const token = (role === 'bill' ? config.billReference : config.receiptReference)
        .replace(/[^0-9A-Za-z_-]+/g, '')
        .slice(0, 24);
      const suffix = token ? `-${token}` : '';
      triggerPngDownload(blob, `plainpaper-lab-${role}-${config.layout}${suffix}.png`);
      setStatusMessage(
        `Downloaded ${role} PNG. You can upload it manually above to confirm both pathways agree.`,
      );
    } catch {
      setStatusMessage(`Could not export ${role} PNG in this browser.`);
    } finally {
      setBusyAction(null);
    }
  };

  const receiptChars = Array.from(config.receiptReference);
  const badgeText = livePhotoEnabled
    ? 'Generated test documents · live reading'
    : 'Generated test documents · PNG export only (live reading off)';

  return (
    <div className="case-paper-lab-inner" data-live-enabled={livePhotoEnabled ? 'true' : 'false'}>
      <div className="case-paper-lab-head">
        <div className="case-paper-lab-head-copy">
          <span
            className={livePhotoEnabled ? 'badge badge--info' : 'badge'}
            data-paper-lab-badge="true"
          >
            {badgeText}
          </span>
          <p className="subtle">
            Renders fresh PNG bytes in your browser and sends only the raw image bytes to{' '}
            <code>/api/case/read</code> — no answer keys, flags, or text shortcuts.
          </p>
        </div>

        <button
          type="button"
          className="btn btn--ghost btn--sm"
          onClick={handleReset}
          disabled={busyAction !== null}
        >
          Reset
        </button>
      </div>

      <div className="case-paper-lab-controls">
        {/* Shared reference row */}
        <div className="case-paper-lab-group">
          <label className="label" htmlFor={sharedRefId}>
            Reference on both sheets
          </label>
          <div className="case-paper-lab-inline">
            <input
              id={sharedRefId}
              type="text"
              className="input case-mono case-paper-lab-input"
              value={sharedRefInput}
              onChange={(e) => handleSharedRefChange(e.target.value)}
              aria-invalid={billRefError !== null}
              aria-describedby={billRefError ? sharedRefErrId : undefined}
              spellCheck={false}
              autoComplete="off"
              placeholder="e.g. 093417"
            />
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={handleSyncToBoth}
            >
              Sync to both
            </button>
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={handleRandomUnseenRef}
            >
              Random unseen ref
            </button>
          </div>
          {billRefError ? (
            <p id={sharedRefErrId} className="subtle" role="alert">
              {billRefError}
            </p>
          ) : null}
        </div>

        {/* Receipt single-digit flip editor */}
        <div className="case-paper-lab-group">
          <div className="case-paper-lab-group-head">
            <label className="label" htmlFor={receiptRefId}>
              Receipt reference (click any digit to flip by +1, Shift+click or ↓ for −1)
            </label>
          </div>
          <div className="case-paper-lab-digits-row">
            <div
              className="case-paper-lab-digits"
              role="group"
              aria-label="Flip individual receipt reference digits"
            >
              {receiptChars.map((ch, idx) => {
                const differs = config.billReference[idx] !== ch;
                return (
                  <button
                    key={`${idx}-${receiptChars.length}`}
                    type="button"
                    className="case-paper-lab-digit case-mono"
                    data-diff={differs ? 'true' : 'false'}
                    onClick={(e) => handleFlipReceiptDigit(idx, e.shiftKey ? -1 : 1)}
                    onKeyDown={(e) => {
                      if (e.key === 'ArrowUp') {
                        e.preventDefault();
                        handleFlipReceiptDigit(idx, 1);
                      } else if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        handleFlipReceiptDigit(idx, -1);
                      }
                    }}
                    aria-label={`Receipt character ${idx + 1}: ${ch}. Activate to change digit.`}
                    title="Click to increment (+1), Shift+click or Arrow Down to decrement (−1)"
                  >
                    {ch}
                  </button>
                );
              })}
            </div>
            <input
              id={receiptRefId}
              type="text"
              className="input case-mono case-paper-lab-input case-paper-lab-input--compact"
              value={config.receiptReference}
              onChange={(e) => handleReceiptRefChange(e.target.value)}
              aria-invalid={receiptRefError !== null}
              aria-describedby={receiptRefError ? receiptRefErrId : undefined}
              spellCheck={false}
              autoComplete="off"
              aria-label="Receipt reference direct input"
            />
          </div>
          {receiptRefError ? (
            <p id={receiptRefErrId} className="subtle" role="alert">
              {receiptRefError}
            </p>
          ) : null}
        </div>

        {/* Amount inputs + +€0.01 button */}
        <div className="case-paper-lab-amounts">
          <div className="case-paper-lab-group">
            <label className="label" htmlFor={billAmountId}>
              Bill amount (EUR)
            </label>
            <input
              id={billAmountId}
              type="text"
              inputMode="decimal"
              className="input case-mono case-paper-lab-input"
              value={billAmountInput}
              onChange={(e) => handleBillAmountChange(e.target.value)}
              aria-invalid={billAmountError !== null}
              aria-describedby={billAmountError ? billAmountErrId : undefined}
            />
            {billAmountError ? (
              <p id={billAmountErrId} className="subtle" role="alert">
                {billAmountError}
              </p>
            ) : null}
          </div>

          <div className="case-paper-lab-group">
            <label className="label" htmlFor={receiptAmountId}>
              Receipt amount (EUR)
            </label>
            <div className="case-paper-lab-inline">
              <input
                id={receiptAmountId}
                type="text"
                inputMode="decimal"
                className="input case-mono case-paper-lab-input"
                value={receiptAmountInput}
                onChange={(e) => handleReceiptAmountChange(e.target.value)}
                aria-invalid={receiptAmountError !== null}
                aria-describedby={receiptAmountError ? receiptAmountErrId : undefined}
              />
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={handleBumpReceiptCent}
              >
                +€0.01 on receipt
              </button>
            </div>
            {receiptAmountError ? (
              <p id={receiptAmountErrId} className="subtle" role="alert">
                {receiptAmountError}
              </p>
            ) : null}
          </div>
        </div>

        {/* Layout segmented control */}
        <div className="case-paper-lab-group">
          <span id={layoutGroupId} className="label">
            Document layout
          </span>
          <div
            className="case-paper-lab-segmented"
            role="group"
            aria-labelledby={layoutGroupId}
          >
            <button
              type="button"
              className="case-paper-lab-seg-btn"
              aria-pressed={config.layout === 'standard'}
              onClick={() => handleLayoutChange('standard')}
            >
              Standard layout
            </button>
            <button
              type="button"
              className="case-paper-lab-seg-btn"
              aria-pressed={config.layout === 'alternate'}
              onClick={() => handleLayoutChange('alternate')}
            >
              Alternate layout (Txn ID beside Ref)
            </button>
          </div>
        </div>
      </div>

      {/* Live scaled canvas previews */}
      <div className="case-paper-lab-previews" aria-label="Generated paper sheet previews">
        <figure className="case-paper-lab-preview-card">
          <figcaption className="case-paper-lab-preview-head">
            <span className="case-role-tag">Bill</span>
            <span className="subtle case-mono">
              {formatEuroAmount(config.billAmountCents)} · Ref {config.billReference || '—'}
            </span>
          </figcaption>
          <div className="case-paper-lab-canvas-wrap">
            <canvas
              ref={billCanvasRef}
              className="case-paper-lab-canvas"
              aria-label={`Generated bill preview (${config.layout} layout), reference ${config.billReference}, amount ${formatEuroAmount(config.billAmountCents)}`}
            />
          </div>
        </figure>

        <figure className="case-paper-lab-preview-card">
          <figcaption className="case-paper-lab-preview-head">
            <span className="case-role-tag">Receipt</span>
            <span className="subtle case-mono">
              {formatEuroAmount(config.receiptAmountCents)} · Ref {config.receiptReference || '—'}
            </span>
          </figcaption>
          <div className="case-paper-lab-canvas-wrap">
            <canvas
              ref={receiptCanvasRef}
              className="case-paper-lab-canvas"
              aria-label={`Generated receipt preview (${config.layout} layout), reference ${config.receiptReference}, amount ${formatEuroAmount(config.receiptAmountCents)}`}
            />
          </div>
        </figure>
      </div>

      {/* Actions */}
      <div className="case-paper-lab-actions">
        <div className="actions">
          {receiptOnly ? null : (
            <button
              type="button"
              className="btn btn--primary btn--sm"
              disabled={!livePhotoEnabled || busyAction !== null || !billValid || !receiptValid}
              onClick={() => void handleSendBothLive()}
            >
              {busyAction === 'send-both' ? 'Rendering PNGs…' : 'Send bill & receipt to live reader'}
            </button>
          )}
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            disabled={!livePhotoEnabled || busyAction !== null || !receiptValid}
            onClick={() => void handleSendReceiptLive()}
          >
            {busyAction === 'send-receipt' ? 'Rendering PNG…' : 'Send receipt to live reader'}
          </button>
        </div>

        <div className="actions">
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            disabled={busyAction !== null || !billValid}
            onClick={() => void handleDownloadPng('bill')}
          >
            Download bill PNG
          </button>
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            disabled={busyAction !== null || !receiptValid}
            onClick={() => void handleDownloadPng('receipt')}
          >
            Download receipt PNG
          </button>
        </div>
      </div>

      {statusMessage ? (
        <p className="subtle case-paper-lab-status" role="status" aria-live="polite">
          {statusMessage}
        </p>
      ) : null}
    </div>
  );
}
