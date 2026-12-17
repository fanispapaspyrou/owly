import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { CASE_TRIAGE_STACK_FIXTURE, CASE_FIXTURES } from '../../../../tests/case-fixtures.ts';
import { compareCase } from '../../lib/case/compare.ts';
import { formatCandidateStatusPill, formatCaseVerdictCopy } from '../../lib/case/copy.ts';
import { readCaseDocument, releaseCaseDocumentMedia } from '../../lib/case/read.ts';
import { readReceiptsInParallel } from '../../lib/case/read-batch.ts';
import { buildCaseDraft, renderCaseDraftText, verifyExportPermission } from '../../lib/case/response.ts';
import { createInitialTriageState, transitionTriageState } from '../../lib/case/triage-state.ts';
import {
  CASE_MAX_BATCH_CONCURRENCY,
  CASE_MAX_RECEIPT_CANDIDATES,
} from '../../lib/case/types.ts';
import type {
  CaseCandidateStatusKey,
  CaseClauseId,
  CaseComparisonField,
  CaseCopyLanguage,
  CaseDocument,
  CaseFact,
  CaseFactField,
  CaseReceiptCandidate,
  CaseTransitionOptions,
  CaseTriageAction,
  CaseTriageBatchTelemetry,
  CaseTriageState,
} from '../../lib/case/types.ts';
import { LanguageSwitch } from '../VerdictParts';
import {
  AlertTriangleIcon,
  ArrowLeftIcon,
  BanIcon,
  CheckCircleIcon,
  ChevronDownIcon,
  ClockIcon,
  ShieldAlertIcon,
  UploadIcon,
} from '../icons';
import { CaseEvidenceCompare } from '../case/CaseEvidenceCompare';
import { PaperLab } from '../case/PaperLab';
import { ResponseReview } from '../case/ResponseReview';

/** Where the notice (the bill side of the comparison) comes from. */
export type NoticeSource =
  | { kind: 'fixture'; document: CaseDocument }
  | { kind: 'photo'; file: Blob | File; label: string };

export interface TriagePhase {
  replyReady: boolean;
  approved: boolean;
}

const TRANSITION_OPTIONS: CaseTransitionOptions = { compare: compareCase, buildDraft: buildCaseDraft };

type Tone = 'success' | 'danger' | 'warning' | 'neutral';

const STATUS_TONE: Record<CaseCandidateStatusKey, Tone> = {
  match_ready: 'success',
  conflict: 'danger',
  blocked: 'danger',
  insufficient: 'warning',
  chronology_blocked: 'warning',
  reading: 'neutral',
  failed: 'warning',
  needs_documents: 'neutral',
};

