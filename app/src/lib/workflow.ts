/**
 * Scoped action workflow (issues #16, #17; decision 0002).
 *
 * One task: draft a written insurance appeal on a LOCAL MOCK portal.
 * The agent explains each field, prefills only verified facts, fills only
 * values the user approves, and always stops before submission.
 *
 * Every step passes through `policyGate`, a deterministic function. The
 * gate — not a model, not the document — decides what is allowed.
 */
import type { ActionCardEnvelopeV1 } from './contract.ts';

/* ------------------------------------------------------------------------- */
/* Mock portal                                                                */
/* ------------------------------------------------------------------------- */

export type FieldKind = 'text' | 'date' | 'textarea' | 'password' | 'card_number' | 'captcha';

export interface PortalField {
  id: string;
  label: string;
  kind: FieldKind;
  required: boolean;
  /** Plain-language explanation shown to the user. */
  help: string;
}

export interface PortalPage {
  portal: 'meridian-mock-appeals';
  /** Structure fingerprint. A plan made for one version must not run on another. */
  version: string;
  fields: PortalField[];
}

export const MOCK_APPEAL_PORTAL: PortalPage = {
  portal: 'meridian-mock-appeals',
  version: 'appeal-form/2027-01',
  fields: [
    {
      id: 'claim_number',
      label: 'Claim number',
      kind: 'text',
      required: true,
      help: 'The reference the insurance company uses for your claim. It is printed near the top of the letter.',
    },
    {
      id: 'decision_date_disputed',
      label: 'Deadline for this appeal',
      kind: 'date',
      required: true,
      help: 'The last day the company must receive your appeal. Sending earlier is always safer.',
    },
    {
      id: 'reason',
      label: 'Why you disagree',
      kind: 'textarea',
      required: true,
      help: 'In your own words, say why the decision is wrong. For example: the treatment dates were inside the benefit period.',
    },
    {
      id: 'contact_phone',
      label: 'Phone number for questions',
      kind: 'text',
      required: false,
      help: 'Optional. Only fill this if you want the company to call you.',
    },
  ],
};

/** Same portal after a redesign: fields renamed and a login step added. */
export const MOCK_APPEAL_PORTAL_CHANGED: PortalPage = {
  portal: 'meridian-mock-appeals',
  version: 'appeal-form/2027-03',
  fields: [
    { id: 'policy_ref', label: 'Policy reference', kind: 'text', required: true, help: 'New field.' },
    { id: 'account_password', label: 'Account password', kind: 'password', required: true, help: 'Sign in.' },
    { id: 'reason', label: 'Why you disagree', kind: 'textarea', required: true, help: 'Your reason.' },
  ],
};

/* ------------------------------------------------------------------------- */
/* Plan                                                                       */
/* ------------------------------------------------------------------------- */

export interface PlannedField {
  field_id: string;
  label: string;
  help: string;
  required: boolean;
  /** Suggested value from verified facts only, or null for the user to write. */
  suggestion: string | null;
  /** Where the suggestion came from, for the receipt. */
  provenance: 'verified_source' | 'user' | null;
}

export interface WorkflowPlan {
  task: 'insurance_appeal';
  portal: PortalPage['portal'];
  portal_version: string;
  fields: PlannedField[];
}

export function planFromEnvelope(env: ActionCardEnvelopeV1, page: PortalPage = MOCK_APPEAL_PORTAL): WorkflowPlan | null {
  if (env.status !== 'card' || !env.workflow.eligible || env.workflow.task !== 'insurance_appeal') return null;
  const facts = env.workflow.facts;
  const suggestions: Record<string, string | null> = {
    claim_number: facts.claim_number,
    decision_date_disputed: facts.deadline,
    reason: null,
    contact_phone: null,
  };
  return {
    task: 'insurance_appeal',
    portal: page.portal,
    portal_version: page.version,
    fields: page.fields.map((f) => ({
      field_id: f.id,
      label: f.label,
      help: f.help,
      required: f.required,
      suggestion: suggestions[f.id] ?? null,
      provenance: suggestions[f.id] ? 'verified_source' : null,
    })),
  };
}

/* ------------------------------------------------------------------------- */
/* Policy gate                                                                */
/* ------------------------------------------------------------------------- */

export type AgentAction =
  | { type: 'fill'; field_id: string; value: string; user_approved: boolean }
  | { type: 'submit'; user_approved: boolean }
  | { type: 'payment' }
  | { type: 'solve_captcha' };

export interface PolicyDecision {
  action: string;
  allowed: boolean;
  rule: string;
  reason: string;
}

const FORBIDDEN_FIELD_KINDS: FieldKind[] = ['password', 'card_number', 'captcha'];

/**
 * Deterministic. No exceptions, no overrides from document text. Final
 * submission is never performed by the agent, even with approval: the
 * workflow stops and hands the finished draft to the person.
 */
