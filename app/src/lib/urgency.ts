import type { Urgency } from './types';

/** Plain-language urgency copy. Shared by the card and the export summary. */
export const URGENCY_COPY: Record<Urgency, { label: string; sub: string }> = {
  act_now: {
    label: 'You need to act now',
    sub: 'There is a deadline in this letter with real consequences.',
  },
  act_soon: {
    label: 'You need to act soon',
    sub: 'There is a deadline coming up in this letter.',
  },
  review: {
    label: 'Read this and decide',
    sub: 'It needs your attention, but nothing here is due immediately.',
  },
  file_only: {
    label: 'No action needed — keep it for your records',
    sub: 'Nothing to pay and nothing to send.',
  },
  unknown: {
    label: 'I could not tell how urgent this is',
    sub: 'Check the letter yourself, or ask a person to read it with you.',
  },
};

/** Plain-language confidence copy. */
export const CONFIDENCE_COPY = {
  high: 'clear in the letter',
  medium: 'likely, but not certain',
  low: 'a guess from unclear text',
  unknown: 'not checked',
} as const;
