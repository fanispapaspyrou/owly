import { useId, useMemo, useState } from 'react';
import type { ActionCardEnvelopeV1 } from '../lib/contract';
import type { WorkflowReceipt } from '../lib/workflow';
import { MOCK_APPEAL_PORTAL, planFromEnvelope, runWorkflow, describeAction } from '../lib/workflow';
import {
  ArrowRightIcon,
  CheckCircleIcon,
  ChevronDownIcon,
  LockIcon,
  PenIcon,
  HighlighterIcon,
  ShieldAlertIcon,
  ShieldCheckIcon,
  XCircleIcon,
} from './icons';

/**
 * Guided appeal draft on a local mock portal (issues #16, #17).
 * The card stays on screen the whole time. Every value needs the person's
 * approval; the workflow always stops before anything is sent.
 */
export function WorkflowPanel({ envelope }: { envelope: ActionCardEnvelopeV1 }) {
  const id = useId();
  const plan = useMemo(() => planFromEnvelope(envelope), [envelope]);
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<Record<string, string>>({});
  const [approvedFields, setApprovedFields] = useState<Record<string, boolean>>({});
  const [approveDraft, setApproveDraft] = useState(false);
  const [receipt, setReceipt] = useState<WorkflowReceipt | null>(null);

  if (!envelope.workflow.eligible || !plan) {
    return (
      <section className="panel" aria-labelledby={`${id}-h`}>
        <header className="panel-head">
          <h2 id={`${id}-h`} className="panel-title">
            <PenIcon /> Next step
          </h2>
          <span className="badge">Not available for this letter</span>
        </header>
        <p className="panel-body muted">{envelope.workflow.reason}</p>
      </section>
    );
  }

  function start() {
    const initial: Record<string, string> = {};
    for (const f of plan!.fields) initial[f.field_id] = f.suggestion ?? '';
    setValues(initial);
    setApprovedFields({});
    setApproveDraft(false);
    setReceipt(null);
    setOpen(true);
  }

  function review() {
    const approved: Record<string, string> = {};
    for (const f of plan!.fields) {
      if (approvedFields[f.field_id] && values[f.field_id]?.trim()) approved[f.field_id] = values[f.field_id];
    }
    setReceipt(runWorkflow({ envelope, page: MOCK_APPEAL_PORTAL, approved, approve_submit: approveDraft }));
  }

  const ready = receipt?.stop.reason === 'ready_for_human_submission';

  return (
    <section className="panel" aria-labelledby={`${id}-h`}>
      <header className="panel-head">
        <h2 id={`${id}-h`} className="panel-title">
          <PenIcon /> Next step: draft your appeal
        </h2>
        <span className="badge">
          <LockIcon size={12} /> Practice form
        </span>
      </header>

      <div className="panel-body stack">
        <p className="muted">{envelope.workflow.reason}</p>
        <p className="note">
          This fills a practice form, not the insurer’s real website. Owly never signs in, pays, or
          presses submit — you approve every value, and it stops before sending.
        </p>

        {!open ? (
          <div className="actions">
            <button type="button" className="btn btn--primary" onClick={start}>
              Start guided draft <ArrowRightIcon />
            </button>
          </div>
        ) : (
          <form
            className="stack enter"
            onSubmit={(e) => {
              e.preventDefault();
              review();
            }}
          >
            {plan.fields.map((f) => {
              const inputId = `${id}-${f.field_id}`;
              return (
                <div key={f.field_id} className="field wf-field">
                  <label htmlFor={inputId} className="label">
                    {f.label} <span className="subtle">{f.required ? '' : '(optional)'}</span>
                  </label>
                  {f.field_id === 'reason' ? (
                    <textarea
                      id={inputId}
                      className="textarea"
                      aria-describedby={`${inputId}-help`}
                      value={values[f.field_id] ?? ''}
                      onChange={(e) => setValues((v) => ({ ...v, [f.field_id]: e.target.value }))}
                    />
                  ) : (
                    <input
                      id={inputId}
                      type="text"
                      className="input"
                      aria-describedby={`${inputId}-help`}
                      value={values[f.field_id] ?? ''}
                      onChange={(e) => setValues((v) => ({ ...v, [f.field_id]: e.target.value }))}
                    />
                  )}
                  <p className="help" id={`${inputId}-help`}>
                    {f.help}
                    {f.provenance === 'verified_source' ? (
                      <>
                        {' '}
                        <span className="badge badge--success" style={{ verticalAlign: 'middle' }}>
                          <HighlighterIcon size={11} /> From a verified line in your letter
                        </span>
                      </>
                    ) : null}
                  </p>
                  <label className="checkbox checkbox--sm">
                    <input
                      type="checkbox"
                      checked={approvedFields[f.field_id] ?? false}
                      onChange={(e) => setApprovedFields((a) => ({ ...a, [f.field_id]: e.target.checked }))}
                    />
                    I approve this value for “{f.label}”
                  </label>
                </div>
              );
            })}

            <div className="callout">
              <ShieldCheckIcon className="callout-icon" size={18} />
              <label className="checkbox">
                <input type="checkbox" checked={approveDraft} onChange={(e) => setApproveDraft(e.target.checked)} />
                <span>
                  <strong>I have read the whole draft and approve it.</strong>
                  <span className="subtle" style={{ display: 'block' }}>
                    Owly will still stop before anything is sent. You submit it yourself.
                  </span>
                </span>
              </label>
            </div>

            <div className="actions">
              <button type="submit" className="btn btn--primary">
                Check my draft
              </button>
              <button type="button" className="btn btn--ghost" onClick={() => setOpen(false)}>
                Cancel
              </button>
            </div>
          </form>
        )}

        {receipt ? (
          <div role="status" aria-live="polite" className="stack enter">
            <div className={`callout ${ready ? 'callout--success' : 'callout--warning'}`}>
              {ready ? (
                <CheckCircleIcon className="callout-icon" size={18} />
              ) : (
                <ShieldAlertIcon className="callout-icon" size={18} />
              )}
              <div>
                <h3 className="callout-title">
                  {ready ? 'Your draft is ready — Owly stops here' : 'Stopped safely'}
                </h3>
                <p className="callout-body">{receipt.stop.message}</p>
              </div>
            </div>
            <details className="panel checks">
              <summary>
                <span className="panel-title">Receipt</span>
                <span className="actions">
                  <span className="subtle">Trace {receipt.trace_id}</span>
                  <ChevronDownIcon className="chev" />
                </span>
              </summary>
              <div className="checks-body">
                <ul className="check-list">
                  {receipt.decisions.map((d, i) => (
                    <li key={`${d.action}-${i}`}>
                      {d.allowed ? (
                        <CheckCircleIcon className="check-ok" size={14} />
                      ) : (
                        <XCircleIcon className="check-bad" size={14} />
                      )}
                      <span>
                        <strong>{d.allowed ? 'Done' : 'Not done'}</strong> · {describeAction(d.action)} — {d.reason}
                      </span>
                    </li>
                  ))}
                  <li>
                    <LockIcon className="check-ok" size={14} />
                    <span>
                      <strong>Submitted:</strong> no
                    </span>
                  </li>
                </ul>
              </div>
            </details>
          </div>
        ) : null}
      </div>
    </section>
  );
}
