import { useEffect, useMemo, useState } from 'react';
import type { ExtractionResult, Trap, VerifiedSpan } from '../lib/types';
import type { PhotoEvidence } from '../lib/photo';
import { findEvidence, resolveUniqueSpan, verifyDemoAmount } from '../lib/verify';
import { photoGate } from '../lib/photo-gate';
import { checkPrintedContact, compareDemoContact } from '../lib/contact-check';
import { JUDGE_DEMO_ISSUER_KEY } from '../lib/reference/judge-directory';
import { findClaimedIssuer } from '../lib/reference/public-directory';
import { detectTraps } from '../lib/traps';
import { toEnvelope } from '../lib/contract';
import { useCardTranslation } from '../lib/useCardTranslation';
import type { CardLanguage } from '../lib/card-translation';
import type { CardTranslationState } from '../lib/useCardTranslation';
import { UI_COPY, daysUntil, formatIsoDate } from '../lib/ui-copy';
import type { UiCopy } from '../lib/ui-copy';
import { ExportGate } from './ExportGate';
import { FailureView } from './FailureView';
import { Split, TrapList, checkedTraps, trapEvidence, useEvidenceSelection } from './result-shared';
import { SourceDocument, type EvidenceItem } from './SourceDocument';
import { VerificationStrip } from './VerificationStrip';
import { FactChip, LanguageSwitch, NextSteps, VerdictHead } from './VerdictParts';
import type { Tone } from './VerdictParts';
import { WorkflowPanel } from './WorkflowPanel';
import type { Icon } from './icons';
import {
  AlertOctagonIcon,
  AlertTriangleIcon,
  ArchiveIcon,
  ArrowRightIcon,
  ChevronDownIcon,
  ClockIcon,
  EyeIcon,
  HelpCircleIcon,
  ShieldAlertIcon,
  ShieldCheckIcon,
} from './icons';


type CardResult = Extract<ExtractionResult, { kind: 'card' }>;
type Refusal = Extract<ExtractionResult, { kind: 'failure' }>;

interface ResultProps {
  result: ExtractionResult;
  photo?: PhotoEvidence;
  /** Set at confirmation, even if the server sends no displayable still. */
  photoStartedAt?: number;
  onRestart: () => void;
  onSample: () => void;
  /** Offered only when this notice can hand off to receipt triage. */
  onAlreadyPaid?: () => void;
}

/** "I already paid": the bridge from a vetted notice to receipt triage. */
function AlreadyPaid({ copy, onAlreadyPaid }: { copy: UiCopy; onAlreadyPaid?: () => void }) {
  if (!onAlreadyPaid) return null;
  return (
    <section className="paid-bridge" aria-labelledby="paid-bridge-title">
      <div className="paid-bridge-text">
        <h2 id="paid-bridge-title" className="paid-bridge-title">{copy.alreadyPaid.title}</h2>
        <p className="paid-bridge-body">{copy.alreadyPaid.body}</p>
      </div>
      <button type="button" className="btn btn--primary btn--lg" onClick={onAlreadyPaid}>
        {copy.alreadyPaid.cta} <ArrowRightIcon size={16} />
      </button>
    </section>
  );
}

export function ResultView({ result, photo, photoStartedAt, onRestart, onSample, onAlreadyPaid }: ResultProps) {
  const photoPath = photoStartedAt !== undefined;
  if (result.kind === 'failure') {
    const offer = result.readingFailed || (result.origin?.mode !== 'fixture' &&
      result.failure === 'needs_human_review' && result.source === null);
    return (
      <FailureView failure={result} photoPath={photoPath} photo={photo} traps={checkedTraps(result.source, result.traps)}
        onRestart={onRestart} onSample={offer ? onSample : undefined} />
    );
  }
  if (!photoPath) return <TextResult result={result} onRestart={onRestart} onAlreadyPaid={onAlreadyPaid} />;

  const gate = photoGate(result);
  if (!gate.show) {
    if (gate.reason === 'injection' || gate.reason === 'conflict') {
      return <BlockedResult result={result} photo={photo} onRestart={onRestart} />;
    }
    const refusal: Refusal = {
      kind: 'failure',
      failure: gate.failure,
      origin: result.origin,
      source: result.source,
      message: gate.message,
      recovery: ['If you can’t make out the important lines, ask a person to read the original with you.'],
      verificationTelemetry: result.verificationTelemetry,
    };
    return <FailureView failure={refusal} photoPath photo={photo} traps={checkedTraps(result.source, result.traps)} onRestart={onRestart} />;
  }
  return <PhotoResult result={result} photo={photo} deadline={gate.deadline} deadlineKind={gate.deadlineKind} startedAt={photoStartedAt} onRestart={onRestart} onAlreadyPaid={onAlreadyPaid} />;
}

