import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { SourceDocument as SourceDoc, Trap } from '../lib/types';
import type { EvidenceItem } from './SourceDocument';
import type { UiCopy } from '../lib/ui-copy';
import { TrapCard } from './VerdictParts';
import { ArrowLeftIcon } from './icons';

/** Keep only traps whose span is the exact source text at its offsets. */
export function checkedTraps(source: SourceDoc | null, traps: Trap[] | undefined): Trap[] {
  if (!source || !traps) return [];
  return traps.filter(({ span }) => source.text.slice(span.start, span.end) === span.excerpt && span.excerpt.length > 0);
}

export function trapEvidence(traps: Trap[]): EvidenceItem[] {
  return traps.map((t, i) => ({ id: `trap-${i}`, label: t.title, span: t.span, tone: 'trap', bounds: t.span.bounds }));
}

export function useEvidenceSelection(evidence: EvidenceItem[]) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');
  function onEvidence(id: string) {
    const item = evidence.find((e) => e.id === id);
    if (!item?.span) return;
    const clearing = activeId === id;
    setActiveId(clearing ? null : id);
    setAnnouncement(clearing ? 'Highlight cleared.' : item.tone === 'trap'
      ? `Shown in red on the letter: “${item.span.excerpt}”.`
      : `Found in letter: “${item.span.excerpt}” — excerpt for ${item.label}.`);
  }
  function reset() {
    setActiveId(null);
    setAnnouncement('Showing the whole page.');
  }
  useEffect(() => {
    if (!activeId) return;
    function onKey(e: KeyboardEvent) {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      // Let open disclosures (receipt, display menu) take Escape first.
      if (document.querySelector('.strip[data-open="true"], .popover')) return;
      setActiveId(null);
      setAnnouncement('Showing the whole page.');
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [activeId]);
  return { activeId, onEvidence, announcement, reset };
}

/** The 50/50 frame: verdict left, letter right, receipt strip along the bottom. */
export function Split({ kind, onRestart, left, right, strip, announcement, finalCard = true }: {
  kind: 'card' | 'failure' | 'blocked';
  onRestart: () => void;
  left: ReactNode;
  right: ReactNode;
  strip: ReactNode;
  announcement: string;
  finalCard?: boolean;
}) {
  return (
    <div className="result" data-result-kind={kind === 'blocked' ? 'failure' : kind}>
      <p className="sr-only" role="status">{announcement}</p>
      <div className="split">
        <div className="split-left enter" {...(finalCard ? { 'data-final-card': '' } : {})}>
          <button type="button" className="back-link" onClick={onRestart}>
            <ArrowLeftIcon size={14} /> New letter
          </button>
          {left}
        </div>
        <div className="split-right">{right}</div>
      </div>
      {strip}
    </div>
  );
}


/** Traps, most important first; two visible, the rest behind one control. */
export function TrapList({ traps, view = traps, activeId, onEvidence, copy, canShow = true }: {
  traps: Trap[]; view?: Trap[]; activeId: string | null; onEvidence: (id: string) => void; copy: UiCopy; canShow?: boolean;
}) {
  const [all, setAll] = useState(false);
  if (traps.length === 0) return null;
  const limit = 2;
  // Never hide the trap that is currently shown on the letter.
  const activeIndex = traps.findIndex((_, i) => activeId === `trap-${i}`);
  const showAll = all || traps.length <= limit + 1 || activeIndex >= limit;
  const shown = showAll ? traps : traps.slice(0, limit);
  return (
    <div className="traps-wrap">
      <ul className="traps" id="trap-list" aria-label={copy.warnings}>
        {shown.map((trap, i) => (
          <TrapCard key={i} trap={{ ...trap, title: view[i]?.title ?? trap.title, detail: view[i]?.detail ?? trap.detail }}
            active={activeId === `trap-${i}`} onSelect={() => onEvidence(`trap-${i}`)} copy={copy} canShow={canShow} />
        ))}
      </ul>
      {traps.length > limit + 1 ? (
        <button type="button" className="traps-more" aria-expanded={showAll} aria-controls="trap-list" onClick={() => setAll((v) => !v)}>
          {showAll ? copy.fewerTraps : copy.moreTraps(traps.length - limit)}
        </button>
      ) : null}
    </div>
  );
}
