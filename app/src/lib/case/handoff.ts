/**
 * Pure browser-safe V2 -> V3 notice handoff helper (M17-2).
 *
 * Bridges a vetted V2 notice photo/file directly into a V3 Case bill slot
 * without requiring the user to re-upload the image, while deterministically
 * blocking missing/empty files, hostile/prompt-injected notices, cropped or
 * unreadable scans, and failed V2 reads.
 */
import type { ExtractionResult } from '../types.ts';
import type { CaseLiveIntake, CaseNoticeHandoffResult } from './types.ts';

export interface CreateNoticeHandoffOptions {
  sourceLabel?: string;
  intake?: CaseLiveIntake;
  vettedAt?: string;
}

function isHostileV2Result(result: ExtractionResult): boolean {
  if ((result.injectionSpans?.length ?? 0) > 0) {
    return true;
  }
  if (result.traps?.some((trap) => trap.kind === 'prompt_injection')) {
    return true;
  }
  if (result.kind === 'card' && result.report?.injection?.detected === true) {
    return true;
  }
  return false;
}

function resolveSourceLabel(
  vettedFile: Blob | File,
  sourceDocLabel: string | undefined,
  explicitLabel: string | undefined,
): string {
  const fromOption = explicitLabel?.trim();
  if (fromOption) return fromOption;

  const fromDoc = sourceDocLabel?.trim();
  if (fromDoc) return fromDoc;

  if ('name' in vettedFile && typeof vettedFile.name === 'string') {
    const fromFile = vettedFile.name.trim();
    if (fromFile) return fromFile;
  }

  return 'Vetted notice';
}

/**
 * Validate a V2-vetted notice photo and result for direct handoff into a V3
 * Case bill slot.
 *
 * Blocks handoff with an explicit reason whenever:
 * - the original file is missing or empty (`missing_file`)
 * - the notice triggered prompt-injection / hostile-document checks (`hostile_document`)
 * - the notice was flagged as unreadable or cropped (`unreadable_or_cropped`)
 * - the V2 read failed or is absent (`v2_failure`)
 */
export function createNoticeHandoffPayload(
  vettedFile: Blob | File | null | undefined,
  vettedResult: ExtractionResult | null | undefined,
  options?: CreateNoticeHandoffOptions,
): CaseNoticeHandoffResult {
  if (!vettedFile || typeof vettedFile.size !== 'number' || !Number.isFinite(vettedFile.size) || vettedFile.size <= 0) {
    return {
      ok: false,
      reason: 'missing_file',
      message: 'The original notice photo is missing or empty, so it cannot be handed off to a case.',
    };
  }

  if (!vettedResult) {
    return {
      ok: false,
      reason: 'v2_failure',
      message: 'This notice has not completed a clean V2 read yet, so it cannot be handed off.',
    };
  }

  if (vettedResult.kind === 'failure') {
    if (isHostileV2Result(vettedResult)) {
      return {
        ok: false,
        reason: 'hostile_document',
        message: 'This notice contained suspicious instructions and cannot be handed off to a case.',
      };
    }
    if (vettedResult.failure === 'needs_better_scan') {
      return {
        ok: false,
        reason: 'unreadable_or_cropped',
        message: 'This photo is too blurry or cropped to verify. Take a clearer photo before starting a case.',
      };
    }
    return {
      ok: false,
      reason: 'v2_failure',
      message: 'The notice could not be read reliably, so it cannot be handed off to a case.',
    };
  }

  // vettedResult.kind === 'card'
  if (isHostileV2Result(vettedResult)) {
    return {
      ok: false,
      reason: 'hostile_document',
      message: 'This notice contained suspicious instructions and cannot be handed off to a case.',
    };
  }

  if (
    vettedResult.card.failure_state === 'needs_better_scan' ||
    vettedResult.report?.failure_state === 'needs_better_scan'
  ) {
    return {
      ok: false,
      reason: 'unreadable_or_cropped',
      message: 'This photo is too blurry or cropped to verify. Take a clearer photo before starting a case.',
    };
  }

  return {
    ok: true,
    payload: {
      file: vettedFile,
      sourceLabel: resolveSourceLabel(vettedFile, vettedResult.source.label, options?.sourceLabel),
      intake: options?.intake ?? 'photo',
      vettedAt: options?.vettedAt ?? new Date().toISOString(),
      v2TrapsCount: vettedResult.traps?.length ?? 0,
    },
  };
}
