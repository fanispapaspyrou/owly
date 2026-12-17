/**
 * The photo path's show-or-refuse decision, as plain code so tests and live
 * evaluation use exactly what the UI does (ResultView).
 *
 * Refuse when: a hostile instruction was found, dates or amounts conflict,
 * the letter talks about an appeal but no appeal deadline was verified on the
 * exact printed line, or the model itself reported a blocker (failure_state).
 */
import type { ExtractionResult, FailureStateValue, VerifiedSpan } from './types.ts';
import { mentionsAppeal, verifyDemoDeadline, verifyPayByDeadline } from './verify.ts';

type CardResult = Extract<ExtractionResult, { kind: 'card' }>;

export type PhotoGate =
  | { show: true; deadline: VerifiedSpan | null; deadlineKind: 'appeal' | 'pay' | null }
  | {
      show: false;
      failure: Extract<FailureStateValue, 'needs_better_scan' | 'needs_human_review'>;
      message: string;
      reason: 'injection' | 'conflict' | 'appeal_deadline_unverified' | 'model_failure_state';
    };

export function photoGate(result: CardResult): PhotoGate {
  const appeal = verifyDemoDeadline(result.card, result.source);
  const needsAppealDate = mentionsAppeal(result.source.text);
  // A letter about an appeal must show its appeal date; a pay-by date never stands in for it.
  const pay = !appeal && !needsAppealDate ? verifyPayByDeadline(result.card, result.source) : null;
  const deadline = appeal ?? pay;
  const deadlineKind = appeal ? 'appeal' as const : pay ? 'pay' as const : null;
  const injection = Boolean(result.report?.injection.detected);
  const conflict = result.report?.failure_state === 'conflicting_information' ||
    result.card.failure_state === 'conflicting_information';
  const unsafe = injection || conflict;
  const missingDeadline = needsAppealDate && !appeal;
  if (!unsafe && !missingDeadline && result.card.failure_state === 'none') return { show: true, deadline, deadlineKind };

  const scan = !unsafe && (missingDeadline || result.card.failure_state === 'needs_better_scan');
  return {
    show: false,
    failure: scan ? 'needs_better_scan' : 'needs_human_review',
    message: scan && needsAppealDate ? 'Couldn’t confirm the appeal deadline from this photo.' :
      'Couldn’t confirm enough from this photo to show a card.',
    reason: injection ? 'injection' : conflict ? 'conflict' : missingDeadline ? 'appeal_deadline_unverified' : 'model_failure_state',
  };
}