const UI = {
  en: {
    empty: 'Which receipt pays this notice?',
    emptyNext: 'Add up to five receipts or bank statements. Each one is checked against the notice at the same time.',
    notice: 'Notice',
    receipts: 'Receipts',
    add: 'Add receipts',
    addHint: 'Photos of receipts, up to five at once',
    use: 'Use this receipt',
    inUse: 'In use',
    remove: 'Remove',
    replace: 'Replace',
    reading: 'Reading…',
    sample: 'Sample · no AI call',
    ledger: 'Run ledger',
    ledgerSample: 'Sample playback. No OCR and no model call ran.',
    wall: 'Wall time',
    sum: 'Reads added up',
    faster: 'faster than one by one',
    parallel: 'in parallel',
    models: 'Models',
    cost: 'Reported cost',
    lastBatch: (n: number) => `Times and cost cover the last read: ${n} receipt${n === 1 ? '' : 's'}.`,
    tooMany: (taken: number, dropped: number) => `Reading ${taken}. ${dropped} more did not fit: a check holds 5 receipts.`,
    full: 'This check already holds 5 receipts. Remove one first.',
    notReported: 'not reported',
    why: 'Why',
    refLabel: 'Payment reference',
    amountLabel: 'Amount',
    lang: 'Language for the verdict',
    back: 'Back to the notice',
    demo: 'Demo kit',
    demoHint: 'Offline samples and test sheets. Uploading a photo always uses live reading.',
    loadStack: 'Load the sample stack (B, C, D, E)',
    swap: 'Swap B for decoy C',
    restore: 'Restore B',
    noNotice: 'Load a notice first',
    noNoticeBody: 'Open the sample stack in the demo kit, or vet a notice photo first.',
    withdrawn: 'Draft withdrawn',
    compare: 'Line by line',
    sampleAdd: 'Add the four sample receipts',
    sampleHint: 'Offline sample: no OCR, no AI call',
  },
  es: {
    empty: '¿Qué recibo paga este aviso?',
    emptyNext: 'Añada hasta cinco recibos o extractos. Cada uno se compara con el aviso al mismo tiempo.',
    notice: 'Aviso',
    receipts: 'Recibos',
    add: 'Añadir recibos',
    addHint: 'Fotos de recibos, hasta cinco a la vez',
    use: 'Usar este recibo',
    inUse: 'En uso',
    remove: 'Quitar',
    replace: 'Cambiar',
    reading: 'Leyendo…',
    sample: 'Muestra · sin IA',
    ledger: 'Registro de la lectura',
    ledgerSample: 'Reproducción de muestra. No se ejecutó OCR ni ningún modelo.',
    wall: 'Tiempo total',
    sum: 'Lecturas sumadas',
    faster: 'más rápido que de uno en uno',
    parallel: 'en paralelo',
    models: 'Modelos',
    cost: 'Coste informado',
    lastBatch: (n: number) => `Tiempos y coste de la última lectura: ${n} recibo${n === 1 ? '' : 's'}.`,
    tooMany: (taken: number, dropped: number) => `Leyendo ${taken}. ${dropped} más no cabían: una comprobación admite 5 recibos.`,
    full: 'Esta comprobación ya tiene 5 recibos. Quita uno primero.',
    notReported: 'no informado',
    why: 'Por qué',
    refLabel: 'Referencia de pago',
    amountLabel: 'Importe',
    lang: 'Idioma del veredicto',
    back: 'Volver al aviso',
    demo: 'Kit de demostración',
    demoHint: 'Muestras sin conexión y hojas de prueba. Subir una foto siempre usa la lectura en vivo.',
    loadStack: 'Cargar la pila de muestra (B, C, D, E)',
    swap: 'Cambiar B por el señuelo C',
    restore: 'Restaurar B',
    noNotice: 'Primero cargue un aviso',
    noNoticeBody: 'Abra la pila de muestra en el kit, o revise antes la foto de un aviso.',
    withdrawn: 'Borrador retirado',
    compare: 'Línea por línea',
    sampleAdd: 'Añadir los cuatro recibos de muestra',
    sampleHint: 'Muestra sin conexión: sin OCR ni IA',
  },
  el: {
    empty: 'Ποια απόδειξη εξοφλεί αυτή την ειδοποίηση;',
    emptyNext: 'Προσθέστε έως πέντε αποδείξεις ή κινήσεις λογαριασμού. Όλες ελέγχονται ταυτόχρονα με την ειδοποίηση.',
    notice: 'Ειδοποίηση',
    receipts: 'Αποδείξεις',
    add: 'Προσθήκη αποδείξεων',
    addHint: 'Φωτογραφίες αποδείξεων, έως πέντε μαζί',
    use: 'Χρήση αυτής',
    inUse: 'Σε χρήση',
    remove: 'Αφαίρεση',
    replace: 'Αντικατάσταση',
    reading: 'Ανάγνωση…',
    sample: 'Δείγμα · χωρίς ΤΝ',
    ledger: 'Καταγραφή ανάγνωσης',
    ledgerSample: 'Αναπαραγωγή δείγματος. Δεν έτρεξε OCR ούτε μοντέλο.',
    wall: 'Συνολικός χρόνος',
    sum: 'Άθροισμα αναγνώσεων',
    faster: 'ταχύτερα από μία-μία',
    parallel: 'παράλληλα',
    models: 'Μοντέλα',
    cost: 'Δηλωμένο κόστος',
    lastBatch: (n: number) => `Χρόνοι και κόστος αφορούν την τελευταία ανάγνωση: ${n} ${n === 1 ? 'απόδειξη' : 'αποδείξεις'}.`,
    tooMany: (taken: number, dropped: number) => `Διαβάζονται ${taken}. ${dropped} ακόμη δεν χωρούσαν: ο έλεγχος δέχεται 5 αποδείξεις.`,
    full: 'Ο έλεγχος έχει ήδη 5 αποδείξεις. Αφαιρέστε μία πρώτα.',
    notReported: 'δεν δηλώθηκε',
    why: 'Γιατί',
    refLabel: 'Κωδικός πληρωμής',
    amountLabel: 'Ποσό',
    lang: 'Γλώσσα αποτελέσματος',
    back: 'Πίσω στην ειδοποίηση',
    demo: 'Εργαλεία επίδειξης',
    demoHint: 'Δείγματα εκτός σύνδεσης και φύλλα δοκιμής. Η φωτογραφία χρησιμοποιεί πάντα ζωντανή ανάγνωση.',
    loadStack: 'Φόρτωση δείγματος (B, C, D, E)',
    swap: 'Αντικατάσταση B με το δόλωμα C',
    restore: 'Επαναφορά B',
    noNotice: 'Φορτώστε πρώτα μια ειδοποίηση',
    noNoticeBody: 'Ανοίξτε το δείγμα στα εργαλεία επίδειξης ή ελέγξτε πρώτα μια φωτογραφία ειδοποίησης.',
    withdrawn: 'Το προσχέδιο αποσύρθηκε',
    compare: 'Γραμμή προς γραμμή',
    sampleAdd: 'Προσθήκη των τεσσάρων δειγμάτων',
    sampleHint: 'Δείγμα εκτός σύνδεσης: χωρίς OCR και ΤΝ',
  },
} as const satisfies Record<CaseCopyLanguage, Record<string, string | ((...args: number[]) => string)>>;

