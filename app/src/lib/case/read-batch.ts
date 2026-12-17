/**
 * Bounded parallel receipt reader for V3 multi-receipt triage (M17-2).
 *
 * Browser-safe module (zero Node imports) wrapping `readCaseDocument` and
 * `releaseCaseDocumentMedia`. Supports bounded concurrency, progressive
 * per-candidate callbacks, independent per-candidate and batch-wide abort
 * signals, race-safe Blob URL cleanup on abort, and honest batch telemetry.
 */
import { readCaseDocument, releaseCaseDocumentMedia } from './read.ts';
import {
  CASE_DEFAULT_BATCH_CONCURRENCY,
  CASE_MAX_BATCH_CONCURRENCY,
} from './types.ts';
import type {
  CaseBatchCandidateOutcome,
  CaseBatchReadItem,
  CaseBatchReadOptions,
  CaseBatchReadResult,
  CaseDocument,
  CaseReadClientResult,
  CaseReadError,
  CaseTriageBatchTelemetry,
  ReadReceiptsInParallelFn,
} from './types.ts';

function defaultNow(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

function clampConcurrency(requested: number | undefined): number {
  if (typeof requested !== 'number' || Number.isNaN(requested)) {
    return CASE_DEFAULT_BATCH_CONCURRENCY;
  }
  if (requested >= CASE_MAX_BATCH_CONCURRENCY) {
    return CASE_MAX_BATCH_CONCURRENCY;
  }
  if (requested <= 1) {
    return 1;
  }
  return Math.floor(requested);
}

function makeCancelledError(): CaseReadError {
  return {
    code: 'cancelled',
    message: 'Reading this photo was cancelled.',
    recovery: ['Choose the photo again when you are ready.'],
    retryable: true,
  };
}

function makeUnexpectedReadError(): CaseReadError {
  return {
    code: 'network_error',
    message: 'Could not reach the local reading service. Nothing was guessed.',
    recovery: ['Check that the local Owly live server is running, then try again.'],
    retryable: true,
  };
}

function isAbortLikeError(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (typeof DOMException !== 'undefined' && error instanceof DOMException && error.name === 'AbortError') {
    return true;
  }
  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    (error as { name?: unknown }).name === 'AbortError'
  );
}

function releaseAnyMedia(result: CaseReadClientResult): void {
  if (result.ok) {
    releaseCaseDocumentMedia(result.document);
  } else if (result.document) {
    releaseCaseDocumentMedia(result.document);
  }
}

function elapsedMsSince(start: number, now: () => number): number {
  const delta = now() - start;
  if (!Number.isFinite(delta) || delta <= 0) return 0;
  return Math.round(delta);
}

/**
 * Compute aggregate batch telemetry from settled candidate outcomes.
 *
 * - `sumDocMs` prefers summing each returned `document.receipt.total_ms`, falling
 *   back to the candidate's measured `elapsedMs` when no document was returned
 *   (or `null` for an empty batch).
 * - `totalCostUsd` sums `document.receipt.cost_usd` ONLY when at least one
 *   document was returned and every returned document reported a non-null finite
 *   non-negative `cost_usd`; otherwise `null` (never fabricates or undercounts).
 * - `models` is a sorted, deduplicated list of non-null `extract_model` and
 *   `skeptic_model` identifiers across all returned documents.
 */
function buildBatchTelemetry(
  outcomes: readonly CaseBatchCandidateOutcome[],
  concurrency: number,
  wallTimeMs: number,
): CaseTriageBatchTelemetry {
  if (outcomes.length === 0) {
    return {
      totalCandidates: 0,
      completed: 0,
      failed: 0,
      concurrency,
      wallTimeMs: 0,
      sumDocMs: null,
      totalCostUsd: null,
      models: [],
    };
  }

  let completed = 0;
  let failed = 0;
  let sumDocMs = 0;
  const docs: CaseDocument[] = [];
  const modelSet = new Set<string>();

  for (const outcome of outcomes) {
    if (outcome.result.ok) {
      completed += 1;
    } else {
      failed += 1;
    }

    const doc = outcome.result.document ?? null;
    if (doc) {
      docs.push(doc);
      const docMs = doc.receipt.total_ms;
      if (typeof docMs === 'number' && Number.isFinite(docMs) && docMs >= 0) {
        sumDocMs += docMs;
      } else {
        sumDocMs += outcome.elapsedMs;
      }
      if (doc.receipt.extract_model && doc.receipt.extract_model.length > 0) {
        modelSet.add(doc.receipt.extract_model);
      }
      if (doc.receipt.skeptic_model && doc.receipt.skeptic_model.length > 0) {
        modelSet.add(doc.receipt.skeptic_model);
      }
    } else {
      sumDocMs += outcome.elapsedMs;
    }
  }

  let totalCostUsd: number | null = null;
  if (docs.length > 0) {
    let allReported = true;
    let costSum = 0;
    for (const doc of docs) {
      const c = doc.receipt.cost_usd;
      if (typeof c === 'number' && Number.isFinite(c) && c >= 0) {
        costSum += c;
      } else {
        allReported = false;
        break;
      }
    }
    if (allReported) {
      totalCostUsd = Number(costSum.toFixed(10));
    }
  }

  return {
    totalCandidates: outcomes.length,
    completed,
    failed,
    concurrency,
    wallTimeMs,
    sumDocMs: Math.max(0, Math.round(sumDocMs)),
    totalCostUsd,
    models: Array.from(modelSet).sort(),
  };
}

