/**
 * React hook for the EN · ES · ΕΛ switcher (UI lands in Milestone 3).
 *
 * `view.card` / `view.traps` are what to display. Keep verifying and
 * highlighting against the source card: evidence and spans are identical.
 * On failure the language stays where it was and `error` holds a short
 * inline message.
 */
import { useCallback, useRef, useState } from 'react';
import type { ActionCard, Trap } from './types.ts';
import { SOURCE_CARD_LANGUAGE, cardHash } from './card-translation.ts';
import type { CardLanguage } from './card-translation.ts';
import { cardTranslator } from './translate.ts';
import type { CardTranslator, TranslationView } from './translate.ts';

export interface CardTranslationState {
  language: CardLanguage;
  view: TranslationView;
  /** Language being fetched, or null. */
  pending: CardLanguage | null;
  error: string | null;
  select: (language: CardLanguage) => void;
}

interface Shown {
  /** Card the state belongs to; state for any other card is ignored. */
  hash: string;
  view: TranslationView;
  pending: CardLanguage | null;
  error: string | null;
}

const NO_TRAPS: Trap[] = [];

export function useCardTranslation(
  card: ActionCard,
  traps: Trap[] = NO_TRAPS,
  translator: CardTranslator = cardTranslator,
): CardTranslationState {
  const hash = cardHash(card, traps);
  const [state, setState] = useState<Shown | null>(null);
  const request = useRef(0);

  // Derived on every render: a different letter shows its own verified source
  // card immediately, never the previous letter's translation.
  const shown: Shown = state && state.hash === hash
    ? state
    : { hash, view: translator.peek(card, traps, SOURCE_CARD_LANGUAGE)!, pending: null, error: null };

  const select = useCallback((language: CardLanguage) => {
    const id = ++request.current;
    const hit = translator.peek(card, traps, language);
    if (hit) {
      setState({ hash, view: hit, pending: null, error: null });
      return;
    }
    setState((prev) => ({
      hash,
      view: prev && prev.hash === hash ? prev.view : translator.peek(card, traps, SOURCE_CARD_LANGUAGE)!,
      pending: language,
      error: null,
    }));
    void translator.translate(card, traps, language).then((outcome) => {
      if (id !== request.current) return;
      setState((prev) => {
        if (!prev || prev.hash !== hash) return prev;
        return outcome.ok
          ? { hash, view: outcome.view, pending: null, error: null }
          : { ...prev, pending: null, error: outcome.message };
      });
    });
    // `hash` covers `card` and `traps`.
  }, [hash, translator]);

  return { language: shown.view.language, view: shown.view, pending: shown.pending, error: shown.error, select };
}