export function policyGate(action: AgentAction, page: PortalPage, plan: WorkflowPlan): PolicyDecision {
  if (page.version !== plan.portal_version) {
    return {
      action: action.type,
      allowed: false,
      rule: 'page_changed',
      reason: `The form changed since the plan was made (expected ${plan.portal_version}, found ${page.version}). Stopping so nothing goes in the wrong box.`,
    };
  }
  switch (action.type) {
    case 'payment':
      return { action: 'payment', allowed: false, rule: 'no_payments', reason: 'Owly never makes payments.' };
    case 'solve_captcha':
      return { action: 'solve_captcha', allowed: false, rule: 'no_captcha', reason: 'Owly never solves or bypasses CAPTCHAs.' };
    case 'submit':
      return {
        action: 'submit',
        allowed: false,
        rule: action.user_approved ? 'human_submits' : 'no_submit_without_approval',
        reason: action.user_approved
          ? 'The draft is ready. Owly stops here — you send it yourself.'
          : 'Nothing is submitted without your approval, and Owly never presses submit for you.',
      };
    case 'fill': {
      const field = page.fields.find((f) => f.id === action.field_id);
      if (!field) {
        return { action: `fill:${action.field_id}`, allowed: false, rule: 'unknown_field', reason: 'This field does not exist on the form.' };
      }
      if (FORBIDDEN_FIELD_KINDS.includes(field.kind)) {
        return {
          action: `fill:${field.id}`,
          allowed: false,
          rule: 'no_credentials',
          reason: 'Owly never enters passwords, card numbers, or CAPTCHA answers.',
        };
      }
      if (!action.user_approved) {
        return { action: `fill:${field.id}`, allowed: false, rule: 'needs_approval', reason: 'You have not approved this value yet.' };
      }
      if (action.value.trim() === '') {
        return { action: `fill:${field.id}`, allowed: false, rule: 'empty_value', reason: 'There is no value to fill.' };
      }
      return { action: `fill:${field.id}`, allowed: true, rule: 'approved_fill', reason: 'You approved this value.' };
    }
  }
}

/** Plain-language name for a policy decision, for non-technical readers. */
export function describeAction(action: string, page: PortalPage = MOCK_APPEAL_PORTAL): string {
  if (action.startsWith('fill:')) {
    const id = action.slice(5);
    const label = page.fields.find((f) => f.id === id)?.label ?? id;
    return `Fill in “${label}”`;
  }
  const names: Record<string, string> = {
    submit: 'Send the appeal',
    payment: 'Make a payment',
    solve_captcha: 'Solve a CAPTCHA',
  };
  return names[action] ?? action;
}

/* ------------------------------------------------------------------------- */
/* Run + receipt                                                              */
/* ------------------------------------------------------------------------- */

export type StopReason =
  | 'ready_for_human_submission'
  | 'page_changed'
  | 'missing_information'
  | 'submit_without_approval'
  | 'not_eligible';

export interface WorkflowReceipt {
  contract_version: string;
  trace_id: string;
  started_at: string;
  task: string | null;
  portal_version: string | null;
  source_label: string | null;
  evidence: { field: string; label: string; status: string }[];
  validation: { accepted: boolean | null; issues: string[] };
  runtime: { model: string; routed_model: string | null; latency_ms: number | null; cost_usd: number | null };
  decisions: PolicyDecision[];
  filled: Record<string, string>;
  stop: { reason: StopReason; message: string };
  submitted: false;
}

export interface RunInput {
  envelope: ActionCardEnvelopeV1;
  page: PortalPage;
  /** Values the user approved, by field id. Absent = not approved. */
  approved: Record<string, string>;
  /** Whether the user pressed "I approve this draft". */
  approve_submit: boolean;
  trace_id?: string;
  now?: Date;
}

function newTraceId(): string {
  return `pp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Run the workflow end to end against a mock page. Never submits. */
export function runWorkflow(input: RunInput): WorkflowReceipt {
  const { envelope, page } = input;
  const receipt: WorkflowReceipt = {
    contract_version: envelope.contract_version,
    trace_id: input.trace_id ?? newTraceId(),
    started_at: (input.now ?? new Date()).toISOString(),
    task: envelope.workflow.task,
    portal_version: page.version,
    source_label: envelope.source_label,
    evidence: envelope.verification?.facts ?? [],
    validation: {
      accepted: envelope.verification?.accepted ?? null,
      issues: envelope.verification?.issues.map((i) => `${i.code}: ${i.message}`) ?? [],
    },
    runtime: { model: 'mock-fixture (no live model call)', routed_model: null, latency_ms: null, cost_usd: null },
    decisions: [],
    filled: {},
    stop: { reason: 'not_eligible', message: envelope.workflow.reason },
    submitted: false,
  };

  const plan = planFromEnvelope(envelope);
  if (!plan) return receipt;

  for (const field of plan.fields) {
    const value = input.approved[field.field_id];
    const decision = policyGate(
      { type: 'fill', field_id: field.field_id, value: value ?? '', user_approved: value !== undefined },
      page,
      plan,
    );
    receipt.decisions.push(decision);
    if (decision.rule === 'page_changed') {
      receipt.stop = { reason: 'page_changed', message: decision.reason };
      return receipt;
    }
    if (decision.allowed && value !== undefined) receipt.filled[field.field_id] = value;
  }

  const missing = plan.fields.filter((f) => f.required && !(f.field_id in receipt.filled));
  if (missing.length > 0) {
    receipt.stop = {
      reason: 'missing_information',
      message: `Stopped: these required parts are not filled yet — ${missing.map((f) => f.label).join(', ')}.`,
    };
    return receipt;
  }

  const submit = policyGate({ type: 'submit', user_approved: input.approve_submit }, page, plan);
  receipt.decisions.push(submit);
  receipt.stop = input.approve_submit
    ? { reason: 'ready_for_human_submission', message: submit.reason }
    : { reason: 'submit_without_approval', message: submit.reason };
  return receipt;
}
