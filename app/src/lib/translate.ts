/**
 * Client side of the cross-language Ink Lock (V2 Milestone 2).
 *
 * - Caches each translated card per (cardHash, language), so switching back to
 *   a language already shown is instant and makes no request.
 * - Re-runs the deterministic Ink Lock on every server answer before using it.
 * - On any failure the caller keeps the original verified card and gets a
 *   short message to show inline. Nothing is guessed.
 *
 * The translated card is for display only. Verification, highlights and photo
 * boxes keep using the source card: its evidence quotes and spans are the same
 * bytes, so a tap on a translated fact lands on the same printed ink.
 */
import type { ActionCard, Trap } from './types.ts';
import {
  SOURCE_CARD_LANGUAGE,
  cardHash,
  checkTranslationLocked,
  isCardLanguage,
  isTrapList,
} from './card-translation.ts';
import type { CardLanguage, TranslateCardResponse } from './card-translation.ts';
import { validateSchema } from './verify.ts';

export interface TranslationView {
  language: CardLanguage;
  card: ActionCard;
  traps: Trap[];
  /** Server-measured translation time; 0 for the source language. */
  latency_ms: number;
  routed_model: string | null;
  cost_usd: number | null;
  /** True when this answer came from the local cache (no request). */
  cached: boolean;
  /** Strings that kept their original wording because they failed the lock. */
  kept_original: string[];
}

export type TranslateOutcome =
  | { ok: true; view: TranslationView }
  | { ok: false; language: CardLanguage; message: string };

export interface CardTranslatorOptions {
  fetchImpl?: typeof fetch;
  endpoint?: string;
  /** Client-side budget per request. Default 10000 ms, above the server's 8000 ms model timeout. */
  timeoutMs?: number;
  /** Most cached translations kept. Default 40. */
  maxEntries?: number;
}

export const TRANSLATE_FAILED_MESSAGE = 'Couldn’t translate this card right now. The original verified card is still shown.';
export const TRANSLATE_LOCK_MESSAGE = 'The translation changed a verified fact, so it was not shown. The original card is still shown.';
export const TRANSLATE_OFFLINE_MESSAGE = 'Translation needs the live reading service, which is off. The original card is still shown.';

function sourceView(card: ActionCard, traps: readonly Trap[]): TranslationView {
  return {
    language: SOURCE_CARD_LANGUAGE,
    card,
    traps: [...traps],
    latency_ms: 0,
    routed_model: null,
    cost_usd: 0,
    cached: true,
    kept_original: [],
  };
}

/** Parse and lock-check an untrusted server answer. */
export function acceptTranslation(
  source: { card: ActionCard; traps: readonly Trap[] },
  language: CardLanguage,
  body: unknown,
): TranslationView | null {
  const r = body as Partial<TranslateCardResponse> | null;
  if (!r || typeof r !== 'object' || r.language !== language || !isCardLanguage(r.language)) return null;
  const schema = validateSchema(r.translatedCard);
  if (!schema.ok || !isTrapList(r.translatedTraps)) return null;
  const lock = checkTranslationLocked(source, { card: schema.card, traps: r.translatedTraps });
  if (!lock.ok) return null;
  return {
    language,
    card: schema.card,
    traps: r.translatedTraps,
    latency_ms: typeof r.latency_ms === 'number' ? r.latency_ms : 0,
    routed_model: typeof r.routed_model === 'string' ? r.routed_model : null,
    cost_usd: typeof r.cost_usd === 'number' ? r.cost_usd : null,
    cached: false,
    kept_original: Array.isArray(r.kept_original) ? r.kept_original.filter((k): k is string => typeof k === 'string') : [],
  };
}

export function createCardTranslator(opts: CardTranslatorOptions = {}) {
  const endpoint = opts.endpoint ?? '/api/translate-card';
  const timeoutMs = opts.timeoutMs ?? 10000;
  const maxEntries = opts.maxEntries ?? 40;
  const cache = new Map<string, TranslationView>();
  const inflight = new Map<string, Promise<TranslateOutcome>>();

  const keyOf = (card: ActionCard, traps: readonly Trap[], language: CardLanguage) =>
    `${cardHash(card, traps)}:${language}`;

  function remember(key: string, view: TranslationView): void {
    cache.delete(key);
    cache.set(key, view);
    while (cache.size > maxEntries) cache.delete(cache.keys().next().value as string);
  }

  /** Synchronous cache read: the source language or an earlier translation. */
  function peek(card: ActionCard, traps: readonly Trap[], language: CardLanguage): TranslationView | null {
    if (language === SOURCE_CARD_LANGUAGE) return sourceView(card, traps);
    const hit = cache.get(keyOf(card, traps, language));
    return hit ? { ...hit, cached: true } : null;
  }

  async function request(card: ActionCard, traps: readonly Trap[], language: CardLanguage, key: string): Promise<TranslateOutcome> {
    const fetchImpl = opts.fetchImpl ?? fetch;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ card, traps, targetLanguage: language }),
        signal: controller.signal,
      });
      if (response.status === 503) return { ok: false, language, message: TRANSLATE_OFFLINE_MESSAGE };
      if (!response.ok) return { ok: false, language, message: TRANSLATE_FAILED_MESSAGE };
      const view = acceptTranslation({ card, traps }, language, await response.json());
      if (!view) return { ok: false, language, message: TRANSLATE_LOCK_MESSAGE };
      remember(key, view);
      return { ok: true, view };
    } catch {
      return { ok: false, language, message: TRANSLATE_FAILED_MESSAGE };
    } finally {
      clearTimeout(timer);
    }
  }

  /** Translate, from cache when possible. Concurrent calls for the same key share one request. */
  function translate(card: ActionCard, traps: readonly Trap[], language: CardLanguage): Promise<TranslateOutcome> {
    const hit = peek(card, traps, language);
    if (hit) return Promise.resolve({ ok: true, view: hit });
    const key = keyOf(card, traps, language);
    const pending = inflight.get(key);
    if (pending) return pending;
    const work = request(card, traps, language, key).finally(() => inflight.delete(key));
    inflight.set(key, work);
    return work;
  }

  return { peek, translate, clear: () => cache.clear(), size: () => cache.size };
}

export type CardTranslator = ReturnType<typeof createCardTranslator>;

/** App-wide translator so the cache survives re-renders and screen changes. */
export const cardTranslator: CardTranslator = createCardTranslator();
