import { useEffect, useId, useState } from 'react';
import type { CheckStatus, RunOrigin, VerificationReport, VerificationTelemetry } from '../lib/types';
import type { TranslationView } from '../lib/translate';
import { LANGUAGE_NAMES } from '../lib/card-translation';
import { CheckCircleIcon, ChevronDownIcon, AlertTriangleIcon, XCircleIcon } from './icons';

export function originLabel(origin: RunOrigin | undefined): string {
  if (origin?.mode === 'live') {
    const parts = ['Live AI reading'];
    if (origin.routed_model) parts.push(origin.routed_model);
    if (typeof origin.latency_ms === 'number') parts.push(`upstream ${(origin.latency_ms / 1000).toFixed(1)} s`);
    if (typeof origin.cost_usd === 'number') parts.push(`$${origin.cost_usd.toFixed(5)}`);
    return parts.join(' · ');
  }
  if (origin?.mode === 'fixture') return 'Sample playback · no AI call';
  return 'Not read · no AI call';
}

const ms = (n: number) => `${Math.round(n)}ms`;

export function formatCost(usd: number): string {
  if (usd === 0) return '$0';
  return usd < 0.01 ? `$${Number(usd.toPrecision(2))}` : `$${usd.toFixed(3)}`;
}

const STATUS_UI: Record<CheckStatus, { word: string; Icon: typeof CheckCircleIcon }> = {
  pass: { word: 'Pass', Icon: CheckCircleIcon },
  warn: { word: 'Warn', Icon: AlertTriangleIcon },
  fail: { word: 'Fail', Icon: XCircleIcon },
};

/** Short model id: "accounts/fireworks/models/foo" → "foo". */
const shortModel = (m: string | null | undefined) => (m ? m.split('/').pop() ?? m : '—');

/**
 * Slim bar along the bottom with the real measured stages, expanding into a
 * receipt. Every number comes from the response; a stage that did not run is
 * left out, never shown as zero.
 */