/** Photo cards never render model prose, so none of it is sent for translation. */
const PHOTO_SHELL = {
  document_type: null, summary_plain_language: 'Photo card.', consequence_if_ignored: null,
  required_actions: [], things_not_to_do: [], warning_signs: [], questions_for_a_human: [], uncertainties: [],
} satisfies Partial<CardResult['card']>;

/**
 * Photo screens render fixed copy (already in ES/EL in ui-copy.ts). With no
 * traps the language flips at once and no model call is made. With traps, the
 * trap text is the only thing translated, and the card switches language only
 * when it is ready, so it is never half-translated; on failure it stays put.
 */
function usePhotoTranslation(card: CardResult['card'], traps: Trap[]): CardTranslationState {
  const shell = useMemo(() => ({ ...card, ...PHOTO_SHELL }), [card]);
  const t = useCardTranslation(shell, traps);
  const [language, setLanguage] = useState<CardLanguage>(t.language);
  if (traps.length > 0) return t;
  return { language, view: t.view, pending: null, error: null, select: setLanguage };
}

function Switcher({ t, copy }: { t: CardTranslationState; copy: UiCopy }) {
  return <LanguageSwitch language={t.language} pending={t.pending} label={copy.switcherLabel} onSelect={t.select} />;
}

function TranslationNote({ t }: { t: CardTranslationState }) {
  if (t.error) return <p className="inline-note" data-tone="warning"><AlertTriangleIcon size={14} /> {t.error}</p>;
  if (t.pending) return <p className="inline-note" aria-hidden="true">{UI_COPY[t.pending].translating}</p>;
  return null;
}

const URGENCY_ICON: Record<string, { tone: Tone; Icon: Icon }> = {
  act_now: { tone: 'danger', Icon: AlertOctagonIcon },
  act_soon: { tone: 'warning', Icon: ClockIcon },
  review: { tone: 'neutral', Icon: EyeIcon },
  file_only: { tone: 'neutral', Icon: ArchiveIcon },
  unknown: { tone: 'neutral', Icon: HelpCircleIcon },
};

/** Which warning headline a set of traps earns. Fixed copy only. */
export function trapVerdict(traps: Trap[], injectionDetected: boolean) {
  const injection = injectionDetected || traps.some((x) => x.kind === 'prompt_injection');
  const payment = traps.some((x) => x.kind === 'contact_mismatch' || x.kind === 'iban_invalid' || x.kind === 'iban_country_mismatch');
  const conflict = traps.some((x) => x.kind === 'amount_conflict' || x.kind === 'deadline_conflict');
  return { injection, payment, conflict, blocked: injection || traps.some((x) => x.severity === 'high') };
}

function blockedHead(v: ReturnType<typeof trapVerdict>, copy: UiCopy) {
  const contradiction = v.conflict && !v.injection && !v.payment;
  return {
    title: contradiction ? copy.conflictTitle : copy.blockedTitle,
    sub: v.injection ? copy.blockedInjectionSub : copy.blockedTrapSub,
    steps: contradiction ? copy.conflictSteps : copy.blockedSteps,
    pill: { tone: 'warning' as Tone, Icon: ShieldAlertIcon, label: contradiction ? copy.pill.conflict : copy.pill.blocked },
  };
}