/**
 * Read multiple receipt candidates in parallel with bounded concurrency.
 *
 * - Default concurrency is `CASE_DEFAULT_BATCH_CONCURRENCY` (3), clamped to
 *   `[1, CASE_MAX_BATCH_CONCURRENCY]` (max 4).
 * - Fires `options.onCandidateResult` progressively as each candidate settles.
 * - Combines per-candidate `item.signal` and batch-wide `options.signal` via a
 *   per-item `AbortController` so aborting one candidate never cancels others,
 *   and removes all abort listeners as soon as each read settles.
 * - Releases any Blob URL via `releaseCaseDocumentMedia` if an abort races with
 *   a resolving `readDocument` call.
 */
export const readReceiptsInParallel: ReadReceiptsInParallelFn = async (
  items: readonly CaseBatchReadItem[],
  options: CaseBatchReadOptions = {},
): Promise<CaseBatchReadResult> => {
  const concurrency = clampConcurrency(options.concurrency);
  const now = options.now ?? defaultNow;
  const readDocument = options.readDocument ?? readCaseDocument;

  if (items.length === 0) {
    return {
      outcomes: [],
      telemetry: buildBatchTelemetry([], concurrency, 0),
    };
  }

  const batchStart = now();
  const outcomes: CaseBatchCandidateOutcome[] = new Array(items.length);
  let nextIndex = 0;

  async function runOne(index: number): Promise<void> {
    const item = items[index];
    const batchSignal = options.signal;
    const itemSignal = item.signal;

    // Fast path: already cancelled before this item started.
    if (batchSignal?.aborted || itemSignal?.aborted) {
      const cancelledResult: CaseReadClientResult = {
        ok: false,
        error: makeCancelledError(),
      };
      outcomes[index] = {
        candidateId: item.candidateId,
        generation: item.generation,
        result: cancelledResult,
        elapsedMs: 0,
      };
      options.onCandidateResult?.(item.candidateId, item.generation, cancelledResult);
      return;
    }

    const combined = new AbortController();
    const onAbort = (): void => {
      if (!combined.signal.aborted) {
        combined.abort();
      }
    };

    if (batchSignal) {
      batchSignal.addEventListener('abort', onAbort, { once: true });
    }
    if (itemSignal) {
      itemSignal.addEventListener('abort', onAbort, { once: true });
    }

    const itemStart = now();
    let finalResult: CaseReadClientResult;

    try {
      const rawResult = await readDocument(item.file, 'receipt', {
        signal: combined.signal,
        ...(item.intake !== undefined ? { intake: item.intake } : {}),
        ...(options.fetchImpl !== undefined ? { fetchImpl: options.fetchImpl } : {}),
        ...(options.createObjectURL !== undefined ? { createObjectURL: options.createObjectURL } : {}),
      });

      if (combined.signal.aborted || batchSignal?.aborted || itemSignal?.aborted) {
        // Race on abort: release any Blob URL created by the resolving read.
        releaseAnyMedia(rawResult);
        finalResult = {
          ok: false,
          error: makeCancelledError(),
        };
      } else {
        finalResult = rawResult;
      }
    } catch (error) {
      if (isAbortLikeError(error, combined.signal) || batchSignal?.aborted || itemSignal?.aborted) {
        finalResult = {
          ok: false,
          error: makeCancelledError(),
        };
      } else {
        finalResult = {
          ok: false,
          error: makeUnexpectedReadError(),
        };
      }
    } finally {
      if (batchSignal) {
        batchSignal.removeEventListener('abort', onAbort);
      }
      if (itemSignal) {
        itemSignal.removeEventListener('abort', onAbort);
      }
    }

    const elapsedMs = elapsedMsSince(itemStart, now);
    outcomes[index] = {
      candidateId: item.candidateId,
      generation: item.generation,
      result: finalResult,
      elapsedMs,
    };
    options.onCandidateResult?.(item.candidateId, item.generation, finalResult);
  }

  const workerCount = Math.min(concurrency, items.length);
  const workers: Promise<void>[] = [];
  for (let w = 0; w < workerCount; w += 1) {
    workers.push(
      (async () => {
        while (nextIndex < items.length) {
          const index = nextIndex;
          nextIndex += 1;
          await runOne(index);
        }
      })(),
    );
  }

  await Promise.all(workers);

  const wallTimeMs = elapsedMsSince(batchStart, now);
  return {
    outcomes,
    telemetry: buildBatchTelemetry(outcomes, concurrency, wallTimeMs),
  };
};
