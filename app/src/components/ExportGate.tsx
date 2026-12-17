import { useId, useState } from 'react';
import type { ActionCard, SourceDocument, VerificationReport } from '../lib/types';
import { formatDeadlineDate } from '../lib/verify';
import { URGENCY_COPY } from '../lib/urgency';
import { CheckIcon, CopyIcon, MessageIcon } from './icons';

/**
 * Export gate. Owly never sends anything by itself; a person approves
 * before any summary leaves the screen. Cards that failed a check export as a
 * review copy that carries the warnings.
 */
export function ExportGate({
  card,
  report,
  source,
}: {
  card: ActionCard;
  report: VerificationReport | undefined;
  source: SourceDocument;
}) {
  const [approved, setApproved] = useState(false);
  const [shown, setShown] = useState(false);
  const [copied, setCopied] = useState(false);
  const id = useId();

  const blocked = report ? !report.accepted : false;
  const text = buildExportText(card, source, report);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <section className="panel" aria-labelledby={`${id}-h`}>
      <header className="panel-head">
        <h2 id={`${id}-h`} className="panel-title">
          <MessageIcon /> Share with someone who can help
        </h2>
      </header>
      <div className="panel-body stack">
        <p className="muted">
          Copy a plain-text summary for a relative, caseworker, or helpline. Owly never sends
          anything by itself.
          {blocked ? ' Because the checks found problems, the summary includes those warnings.' : ''}
        </p>
        <label className="checkbox" htmlFor={`${id}-ok`}>
          <input
            id={`${id}-ok`}
            type="checkbox"
            checked={approved}
            onChange={(e) => {
              setApproved(e.target.checked);
              if (!e.target.checked) setShown(false);
            }}
          />
          I’ve read this card and want to share a summary of it.
        </label>
        <div className="actions">
          <button type="button" className="btn btn--secondary" disabled={!approved} onClick={() => setShown(true)}>
            Prepare summary
          </button>
        </div>
        {shown ? (
          <div className="field enter">
            <label htmlFor={`${id}-text`} className="label">
              Summary to share
            </label>
            <textarea id={`${id}-text`} readOnly value={text} className="textarea textarea--mono" rows={12} />
            <div className="actions">
              <button type="button" className="btn btn--primary" onClick={() => void copy()}>
                {copied ? <CheckIcon /> : <CopyIcon />} {copied ? 'Copied' : 'Copy text'}
              </button>
              <span className="sr-only" aria-live="polite">
                {copied ? 'Summary copied to the clipboard.' : ''}
              </span>
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}

function buildExportText(card: ActionCard, source: SourceDocument, report: VerificationReport | undefined): string {
  const lines = [
    'Owly — review copy',
    `Document: ${card.document_type ?? 'unknown'}`,
    `Urgency: ${URGENCY_COPY[card.urgency].label}`,
    '',
    card.summary_plain_language,
    '',
    `Deadline: ${formatDeadlineDate(card.deadline.date) ?? 'not confirmed'}`,
    ...card.amounts.map((a) => `${a.label}: ${a.value ?? 'not stated'}`),
    `From: ${card.sender.name ?? 'not identified'}`,
    '',
    'What to do:',
    ...(card.required_actions.length > 0
      ? card.required_actions.map((a, i) => `${i + 1}. ${a.text}`)
      : ['No action listed.']),
    '',
    ...(card.things_not_to_do.length > 0 ? ['Do not:', ...card.things_not_to_do.map((t) => `- ${t}`), ''] : []),
    ...(card.consequence_if_ignored ? [`If you do nothing: ${card.consequence_if_ignored}`, ''] : []),
    ...(card.uncertainties.length > 0
      ? ['Not confirmed:', ...card.uncertainties.map((u) => `- ${u.text} ${u.suggestion}`), '']
      : []),
    ...(report && !report.accepted
      ? ['Checker warnings:', ...report.issues.map((i) => `- ${i.field}: ${i.message}`), '']
      : []),
    `Source: ${source.label}`,
    '',
    'This summary was checked against the original text, but it is not legal or financial advice. A person should confirm anything important.',
  ];
  return lines.join('\n');
}