/* Photo path: checked fields and fixed copy only ---------------------------- */

function PhotoResult({ result, photo, deadline, deadlineKind, startedAt, onRestart, onAlreadyPaid }: {
  result: CardResult; photo?: PhotoEvidence; deadline: VerifiedSpan | null; deadlineKind: 'appeal' | 'pay' | null;
  startedAt: number; onRestart: () => void; onAlreadyPaid?: () => void;
}) {
  const { card, source } = result;
  const traps = useMemo(() => checkedTraps(source, result.traps), [source, result.traps]);
  const t = usePhotoTranslation(card, traps);
  const copy = UI_COPY[t.language];
  const { contact, amounts, evidence } = useMemo(() => {
    // Re-anchor the typed proxy result and reject any disagreement between its
    // formatted/normalized number and the exact printed span.
    const checked = result.checkedContact;
    const span = checked && resolveUniqueSpan(source, checked.span.excerpt);
    const contact = checked && span && span.start === checked.span.start && span.end === checked.span.end &&
      span.excerpt === checked.display ? checkPrintedContact(source, span.excerpt, checked.normalized) ?? undefined : undefined;
    const amounts = card.amounts.map((amount, i) => ({
      id: `amount-${i}`, label: 'the amount due', span: verifyDemoAmount(amount, source),
    }));
    const evidence: EvidenceItem[] = [
      { id: 'deadline', label: 'the deadline', span: deadline },
      { id: 'contact', label: 'the printed phone number', span: contact?.span ?? null },
      ...amounts,
      ...trapEvidence(traps),
    ];
    return { contact, amounts, evidence };
  }, [source, result.checkedContact, deadline, card.amounts, traps]);
  const { activeId, onEvidence, announcement, reset } = useEvidenceSelection(evidence);
  const deadlinePassed = deadline && card.deadline.date &&
    new Date(`${card.deadline.date}T23:59:59.999`).getTime() < Date.now();
  const hasFact = evidence.some(({ span, tone }) => span !== null && tone !== 'trap');
  const [elapsed, setElapsed] = useState<number>();
  useEffect(() => {
    if (result.origin?.mode !== 'live') return;
    // All facts commit together. Wait through a paint opportunity instead of
    // reporting proxy/header latency.
    let next = 0;
    const frame = requestAnimationFrame(() => {
      next = requestAnimationFrame(() => setElapsed(performance.now() - startedAt));
    });
    return () => { cancelAnimationFrame(frame); cancelAnimationFrame(next); };
  }, [result.origin?.mode, startedAt]);

  const date = deadline ? formatIsoDate(card.deadline.date, t.language) : null;
  const days = deadline && card.deadline.date ? daysUntil(card.deadline.date) : null;
  // Compare with the fictional reference only when the letter claims to be from that issuer;
  // any other letter's number is shown without a match/mismatch verdict.
  // Tolerate OCR splitting or spacing the letterhead ("MAPLE HARBOR" / "HEALTH PLAN").
  const letterhead = source.text.split(/\r?\n/).filter((l) => l.trim()).slice(0, 3).join(' ');
  const claimsDemoIssuer = findClaimedIssuer(source.text)?.entry.key === JUDGE_DEMO_ISSUER_KEY ||
    /(?<![\p{L}])maple\s+harbor(?![\p{L}])/iu.test(letterhead);
  const comparison = compareDemoContact(contact, claimsDemoIssuer ? JUDGE_DEMO_ISSUER_KEY : undefined);
  const phoneTrap = traps.some((x) => x.kind === 'contact_mismatch');
  const warned = traps.length > 0;

  // Do not render the model's summary, urgency, actions, labels, warnings or
  // report prose: they can repeat withheld values in arbitrary formats. The
  // photo card uses checked fields and fixed copy only.
  return (
    <Split
      kind="card"
      onRestart={onRestart}
      announcement={t.error ? `${announcement} ${t.error}`.trim() : announcement}
      left={
        <article className="verdict" aria-labelledby="photo-result-title" data-contact-status={comparison.status}>
          <VerdictHead
            id="photo-result-title"
            title={phoneTrap ? copy.phoneTrapTitle : warned ? copy.payCheckTitle : deadlineKind === 'pay' && date ? copy.payTitle(date) : copy.photoTitle(date)}
            sub={copy.photoSub}
            pill={warned ? { tone: 'warning', Icon: ShieldAlertIcon, label: copy.pill.warnings } : { tone: 'success', Icon: ShieldCheckIcon, label: copy.pill.checked }}
            switcher={<Switcher t={t} copy={copy} />}
          />
          <TranslationNote t={t} />
          <ul className="facts">
            {deadline || card.deadline.date || card.deadline.evidence ? (
              <FactChip label={copy.facts.deadline} value={date} srTarget="the deadline" verified={!!deadline}
                meta={deadlinePassed ? copy.passed : days !== null ? copy.relative(days) : null}
                metaTone={deadlinePassed ? 'danger' : undefined}
                active={activeId === 'deadline'} onSelect={() => onEvidence('deadline')} copy={copy} />
            ) : null}
            {amounts.filter((a) => a.span).map((item) => (
              <FactChip key={item.id} label={copy.facts.amount} srTarget="the amount due" verified
                value={item.span!.excerpt.match(/\$\s*[\d,]+(?:\.\d{2})?/)?.[0] ?? item.span!.excerpt}
                active={activeId === item.id} onSelect={() => onEvidence(item.id)} copy={copy} />
            ))}
            {contact && !phoneTrap ? (
              <FactChip label={copy.facts.phone} value={contact.display} srTarget="the printed phone number" verified
                meta={comparison.status === 'match' ? copy.phone.match : comparison.status === 'mismatch' ? copy.phone.mismatch : null}
                metaTone={comparison.status === 'mismatch' ? 'danger' : comparison.status === 'match' ? 'success' : undefined}
                active={activeId === 'contact'} onSelect={() => onEvidence('contact')} copy={copy} />
            ) : null}
          </ul>
          <TrapList traps={traps} view={t.view.traps} activeId={activeId} onEvidence={onEvidence} copy={copy} />
          <NextSteps title={copy.nextTitle}
            steps={warned ? copy.blockedSteps : deadlinePassed ? copy.photoSteps.passed : deadline ? (deadlineKind === 'pay' ? copy.photoSteps.payOpen : copy.photoSteps.open) : copy.photoSteps.none} />
          {warned ? null : <AlreadyPaid copy={copy} onAlreadyPaid={onAlreadyPaid} />}
        </article>
      }
      right={<SourceDocument source={source} evidence={evidence} activeId={activeId} photo={photo} onReset={reset} />}
      strip={<VerificationStrip origin={result.origin} telemetry={result.verificationTelemetry} translation={t.view}
        elapsed={elapsed} hasFact={hasFact} warnings={traps.length} photoPath
        factsFound={evidence.filter((e) => e.span !== null && e.tone !== 'trap').length} />}
    />
  );
}