function factOf(doc: CaseDocument | null, field: CaseFactField): CaseFact | null {
  return doc?.facts.find((f) => f.field === field) ?? null;
}

function statusKeyOf(candidate: CaseReceiptCandidate): CaseCandidateStatusKey {
  if (candidate.slot.status === 'reading') return 'reading';
  if (candidate.slot.status === 'failed' && !candidate.slot.document) return 'failed';
  return candidate.comparison?.verdict ?? 'needs_documents';
}

function shortLabel(label: string): string {
  return label.replace(/\s*\((?:fixture|matching|cropped|prior period|wrong-field decoy)\)\s*$/i, '');
}

function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)} s`;
}

/** Ticks while a receipt is being read, so the parallel fan-out is visible. */
function LiveTimer({ startedAt }: { startedAt: string }) {
  const start = useMemo(() => Date.parse(startedAt), [startedAt]);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      setNow(Date.now());
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  return <span className="rc-time" aria-hidden="true">{seconds(Math.max(0, now - start))}</span>;
}

/** Bill-side value with the digits that differ from the receipt marked. */
function DiffValue({ value, diffIndices }: { value: string; diffIndices: number[] }) {
  if (diffIndices.length === 0) return <>{value}</>;
  const set = new Set(diffIndices);
  return (
    <>
      {[...value].map((ch, i) =>
        set.has(i) ? <mark key={i} className="rc-diff">{ch}</mark> : <span key={i}>{ch}</span>,
      )}
    </>
  );
}

function StatusIcon({ status }: { status: CaseCandidateStatusKey }) {
  switch (status) {
    case 'match_ready':
      return <CheckCircleIcon size={15} />;
    case 'conflict':
      return <ShieldAlertIcon size={15} />;
    case 'blocked':
      return <BanIcon size={15} />;
    case 'reading':
      return <ClockIcon size={15} />;
    default:
      return <AlertTriangleIcon size={15} />;
  }
}

function ReceiptCard({
  candidate,
  active,
  language,
  livePhotoEnabled,
  onSelect,
  onRemove,
  onReplace,
}: {
  candidate: CaseReceiptCandidate;
  active: boolean;
  language: CaseCopyLanguage;
  livePhotoEnabled: boolean;
  onSelect: () => void;
  onRemove: () => void;
  onReplace: (file: File) => void;
}) {
  const ui = UI[language];
  const status = statusKeyOf(candidate);
  const tone = STATUS_TONE[status];
  const doc = candidate.slot.document;
  const titleId = useId();
  const replaceRef = useRef<HTMLInputElement>(null);
  const localized = candidate.comparison ? formatCaseVerdictCopy(candidate.comparison, language) : null;
  const lead = localized?.findings.find((f) => f.outcome !== 'match') ?? null;
  const refFact = factOf(doc, 'payment_reference');
  const amountFact = factOf(doc, 'amount');
  const refFinding = candidate.comparison?.findings.find((f) => f.field === 'payment_reference' && f.diff) ?? null;
  const live = doc?.origin.mode === 'live';

  return (
    <li className="rc" data-tone={tone} data-active={active || undefined} data-status={status}>
      <article aria-labelledby={titleId}>
        <h3 id={titleId} className="rc-title">{shortLabel(candidate.label)}</h3>

        <div className="rc-head">
          <p className="rc-pill" data-tone={tone}>
            <StatusIcon status={status} />
            <span>{formatCandidateStatusPill(status, language)}</span>
          </p>
          {status === 'reading' && candidate.slot.pending ? (
            <LiveTimer startedAt={candidate.slot.pending.startedAt} />
          ) : doc ? (
            <span className="rc-time">{live ? seconds(doc.receipt.total_ms) : ui.sample}</span>
          ) : null}
        </div>

        {status === 'reading' ? (
          <div className="rc-skeleton" aria-hidden="true"><span /><span /></div>
        ) : (
          <dl className="rc-facts">
            <div>
              <dt>{ui.refLabel}</dt>
              <dd className="mono">
                {refFact ? (
                  refFinding?.diff ? (
                    <DiffValue value={refFinding.diff.receiptValue} diffIndices={refFinding.diff.diffIndices} />
                  ) : (
                    refFact.rawValue
                  )
                ) : '—'}
              </dd>
            </div>
            <div>
              <dt>{ui.amountLabel}</dt>
              <dd className="mono">{amountFact?.rawValue ?? '—'}</dd>
            </div>
          </dl>
        )}

        {lead ? (
          <p className="rc-why">
            <strong>{lead.headline}</strong> {lead.explanation}
          </p>
        ) : candidate.slot.error ? (
          <p className="rc-why">{candidate.slot.error.message}</p>
        ) : null}

        <div className="rc-actions">
          {status !== 'reading' ? (
            <button
              type="button"
              className={active ? 'btn btn--sm btn--primary' : 'btn btn--sm btn--secondary'}
              aria-pressed={active}
              onClick={onSelect}
            >
              {active ? ui.inUse : ui.use}
            </button>
          ) : null}
          {livePhotoEnabled ? (
            <>
              <button type="button" className="btn btn--sm btn--ghost" onClick={() => replaceRef.current?.click()}>
                {ui.replace}
              </button>
              <input
                ref={replaceRef}
                type="file"
                accept="image/*"
                hidden
                aria-label={`${ui.replace}: ${shortLabel(candidate.label)}`}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) onReplace(file);
                }}
              />
            </>
          ) : null}
          <button type="button" className="btn btn--sm btn--ghost" onClick={onRemove}>
            {ui.remove}
          </button>
        </div>
      </article>
    </li>
  );
}

function Ledger({
  telemetry,
  candidates,
  language,
}: {
  telemetry: CaseTriageBatchTelemetry | null;
  candidates: CaseReceiptCandidate[];
  language: CaseCopyLanguage;
}) {
  const ui = UI[language];
  const docs = candidates.map((c) => c.slot.document).filter((d): d is CaseDocument => d !== null);
  const anyLive = docs.some((d) => d.origin.mode === 'live');
  if (docs.length === 0 && !telemetry) return null;

  if (!anyLive) {
    return (
      <section className="ledger" aria-label={ui.ledger} data-mode="sample">
        <span className="ledger-title">{ui.ledger}</span>
        <span className="ledger-note">{ui.ledgerSample}</span>
      </section>
    );
  }

  const speedup =
    telemetry && telemetry.wallTimeMs && telemetry.sumDocMs && telemetry.wallTimeMs > 0
      ? telemetry.sumDocMs / telemetry.wallTimeMs
      : null;

  return (
    <section className="ledger" aria-label={ui.ledger} data-mode="live">
      <span className="ledger-title">{ui.ledger}</span>
      {telemetry ? <span className="ledger-note">{ui.lastBatch(telemetry.totalCandidates)}</span> : null}
      <dl className="ledger-grid">
        {telemetry?.wallTimeMs != null ? (
          <div>
            <dt>{ui.wall}</dt>
            <dd className="mono">
              {seconds(telemetry.wallTimeMs)} · {telemetry.totalCandidates} {ui.parallel} (×{telemetry.concurrency})
            </dd>
          </div>
        ) : null}
        {telemetry?.sumDocMs != null ? (
          <div>
            <dt>{ui.sum}</dt>
            <dd className="mono">
              {seconds(telemetry.sumDocMs)}
              {speedup && speedup > 1.05 ? ` · ${speedup.toFixed(1)}× ${ui.faster}` : ''}
            </dd>
          </div>
        ) : null}
        <div>
          <dt>{ui.models}</dt>
          <dd className="mono">
            {(telemetry?.models.length ? telemetry.models : Array.from(new Set(docs.flatMap((d) => [d.receipt.extract_model, d.receipt.skeptic_model]).filter((m): m is string => Boolean(m))))).join(', ') || '—'}
          </dd>
        </div>
        <div>
          <dt>{ui.cost}</dt>
          <dd className="mono">
            {telemetry?.totalCostUsd != null ? `$${telemetry.totalCostUsd.toFixed(4)}` : ui.notReported}
          </dd>
        </div>
      </dl>
      <ol className="ledger-calls">
        {candidates.map((c) => {
          const d = c.slot.document;
          if (!d || d.origin.mode !== 'live') return null;
          return (
            <li key={c.candidateId}>
              <span>{shortLabel(c.label)}</span>
              <span className="mono">
                OCR {d.receipt.ocr_ms ?? '—'} ms · {d.receipt.extract_model ?? 'extractor'} {d.receipt.extract_ms ?? '—'} ms ·{' '}
                {d.receipt.skeptic_model ?? 'skeptic'} {d.receipt.skeptic_ms ?? '—'} ms
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/**
 * Step 2 and 3 of the journey: drop the candidate receipts for one vetted
 * notice, read them in parallel, and review the cited reply only when exactly
 * one receipt is supported. Every evidence or selection change goes through
 * the #17 triage state machine, which withdraws the draft and approval
 * synchronously before any new read resolves.
 */
export function TriageWorkspace({
  notice,
  livePhotoEnabled,
  onBackToNotice,
  onPhaseChange,
}: {
  notice: NoticeSource | null;
  livePhotoEnabled: boolean;
  onBackToNotice?: () => void;
  onPhaseChange?: (phase: TriagePhase) => void;
}) {
  const [state, setState] = useState<CaseTriageState>(() => {
    const initial = createInitialTriageState();
    if (notice?.kind !== 'fixture') return initial;
    return transitionTriageState(
      initial,
      { type: 'SET_BILL_FROM_VETTED', sourceLabel: notice.document.sourceLabel, intake: 'fixture', startedAt: new Date().toISOString(), document: notice.document },
      TRANSITION_OPTIONS,
    );
  });
  const stateRef = useRef(state);
  const [language, setLanguage] = useState<CaseCopyLanguage>('en');
  const [announcement, setAnnouncement] = useState('');
  const [selectedField, setSelectedField] = useState<CaseComparisonField>('payment_reference');
  const [selectedFactId, setSelectedFactId] = useState<string | null>(null);
  const [withdrawn, setWithdrawn] = useState<{ revision: number; text: string } | null>(null);
  const aborts = useRef(new Map<string, AbortController>());
  const billAbort = useRef<AbortController | null>(null);
  const addRef = useRef<HTMLInputElement>(null);
  const nextId = useRef(1);
  const batchSeq = useRef(0);
  const stackTitleRef = useRef<HTMLHeadingElement>(null);
  const [stackNote, setStackNote] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const compareRef = useRef<HTMLDivElement>(null);
  const ui = UI[language];

  const concurrency = useMemo(() => {
    const raw = Number(new URLSearchParams(window.location.search).get('concurrency'));
    return Number.isFinite(raw) && raw >= 1 ? Math.min(raw, CASE_MAX_BATCH_CONCURRENCY) : CASE_MAX_BATCH_CONCURRENCY;
  }, []);

  const dispatch = useCallback((action: CaseTriageAction): CaseTriageState => {
    const prev = stateRef.current;
    const next = transitionTriageState(prev, action, TRANSITION_OPTIONS);
    stateRef.current = next;
    setState(next);
    const inv = next.lastInvalidation;
    if (inv && inv !== prev.lastInvalidation) {
      setAnnouncement(inv.announcement);
      if (inv.revokedDraft || inv.revokedApproval) {
        setWithdrawn({ revision: next.revision, text: inv.announcement });
      }
    }
    return next;
  }, []);

  // Live notice photo: read it as the bill once, without asking for it again.
  useEffect(() => {
    if (notice?.kind !== 'photo') return;
    const controller = new AbortController();
    billAbort.current = controller;
    const started = dispatch({
      type: 'SET_BILL_FROM_VETTED',
      sourceLabel: notice.label,
      intake: 'photo',
      startedAt: new Date().toISOString(),
    });
    const generation = started.bill.generation;
    void readCaseDocument(notice.file, 'bill', { signal: controller.signal, intake: 'photo' }).then((result) => {
      if (controller.signal.aborted || stateRef.current.bill.generation !== generation) {
        releaseCaseDocumentMedia(result.document ?? null);
        return;
      }
      if (result.ok) dispatch({ type: 'RESOLVE_BILL_READ', generation, document: result.document });
      else if (result.error.code !== 'cancelled') dispatch({ type: 'FAIL_BILL_READ', generation, error: result.error, document: result.document ?? null });
    });
    return () => controller.abort();
  }, [notice, dispatch]);

  // Abort reads and free images on unmount.
  useEffect(() => () => {
    billAbort.current?.abort();
    for (const c of aborts.current.values()) c.abort();
    aborts.current.clear();
    const s = stateRef.current;
    if (s.bill.document?.origin.mode === 'live') releaseCaseDocumentMedia(s.bill.document);
    for (const c of s.candidates) if (c.slot.document?.origin.mode === 'live') releaseCaseDocumentMedia(c.slot.document);
  }, []);

  const active = state.activeCase;
  useEffect(() => {
    onPhaseChange?.({ replyReady: active.verdict === 'match_ready' && active.draft !== null, approved: active.approval !== null });
  }, [active.verdict, active.draft, active.approval, onPhaseChange]);

  useEffect(() => {
    const first = active.findings.find((f) => f.field !== 'document');
    setSelectedField(first ? first.field : 'payment_reference');
    setSelectedFactId(null);
  }, [active.revision, active.findings]);

  const readFiles = useCallback(
    (items: Array<{ candidateId: string; generation: number; file: File }>) => {
      const batch = items.map((item) => {
        aborts.current.get(item.candidateId)?.abort();
        const controller = new AbortController();
        aborts.current.set(item.candidateId, controller);
        return { ...item, intake: 'photo' as const, signal: controller.signal };
      });
      const seq = ++batchSeq.current;
      void readReceiptsInParallel(batch, {
        concurrency,
        onCandidateResult: (candidateId, generation, result) => {
          const current = stateRef.current.candidates.find((c) => c.candidateId === candidateId);
          if (!current || current.slot.generation !== generation) {
            releaseCaseDocumentMedia(result.document ?? null);
            return;
          }
          aborts.current.delete(candidateId);
          if (result.ok) {
            dispatch({ type: 'RESOLVE_CANDIDATE_READ', candidateId, generation, document: result.document });
          } else if (result.error.code === 'cancelled') {
            releaseCaseDocumentMedia(result.document ?? null);
          } else {
            dispatch({ type: 'FAIL_CANDIDATE_READ', candidateId, generation, error: result.error, document: result.document ?? null });
          }
        },
      }).then(({ telemetry }) => {
        // A later batch, or a cleared stack, owns the ledger now.
        if (seq === batchSeq.current && telemetry.completed + telemetry.failed > 0) dispatch({ type: 'RECORD_BATCH_TELEMETRY', telemetry });
      });
    },
    [concurrency, dispatch],
  );

  const addFiles = useCallback(
    (files: File[]) => {
      const room = CASE_MAX_RECEIPT_CANDIDATES - stateRef.current.candidates.length;
      const take = files.slice(0, Math.max(0, room));
      if (take.length === 0) {
        setStackNote(ui.full);
        setAnnouncement(ui.full);
        return;
      }
      const dropped = files.length - take.length;
      setStackNote(dropped > 0 ? ui.tooMany(take.length, dropped) : null);
      const startedAt = new Date().toISOString();
      const inputs = take.map((file) => ({
        candidateId: `r${nextId.current++}`,
        label: file.name || 'Receipt photo',
        intake: 'photo' as const,
        startedAt,
      }));
      const next = dispatch({ type: 'ADD_CANDIDATES', candidates: inputs });
      if (next.lastError) {
        setAnnouncement(next.lastError.message);
        return;
      }
      readFiles(
        inputs.map((input, i) => ({
          candidateId: input.candidateId,
          generation: next.candidates.find((c) => c.candidateId === input.candidateId)?.slot.generation ?? 1,
          file: take[i],
        })),
      );
      setAnnouncement(
        dropped > 0 ? ui.tooMany(take.length, dropped) : `Reading ${take.length} receipt${take.length === 1 ? '' : 's'} in parallel.`,
      );
    },
    [dispatch, readFiles, ui],
  );

  const replaceWithFile = useCallback(
    (candidateId: string, file: File) => {
      aborts.current.get(candidateId)?.abort();
      const prev = stateRef.current.candidates.find((c) => c.candidateId === candidateId);
      if (prev?.slot.document?.origin.mode === 'live') releaseCaseDocumentMedia(prev.slot.document);
      const next = dispatch({
        type: 'REPLACE_CANDIDATE',
        candidateId,
        label: file.name || 'Receipt photo',
        intake: 'photo',
        startedAt: new Date().toISOString(),
      });
      const generation = next.candidates.find((c) => c.candidateId === candidateId)?.slot.generation;
      if (generation !== undefined) readFiles([{ candidateId, generation, file }]);
      // The card remounts with its new read; keep keyboard users in the list.
      stackTitleRef.current?.focus();
    },
    [dispatch, readFiles],
  );

  const removeCandidate = useCallback(
    (candidateId: string) => {
      aborts.current.get(candidateId)?.abort();
      aborts.current.delete(candidateId);
      const prev = stateRef.current.candidates.find((c) => c.candidateId === candidateId);
      dispatch({ type: 'REMOVE_CANDIDATE', candidateId });
      if (prev?.slot.document?.origin.mode === 'live') releaseCaseDocumentMedia(prev.slot.document);
      setStackNote(null);
      stackTitleRef.current?.focus();
    },
    [dispatch],
  );

  const loadSampleStack = useCallback(() => {
    billAbort.current?.abort();
    for (const c of aborts.current.values()) c.abort();
    aborts.current.clear();
    batchSeq.current++;
    const prev = stateRef.current;
    if (prev.bill.document?.origin.mode === 'live') releaseCaseDocumentMedia(prev.bill.document);
    for (const c of prev.candidates) if (c.slot.document?.origin.mode === 'live') releaseCaseDocumentMedia(c.slot.document);
    setStackNote(null);
    dispatch({ type: 'CLEAR_TRIAGE' });
    dispatch({
      type: 'SET_BILL_FROM_VETTED',
      sourceLabel: CASE_TRIAGE_STACK_FIXTURE.bill.sourceLabel,
      intake: 'fixture',
      startedAt: new Date().toISOString(),
      document: CASE_TRIAGE_STACK_FIXTURE.bill,
    });
    const startedAt = new Date().toISOString();
    dispatch({
      type: 'ADD_CANDIDATES',
      candidates: CASE_TRIAGE_STACK_FIXTURE.candidates.map((c) => ({ ...c, intake: 'fixture' as const, startedAt })),
    });
    setWithdrawn(null);
    setAnnouncement('Loaded the sample stack: four receipts checked against the notice. Sample playback, no AI call.');
  }, [dispatch]);

  const swapReceipt = useCallback(
    (to: 'C' | 'B') => {
      const target = stateRef.current.candidates.find((c) => c.candidateId === 'cand-b');
      if (!target) return;
      const doc = to === 'C' ? CASE_FIXTURES.sheetC : CASE_FIXTURES.sheetB;
      dispatch({
        type: 'REPLACE_CANDIDATE',
        candidateId: 'cand-b',
        label: to === 'C' ? 'Receipt C′ (842718, one digit off)' : 'Receipt B',
        intake: 'fixture',
        startedAt: new Date().toISOString(),
        document: doc,
      });
    },
    [dispatch],
  );

  const handleSelectFact = useCallback((documentId: string, factId: string) => {
    const s = stateRef.current.activeCase;
    const doc = [s.slots.bill.document, s.slots.receipt.document].find((d) => d?.id === documentId) ?? null;
    const fact = doc?.facts.find((f) => f.id === factId) ?? null;
    if (fact) {
      const field: CaseComparisonField =
        fact.field === 'payment_reference' || fact.field === 'transaction_id' ? 'payment_reference'
          : fact.field === 'amount' ? 'amount'
            : fact.field === 'issuer' || fact.field === 'recipient' ? 'party'
              : fact.field === 'payment_status' ? 'payment_status' : 'chronology';
      setSelectedField(field);
      setSelectedFactId(fact.id);
    }
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    compareRef.current?.scrollIntoView({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' });
  }, []);

  const onToggleClause = useCallback(
    (clauseId: CaseClauseId, selected: boolean) => {
      const current = stateRef.current.activeCase.selectedOptionalClauseIds;
      dispatch({
        type: 'SET_OPTIONAL_CLAUSES',
        selectedOptionalClauseIds: selected ? Array.from(new Set([...current, clauseId])) : current.filter((id) => id !== clauseId),
      });
    },
    [dispatch],
  );

  const onCopy = useCallback(async () => {
    const check = verifyExportPermission(stateRef.current.activeCase);
    if (!check.allowed) return false;
    try {
      await navigator.clipboard.writeText(renderCaseDraftText(check.draft));
      return true;
    } catch {
      return false;
    }
  }, []);

  const onPrint = useCallback(() => {
    const check = verifyExportPermission(stateRef.current.activeCase);
    if (!check.allowed || typeof window.print !== 'function') return false;
    window.print();
    return true;
  }, []);

  const billDoc = state.bill.document;
  const receiptDoc = active.slots.receipt.document;
  const verdictCopy = useMemo(() => {
    if (state.candidates.length === 0) return null;
    return formatCaseVerdictCopy(
      { verdict: active.verdict, headline: active.headline, nextAction: active.nextAction, findings: active.findings, canDraft: active.draft !== null },
      language,
    );
  }, [state.candidates.length, active, language]);
  const issuer = factOf(billDoc, 'issuer');
  const billAmount = factOf(billDoc, 'amount');
  const billRef = factOf(billDoc, 'payment_reference');
  const dueDate = factOf(billDoc, 'due_date');
  const anyFixture = Boolean(billDoc?.origin.mode === 'fixture' || state.candidates.some((c) => c.slot.document?.origin.mode === 'fixture'));
  const hasB = state.candidates.some((c) => c.candidateId === 'cand-b');
  const showWithdrawn = withdrawn !== null && active.draft === null && active.approval === null;

  return (
    <div className="triage enter" data-verdict={active.verdict} data-revision={state.revision}>
      <div className="triage-screen-only">
        <div className="triage-toolbar">
          {onBackToNotice ? (
            <button type="button" className="back-link" onClick={onBackToNotice}>
              <ArrowLeftIcon size={15} /> {ui.back}
            </button>
          ) : <span />}
          <div className="triage-toolbar-right">
            {anyFixture ? <span className="badge">Sample playback · offline</span> : billDoc ? <span className="badge badge--info">Live reading</span> : null}
            <LanguageSwitch language={language} pending={null} label={ui.lang} onSelect={(l) => setLanguage(l as CaseCopyLanguage)} />
          </div>
        </div>

        <header className="triage-head" lang={language}>
          <h1 ref={headingRef} className="triage-title" data-view-heading tabIndex={-1}>
            {verdictCopy?.headline ?? ui.empty}
          </h1>
          <p className="triage-next">{verdictCopy?.nextAction ?? ui.emptyNext}</p>
        </header>

        <div className="sr-only" role="status" aria-live="polite">{announcement}</div>

        <section className="notice-bar" aria-label={ui.notice}>
          <span className="notice-bar-label">{ui.notice}</span>
          {billDoc ? (
            <span className="notice-bar-facts">
              <span>{issuer?.rawValue ?? billDoc.sourceLabel}</span>
              {billAmount ? <span className="mono">{billAmount.rawValue}</span> : null}
              {billRef ? <span><span className="notice-bar-k">{ui.refLabel}</span> <span className="mono hl-ink">{billRef.rawValue}</span></span> : null}
              {dueDate ? <span className="mono">{dueDate.rawValue}</span> : null}
            </span>
          ) : state.bill.status === 'reading' ? (
            <span className="notice-bar-facts">{ui.reading} {state.bill.pending ? <LiveTimer startedAt={state.bill.pending.startedAt} /> : null}</span>
          ) : state.bill.error ? (
            <span className="notice-bar-facts">{state.bill.error.message}</span>
          ) : (
            <span className="notice-bar-facts"><strong>{ui.noNotice}.</strong> {ui.noNoticeBody}</span>
          )}
        </section>

        <section id="triage-receipts" className="stack-section" aria-labelledby="stack-title">
          <div className="stack-head">
            <h2 id="stack-title" className="stack-title" ref={stackTitleRef} tabIndex={-1}>
              {ui.receipts} <span className="stack-count mono">{state.candidates.length}/{CASE_MAX_RECEIPT_CANDIDATES}</span>
            </h2>
            {stackNote ? <p className="stack-note">{stackNote}</p> : null}
          </div>
          <ul className="rc-stack" aria-labelledby="stack-title">
            {state.candidates.map((c) => (
              <ReceiptCard
                key={`${c.candidateId}:${c.slot.generation}`}
                candidate={c}
                active={c.candidateId === state.activeCandidateId}
                language={language}
                livePhotoEnabled={livePhotoEnabled}
                onSelect={() => dispatch({ type: 'SELECT_CANDIDATE', candidateId: c.candidateId })}
                onRemove={() => removeCandidate(c.candidateId)}
                onReplace={(file) => replaceWithFile(c.candidateId, file)}
              />
            ))}
            {!livePhotoEnabled && state.candidates.length === 0 ? (
              <li className="rc rc--add">
                <button type="button" className="rc-drop rc-drop--sample" onClick={loadSampleStack}>
                  <span className="rc-sample-stack" aria-hidden="true">
                    {['B', 'C', 'D', 'E'].map((id) => (
                      <span key={id}>{id}</span>
                    ))}
                  </span>
                  <span className="rc-drop-title">{ui.sampleAdd}</span>
                  <span className="rc-drop-hint">{ui.sampleHint}</span>
                </button>
              </li>
            ) : null}
            {livePhotoEnabled && state.candidates.length < CASE_MAX_RECEIPT_CANDIDATES ? (
              <li className="rc rc--add">
                <label className="rc-drop">
                  <UploadIcon size={20} />
                  <span className="rc-drop-title">{ui.add}</span>
                  <span className="rc-drop-hint">{ui.addHint}</span>
                  <input
                    ref={addRef}
                    type="file"
                    accept="image/*"
                    multiple
                    className="sr-only"
                    disabled={!billDoc && state.bill.status !== 'reading'}
                    onChange={(e) => {
                      const files = Array.from(e.target.files ?? []);
                      e.target.value = '';
                      if (files.length) addFiles(files);
                    }}
                  />
                </label>
              </li>
            ) : null}
          </ul>
          {state.lastError ? <p className="inline-note" data-tone="warning"><AlertTriangleIcon size={14} /> {state.lastError.message}</p> : null}
          <Ledger telemetry={state.batchTelemetry} candidates={state.candidates} language={language} />
        </section>

        {receiptDoc || billDoc ? (
          <div ref={compareRef} className="triage-compare">
            <CaseEvidenceCompare
              bill={billDoc}
              receipt={receiptDoc}
              findings={active.findings}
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

      <section id="triage-reply" className="triage-reply" aria-label="Reply">
        {showWithdrawn ? (
          <p key={withdrawn.revision} className="withdrawn" role="note">
            <span className="withdrawn-title">{ui.withdrawn}</span>
            <span className="withdrawn-body">{withdrawn.text}</span>
          </p>
        ) : null}
        <ResponseReview
          state={active}
          onSelectFact={handleSelectFact}
          onToggleOptionalClause={onToggleClause}
          onApproveDraft={() => {
            const next = dispatch({ type: 'APPROVE_DRAFT', approvedAt: new Date().toISOString() });
            if (next.activeCase.approval) {
              setWithdrawn(null);
              setAnnouncement('Draft approved for export. Copy and print are now enabled.');
            }
          }}
          onRevokeApproval={() => dispatch({ type: 'REVOKE_APPROVAL' })}
          onCopyDraft={onCopy}
          onPrintDraft={onPrint}
        />
      </section>

      <div className="triage-screen-only">
        <details className="demo-kit">
          <summary>
            <span>{ui.demo}</span>
            <ChevronDownIcon size={16} className="chev" />
          </summary>
          <div className="demo-kit-body">
            <p className="subtle">{ui.demoHint}</p>
            <div className="actions">
              <button type="button" className="btn btn--secondary btn--sm" onClick={loadSampleStack}>{ui.loadStack}</button>
              <button type="button" className="btn btn--secondary btn--sm" disabled={!hasB} onClick={() => swapReceipt('C')}>{ui.swap}</button>
              <button type="button" className="btn btn--secondary btn--sm" disabled={!hasB} onClick={() => swapReceipt('B')}>{ui.restore}</button>
            </div>
            <details className="case-paper-lab">
              <summary>
                <span>Paper Lab: generate test sheets with your own numbers</span>
                <ChevronDownIcon size={16} className="chev" />
              </summary>
              <div className="case-paper-lab-body">
                <PaperLab
                  livePhotoEnabled={livePhotoEnabled}
                  receiptOnly
                  onSubmitPhoto={(role, file) => {
                    if (role === 'receipt') addFiles([file instanceof File ? file : new File([file], 'Paper Lab receipt.png', { type: 'image/png' })]);
                  }}
                />
              </div>
            </details>
          </div>
        </details>

        {active.draft ? null : (
          <footer className="triage-bottom-line" aria-label="Important reminder">
            <p>{verdictCopy?.bottomLine ?? 'Only the issuer can confirm your balance.'}</p>
          </footer>
        )}
      </div>
    </div>
  );
}
