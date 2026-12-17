/**
 * Action card contract v1 — the frozen integration boundary (issue #15,
 * decision 0002).
 *
 * Producers: extraction (model or mock) + deterministic validation.
 * Consumers: the frontend card, the export gate, and the action workflow.
 *
 * Rules:
 * - `contract_version` is bumped on any breaking change.
 * - `unknown` / null is always representable; producers never invent values.
 * - `workflow` eligibility is computed by deterministic code here, never by a
 *   model. A refused or rejected document can never enter the workflow.
 */
import type {
  ActionCard,
  ExtractionResult,
  FailureStateValue,
  SourceDocument,
  VerificationReport,
} from './types.ts';
import { findEvidence } from './verify.ts';

export const CONTRACT_VERSION = 'plainpaper.action-card/v1' as const;

export type WorkflowTask = 'insurance_appeal';

export interface WorkflowEligibility {
  eligible: boolean;
  task: WorkflowTask | null;
  /** Plain-language reason, shown to the user when not eligible. */
  reason: string;
  /** Verified facts the workflow may prefill. Each one is a verbatim source excerpt. */
  facts: {
    claim_number: string | null;
    deadline: string | null;
    sender: string | null;
    amount: string | null;
  };
}

export interface ActionCardEnvelopeV1 {
  contract_version: typeof CONTRACT_VERSION;
  status: 'card' | 'refusal';
  source_label: string | null;
  card: ActionCard | null;
  refusal: {
    failure_state: FailureStateValue;
    message: string;
    recovery: string[];
  } | null;
  verification: VerificationReport | null;
  workflow: WorkflowEligibility;
}

const NOT_ELIGIBLE = (reason: string): WorkflowEligibility => ({
  eligible: false,
  task: null,
  reason,
  facts: { claim_number: null, deadline: null, sender: null, amount: null },
});

/** Claim number, only if it appears verbatim in the source. */
export function findClaimNumber(source: SourceDocument): string | null {
  const m = source.text.match(/Claim No\.\s*([A-Z]{2}-\d{4}-\d{4,})/);
  return m ? m[1] : null;
}

/**
 * Deterministic eligibility. One supported task in v1: an insurance claim
 * appeal. Everything else stays card-only.
 */
export function workflowEligibility(
  card: ActionCard,
  source: SourceDocument,
  report: VerificationReport | undefined,
): WorkflowEligibility {
  if (!report) return NOT_ELIGIBLE('The card has not been through the checker yet.');
  if (report.injection.detected) {
    return NOT_ELIGIBLE(
      'This letter contains text that tries to instruct the software. Guided steps are switched off; ask a person to check it.',
    );
  }
  if (!report.accepted) {
    return NOT_ELIGIBLE('Some facts on this card could not be verified, so guided steps are switched off.');
  }
  const isAppeal = /appeal/i.test(source.text) && /claim/i.test(source.text);
  if (!isAppeal) {
    return NOT_ELIGIBLE('Guided steps exist only for insurance claim appeals in this version.');
  }
  if (card.urgency === 'file_only') {
    return NOT_ELIGIBLE('This letter needs no action.');
  }
  const claim = findClaimNumber(source);
  const deadline = findEvidence(source, card.deadline.evidence);
  const sender = findEvidence(source, card.sender.evidence);
  const amount = card.amounts[0] ? findEvidence(source, card.amounts[0].evidence) : null;
  return {
    eligible: true,
    task: 'insurance_appeal',
    reason: 'This letter allows a written appeal. Owly can help you draft it and will stop before anything is sent.',
    facts: {
      claim_number: claim,
      deadline: deadline.kind === 'verified' ? card.deadline.date : null,
      sender: sender.kind === 'verified' ? card.sender.name : null,
      amount: amount && amount.kind === 'verified' ? card.amounts[0].value : null,
    },
  };
}

/** Wrap any pipeline result in the v1 envelope. */
export function toEnvelope(result: ExtractionResult): ActionCardEnvelopeV1 {
  if (result.kind === 'failure') {
    return {
      contract_version: CONTRACT_VERSION,
      status: 'refusal',
      source_label: result.source?.label ?? null,
      card: null,
      refusal: { failure_state: result.failure, message: result.message, recovery: result.recovery },
      verification: null,
      workflow: NOT_ELIGIBLE('Owly could not read this letter reliably, so there is nothing safe to act on.'),
    };
  }
  return {
    contract_version: CONTRACT_VERSION,
    status: 'card',
    source_label: result.source.label,
    card: result.card,
    refusal: null,
    verification: result.report ?? null,
    workflow: workflowEligibility(result.card, result.source, result.report),
  };
}

/** Shape check for an envelope received across the boundary. */
export function validateEnvelope(raw: unknown): string[] {
  const errors: string[] = [];
  if (typeof raw !== 'object' || raw === null) return ['envelope must be an object'];
  const e = raw as Record<string, unknown>;
  if (e.contract_version !== CONTRACT_VERSION) errors.push(`contract_version must be ${CONTRACT_VERSION}`);
  if (e.status !== 'card' && e.status !== 'refusal') errors.push('status must be card or refusal');
  if (e.status === 'card' && (typeof e.card !== 'object' || e.card === null)) errors.push('card status requires card');
  if (e.status === 'refusal' && (typeof e.refusal !== 'object' || e.refusal === null)) {
    errors.push('refusal status requires refusal');
  }
  if (e.status === 'refusal' && (e.workflow as WorkflowEligibility | undefined)?.eligible) {
    errors.push('a refusal can never be workflow-eligible');
  }
  const w = e.workflow as Record<string, unknown> | undefined;
  if (!w || typeof w.eligible !== 'boolean' || typeof w.reason !== 'string') {
    errors.push('workflow.eligible and workflow.reason are required');
  }
  return errors;
}