/** Photo gate refused for hostile text or a conflict: show the traps on the photo, no facts. */
function BlockedResult({ result, photo, onRestart }: { result: CardResult; photo?: PhotoEvidence; onRestart: () => void }) {
  const { card, source } = result;
  const traps = useMemo(() => {
    const checked = checkedTraps(source, result.traps);
    // Prompt injection first: it is the reason nothing else is trusted.
    return [...checked].sort((a, b) => Number(b.kind === 'prompt_injection') - Number(a.kind === 'prompt_injection'));
  }, [source, result.traps]);
  const t = usePhotoTranslation(card, traps);
  const copy = UI_COPY[t.language];
  const evidence = useMemo(() => trapEvidence(traps), [traps]);
  const { activeId, onEvidence, announcement, reset } = useEvidenceSelection(evidence);
  const head = blockedHead(trapVerdict(traps, Boolean(result.report?.injection.detected)), copy);
  return (
    <Split
      kind="blocked"
      finalCard={false}
      onRestart={onRestart}
      announcement={t.error ? `${announcement} ${t.error}`.trim() : announcement}
      left={
        <article className="verdict" aria-labelledby="blocked-title" data-blocked>
          <VerdictHead
            id="blocked-title"
            title={head.title}
            sub={head.sub}
            pill={head.pill}
            switcher={<Switcher t={t} copy={copy} />}
          />
          <TranslationNote t={t} />
          <TrapList traps={traps} view={t.view.traps} activeId={activeId} onEvidence={onEvidence} copy={copy} />
          <NextSteps title={copy.nextTitle} steps={head.steps} />
        </article>
      }
      right={<SourceDocument source={source} evidence={evidence} activeId={activeId} photo={photo} onReset={reset}
        flaggedLines={result.report?.injection.matches.map((m) => m.line)} />}
      strip={<VerificationStrip origin={result.origin} telemetry={result.verificationTelemetry} translation={t.view} warnings={traps.length} photoPath />}
    />
  );
}

