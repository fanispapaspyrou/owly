import { useRef } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import type { Trap } from '../lib/types';
import { CARD_LANGUAGES, LANGUAGE_NAMES } from '../lib/card-translation';
import type { CardLanguage } from '../lib/card-translation';
import type { UiCopy } from '../lib/ui-copy';
import type { Icon } from './icons';
import { AlertTriangleIcon, HighlighterIcon, ShieldAlertIcon } from './icons';

export type Tone = 'danger' | 'warning' | 'success' | 'neutral';

/** Verdict headline block: title, one plain sentence, pill + language switcher. */
export function VerdictHead({
  id,
  title,
  sub,
  pill,
  switcher,
}: {
  id: string;
  title: ReactNode;
  sub?: ReactNode;
  pill: { tone: Tone; Icon: Icon; label: string };
  switcher?: ReactNode;
}) {
  return (
    <header className="verdict-head">
      <div className="verdict-meta">
        <span className="pill" data-tone={pill.tone}>
          <pill.Icon size={14} /> {pill.label}
        </span>
        {switcher}
      </div>
      <h1 id={id} className="verdict-title" data-view-heading tabIndex={-1}>{title}</h1>
      {sub ? <p className="verdict-sub">{sub}</p> : null}
    </header>
  );
}

/**
 * EN · ES · ΕΛ. A radio group with roving focus: one tab stop, arrows move.
 * The card updates in place; the active ink highlight is kept.
 */
export function LanguageSwitch({
  language,
  pending,
  label,
  onSelect,
}: {
  language: CardLanguage;
  pending: CardLanguage | null;
  label: string;
  onSelect: (language: CardLanguage) => void;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  function onKeyDown(event: KeyboardEvent, index: number) {
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 :
      event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = (index + step + CARD_LANGUAGES.length) % CARD_LANGUAGES.length;
    refs.current[next]?.focus();
    onSelect(CARD_LANGUAGES[next]);
  }
  return (
    <div className="lang" role="radiogroup" aria-label={label} aria-busy={pending !== null}>
      {CARD_LANGUAGES.map((code, i) => {
        const checked = code === language;
        return (
          <button
            key={code}
            ref={(el) => { refs.current[i] = el; }}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={checked ? 0 : -1}
            className="lang-btn"
            data-pending={pending === code || undefined}
            lang={code}
            onClick={() => onSelect(code)}
            onKeyDown={(e) => onKeyDown(e, i)}
          >
            <span aria-hidden="true">{LANGUAGE_NAMES[code].short}</span>
            <span className="sr-only">{LANGUAGE_NAMES[code].native}</span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * One verified fact on a single line. A confirmed fact is a toggle that zooms
 * the letter to its printed line; an unconfirmed one is plain text with a tag.
 */
export function FactChip({
  label,
  value,
  meta,
  metaTone,
  srTarget,
  verified,
  active,
  onSelect,
  copy,
  extra,
}: {
  label: string;
  value: string | null;
  meta?: string | null;
  metaTone?: Tone;
  /** Screen-reader phrase, e.g. "the deadline". */
  srTarget: string;
  verified: boolean;
  active: boolean;
  onSelect: () => void;
  copy: UiCopy;
  /** Extra attributes on the row, for test hooks. */
  extra?: Record<string, string>;
}) {
  const body = (
    <>
      <span className="fact-label">{label}</span>
      <span className="fact-value keyfact-value">{value ?? '—'}</span>
      {meta ? <span className="fact-meta" data-tone={metaTone}>{meta}</span> : null}
    </>
  );
  if (!verified) {
    return (
      <li className="fact" data-unconfirmed {...extra}>
        <div className="fact-row">
          {body}
          <span className="fact-tag"><AlertTriangleIcon size={14} /> {copy.notConfirmed}</span>
        </div>
      </li>
    );
  }
  return (
    <li className="fact" {...extra}>
      <button type="button" className="fact-row fact-btn" aria-pressed={active} onClick={onSelect}>
        {body}
        <span className="fact-go" aria-hidden="true">
          <HighlighterIcon size={16} />
        </span>
        <span className="sr-only"> — {active ? 'Showing in letter' : 'Found in letter'}: the line that supports {srTarget}</span>
      </button>
    </li>
  );
}

/**
 * A triggered trap: crimson edge, icon and words, never colour alone. The
 * whole card is a toggle that zooms the letter to the offending ink.
 */
export function TrapCard({
  trap,
  active,
  onSelect,
  copy,
  canShow,
}: {
  trap: Trap;
  active: boolean;
  onSelect: () => void;
  copy: UiCopy;
  canShow: boolean;
}) {
  const meta = trap.sourceMeta;
  const compare = trap.kind === 'contact_mismatch' && meta && meta.reference.length > 0;
  const inner = (
    <>
      <span className="trap-icon" aria-hidden="true"><ShieldAlertIcon size={18} /></span>
      <span className="trap-body">
        <span className="trap-title">{trap.title}</span>
        {active || !canShow ? <span className="trap-detail">{trap.detail}</span> : (
          <>
            <span className="trap-detail" aria-hidden="true">{copy.trapShort[trap.kind]}</span>
            <span className="sr-only">{trap.detail}</span>
          </>
        )}
        {compare ? (
          <span className="trap-compare">
            <span className="trap-num" data-tone="danger">
              <span className="trap-num-label">{copy.phone.printed}</span>
              <span className="trap-num-value">{trap.span.excerpt}</span>
            </span>
            <span className="trap-num">
              <span className="trap-num-label">{copy.phone.official}</span>
              <span className="trap-num-value">{meta.reference[0]}</span>
            </span>
          </span>
        ) : null}
      </span>
    </>
  );
  return (
    <li className="trap" data-trap={trap.kind} data-severity={trap.severity}>
      {canShow ? (
        <button type="button" className="trap-btn" aria-pressed={active} onClick={onSelect}>
          {inner}
          <span className="sr-only"> — {active ? copy.showingOnLetter : copy.showOnLetter}</span>
        </button>
      ) : (
        <div className="trap-btn" data-static>{inner}</div>
      )}
      {meta ? (
        <p className="trap-source">
          Source:{' '}
          {meta.source_url ? <a href={meta.source_url} target="_blank" rel="noreferrer">{meta.issuer}</a> : meta.issuer}
          {meta.fictional && !/fictional/i.test(meta.issuer) ? ' (fictional)' : ''}
          {meta.verified_as_of ? ` · ${meta.verified_as_of.slice(0, 7)}` : ''}
        </p>
      ) : null}
    </li>
  );
}

/** Two or three plain steps. */
export function NextSteps({ title, steps, extra }: { title: string; steps: string[]; extra?: ReactNode }) {
  if (steps.length === 0 && !extra) return null;
  return (
    <section className="next" aria-labelledby="next-title">
      <h2 id="next-title" className="next-title">{title}</h2>
      <ol className="next-list">
        {steps.map((s, i) => (
          <li key={i} className="next-item steps-item">{s}</li>
        ))}
      </ol>
      {extra}
    </section>
  );
}