export function VerificationStrip({
  origin,
  telemetry,
  report,
  translation,
  elapsed,
  hasFact,
  factsFound,
  warnings,
  photoPath = false,
}: {
  origin: RunOrigin | undefined;
  telemetry?: VerificationTelemetry;
  report?: VerificationReport;
  translation?: TranslationView;
  /** Photo path: ms from photo acceptance to the rendered result. */
  elapsed?: number;
  hasFact?: boolean;
  /** Checked facts shown on the card (photo path). */
  factsFound?: number;
  warnings?: number;
  /** Photo path: show only the browser-measured end-to-end time. */
  photoPath?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  const stages: [string, number][] = [];
  if (telemetry) {
    if (telemetry.ocr_ms !== null) stages.push(['Read the photo (OCR)', telemetry.ocr_ms]);
    if (telemetry.extract_ms !== null) stages.push(['Found the facts (extractor)', telemetry.extract_ms]);
    if (telemetry.skeptic_ms !== null) stages.push(['Second opinion (skeptic)', telemetry.skeptic_ms]);
    if (telemetry.verify_ms !== null) stages.push(['Matched every fact to the page (Ink-Lock)', telemetry.verify_ms]);
  }
  const translated = translation && translation.language !== 'en' ? translation : undefined;
  const facts = report?.facts ?? [];
  const found = facts.filter((f) => f.status === 'verified').length;
  const checks = telemetry?.checks ?? [];
  // The dot reports pipeline health (every stage ran), not the letter's verdict:
  // a correctly blocked letter is the system working.
  const state = !telemetry ? 'idle'
    : telemetry.extract_ms !== null && telemetry.verify_ms !== null && telemetry.skeptic.status === 'completed' ? 'pass' : 'warn';
  // The photo path reports only the end-to-end time measured in this browser.
  const totalMs = photoPath ? elapsed ?? null : telemetry?.total_ms ?? null;
  const seconds = totalMs === null ? null : totalMs < 100 ? '<0.1' : (totalMs / 1000).toFixed(1);

  return (
    <aside className="strip" aria-label="How this was checked" data-open={open}>
      <div id={`${id}-receipt`} className="strip-drawer" hidden={!open} tabIndex={0} role="region" aria-label="Verification receipt">
        <div className="strip-drawer-inner">
          <h2 className="strip-title">Verification receipt</h2>
          <dl className="receipt-grid">
            <div><dt>Source</dt><dd className="toolbar-origin" data-origin={origin?.mode ?? 'none'}>{originLabel(origin)}</dd></div>
            {telemetry ? (
              <>
                <div><dt>Extractor</dt><dd>{shortModel(telemetry.extract_model)}</dd></div>
                <div><dt>Skeptic</dt><dd>{shortModel(telemetry.skeptic_model)} · {telemetry.skeptic.status}</dd></div>
                <div><dt>Total on the server</dt><dd>{ms(telemetry.total_ms)}</dd></div>
                <div><dt>Cost</dt><dd>{telemetry.cost_usd === null ? 'Not reported' : formatCost(telemetry.cost_usd)}</dd></div>
              </>
            ) : null}
            {stages.map(([label, value]) => (
              <div key={label}><dt>{label}</dt><dd>{ms(value)}</dd></div>
            ))}
            {report ? <div><dt>Facts found in letter</dt><dd>{found}/{facts.length}</dd></div> : null}
            {translated ? (
              <div>
                <dt>Translation</dt>
                <dd>
                  {LANGUAGE_NAMES[translated.language].english} · {translated.cached ? 'cached' : ms(translated.latency_ms)}
                  {translated.routed_model ? ` · ${shortModel(translated.routed_model)}` : ''}
                  {translated.kept_original.length > 0 ? ` · ${translated.kept_original.length} kept in English` : ''}
                </dd>
              </div>
            ) : null}
          </dl>
          {checks.length > 0 ? (
            <ul className="receipt-checks">
              {checks.map((c) => {
                const ui = STATUS_UI[c.status];
                return (
                  <li key={c.id} data-status={c.status}>
                    <ui.Icon size={16} />
                    <span className="receipt-check-word">{ui.word}</span>
                    <span><strong>{c.label}.</strong> {c.detail}</span>
                  </li>
                );
              })}
            </ul>
          ) : facts.length > 0 ? (
            <ul className="receipt-checks">
              {facts.map((f, i) => {
                const ui = STATUS_UI[f.status === 'verified' ? 'pass' : 'warn'];
                return (
                  <li key={i} data-status={f.status === 'verified' ? 'pass' : 'warn'}>
                    <ui.Icon size={16} />
                    <span className="receipt-check-word">{ui.word}</span>
                    <span>{f.label}: {f.status === 'verified' ? 'found word for word in the letter' : 'couldn’t confirm'}</span>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>
      </div>

      <button
        type="button"
        className="strip-bar"
        aria-expanded={open}
        aria-controls={`${id}-receipt`}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="strip-dot" data-state={state} aria-hidden="true" />
        <span className="strip-line">
          {seconds !== null ? (
            <span className="stage" {...(elapsed !== undefined ? { 'data-elapsed': 'single', 'data-first-ms': hasFact ? elapsed : undefined, 'data-final-ms': elapsed } : {})}>
              Checked in {seconds} s
            </span>
          ) : (
            <span className="stage">{origin?.mode === 'fixture' ? 'Sample letter · no AI call' : originLabel(origin)}</span>
          )}
          {report ? <span className="stage">{found}/{facts.length} facts found on the page</span>
            : factsFound !== undefined && factsFound > 0 ? <span className="stage">{factsFound} {factsFound === 1 ? 'fact' : 'facts'} found on the page</span> : null}
          {warnings ? <span className="stage">{warnings} {warnings === 1 ? 'warning' : 'warnings'}</span> : null}
          {telemetry && telemetry.cost_usd !== null ? <span className="stage">{formatCost(telemetry.cost_usd)}</span> : null}
          {translated ? <span className="stage">{LANGUAGE_NAMES[translated.language].short} {translated.cached ? 'cached' : ms(translated.latency_ms)}</span> : null}
        </span>
        <span className="strip-toggle">
          Details <ChevronDownIcon size={14} className="strip-chev" />
        </span>
      </button>
    </aside>
  );
}