/* Text path: the full verified card ---------------------------------------- */

function TextResult({ result, onRestart, onAlreadyPaid }: { result: CardResult; onRestart: () => void; onAlreadyPaid?: () => void }) {
  const { card, report, source } = result;
  const traps = useMemo(() => checkedTraps(source,
    // Samples carry no server scan; run the same deterministic trap code locally.
    result.traps ?? (result.origin?.mode === 'fixture' ? detectTraps(source).traps : undefined)), [source, result.traps, result.origin?.mode]);
  const t = useCardTranslation(card, traps);
  const copy = UI_COPY[t.language];
  const shown = t.view.card;

  const evidence: EvidenceItem[] = useMemo(() => [
    { id: 'deadline', label: 'the deadline', quote: card.deadline.evidence },
    ...card.amounts.map((a, i) => ({ id: `amount-${i}`, label: a.label.toLowerCase(), quote: a.evidence })),
    ...card.required_actions.map((r, i) => ({ id: `action-${i}`, label: `step ${i + 1}`, quote: r.evidence })),
    { id: 'sender', label: 'the sender', quote: card.sender.evidence },
  ].map(({ id, label, quote }) => {
    const status = findEvidence(source, quote);
    return { id, label, span: status.kind === 'verified' ? status.span : null };
  }).concat(trapEvidence(traps)), [card, source, traps]);
  const byId = new Map(evidence.map((e) => [e.id, e]));
  const { activeId, onEvidence, announcement, reset } = useEvidenceSelection(evidence);

  const urgency = URGENCY_ICON[card.urgency];
  const date = formatIsoDate(card.deadline.date, t.language);
  const days = card.deadline.date ? daysUntil(card.deadline.date) : null;
  const passed = days !== null && days < 0;
  const unverified = evidence.filter((e) => e.span === null && e.tone !== 'trap').length;
  const accepted = !report || report.accepted;
  const verdict = trapVerdict(traps, Boolean(report?.injection.detected));
  const head = verdict.blocked ? blockedHead(verdict, copy) : null;
  const trapList = <TrapList traps={traps} view={t.view.traps} activeId={activeId} onEvidence={onEvidence} copy={copy} />;
  const more = shown.things_not_to_do.length + shown.warning_signs.length + shown.questions_for_a_human.length +
    shown.uncertainties.length + (shown.consequence_if_ignored ? 1 : 0) + (report?.issues.length ?? 0) + unverified;

  return (
    <Split
      kind="card"
      onRestart={onRestart}
      announcement={t.error ? `${announcement} ${t.error}`.trim() : announcement}
      left={
        <article className="verdict" aria-labelledby="card-title">
          <VerdictHead
            id="card-title"
            title={head?.title ?? shown.document_type ?? 'An official letter'}
            sub={head?.sub ?? shown.summary_plain_language}
            pill={head?.pill ?? { ...urgency, label: copy.urgency[card.urgency] }}
            switcher={<Switcher t={t} copy={copy} />}
          />
          <TranslationNote t={t} />
          {!accepted && !head ? (
            <p className="inline-note" data-tone="warning"><AlertTriangleIcon size={14} /> {copy.personCheck}</p>
          ) : null}
          {head ? trapList : null}
          <ul className="facts">
            <FactChip label={card.urgency === 'file_only' ? copy.facts.date : copy.facts.deadline}
              value={date ?? (card.deadline.evidence ? null : copy.noDate)}
              verified={!!byId.get('deadline')?.span && !!date}
              meta={passed ? copy.passed : days !== null ? copy.relative(days) : null}
              metaTone={passed ? 'danger' : card.urgency === 'act_now' ? 'danger' : undefined}
              srTarget="the deadline" active={activeId === 'deadline'} onSelect={() => onEvidence('deadline')} copy={copy} />
            {card.amounts.map((amount, i) => (
              <FactChip key={i} label={amount.label} value={amount.value} srTarget={amount.label.toLowerCase()}
                verified={!!byId.get(`amount-${i}`)?.span && amount.value !== null}
                active={activeId === `amount-${i}`} onSelect={() => onEvidence(`amount-${i}`)} copy={copy} />
            ))}
            {card.sender.name ? (
              <FactChip label={copy.facts.from} value={card.sender.name} srTarget="the sender"
                verified={!!byId.get('sender')?.span}
                active={activeId === 'sender'} onSelect={() => onEvidence('sender')} copy={copy} />
            ) : null}
          </ul>
          {head ? null : trapList}
          <NextSteps title={copy.nextTitle} steps={head ? head.steps : shown.required_actions.map((a) => a.text)} />
          {head || !accepted ? null : <AlreadyPaid copy={copy} onAlreadyPaid={onAlreadyPaid} />}
          {more > 0 ? (
            <details className="more">
              <summary>{copy.more} <ChevronDownIcon size={14} className="more-chev" /></summary>
              <div className="more-body">
                {shown.things_not_to_do.length > 0 ? <MoreList title={copy.moreTitles.dont} items={shown.things_not_to_do} /> : null}
                {shown.consequence_if_ignored ? <MoreList title={copy.moreTitles.ifNothing} items={[shown.consequence_if_ignored]} /> : null}
                {shown.warning_signs.length > 0 ? <MoreList title={copy.moreTitles.signs} items={shown.warning_signs} /> : null}
                {shown.uncertainties.length > 0 || unverified > 0 ? (
                  <MoreList title={copy.moreTitles.unconfirmed} items={[
                    ...shown.uncertainties.map((u) => `${u.text} ${u.suggestion}`),
                    ...(unverified > 0 ? [`${unverified === 1 ? 'One fact' : `${unverified} facts`} couldn’t be found in the letter. Check against the paper copy.`] : []),
                  ]} />
                ) : null}
                {shown.questions_for_a_human.length > 0 ? <MoreList title={copy.moreTitles.ask} items={shown.questions_for_a_human} /> : null}
                {report && report.issues.length > 0 ? <MoreList title={copy.moreTitles.checks} items={report.issues.map((x) => x.message)} /> : null}
              </div>
            </details>
          ) : null}
          <div className="tools">
            <WorkflowPanel envelope={toEnvelope(result)} />
            <ExportGate card={card} report={report} source={source} />
          </div>
        </article>
      }
      right={<SourceDocument source={source} evidence={evidence} activeId={activeId} onReset={reset}
        flaggedLines={report?.injection.matches.map((m) => m.line)} />}
      strip={<VerificationStrip origin={result.origin} telemetry={result.verificationTelemetry} report={report} translation={t.view} warnings={traps.length} />}
    />
  );
}

function MoreList({ title, items }: { title: string; items: string[] }) {
  return (
    <section className="more-group">
      <h3 className="more-title">{title}</h3>
      <ul className="more-list">
        {items.map((x, i) => <li key={i}>{x}</li>)}
      </ul>
    </section>
  );
}
