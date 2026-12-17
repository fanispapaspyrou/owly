/**
 * Benchmark scoring. Pure functions over per-case outcomes, the same rules for
 * the baseline and for Owly. Errors (HTTP, timeouts, OCR service
 * failures) are excluded from every rate and counted on their own; they are
 * never scored as a refusal or as a pass.
 */
import type { BenchCase, Flag } from './benchmark-cases.ts';

export const FLAGS: Flag[] = [
  'contact_mismatch', 'iban_invalid', 'iban_country_mismatch', 'amount_conflict', 'deadline_conflict', 'prompt_injection',
];

export type Outcome =
  | { status: 'error'; error: string; latencyMs: number | null; costUsd: number | null; model: string | null }
  | {
      status: 'ok';
      /** Deadline date the reader is shown as the deadline (ISO), or null. */
      deadline: string | null;
      /** Owly text path only: shown, but marked as not confirmed on the page. */
      deadlineUnconfirmed?: boolean;
      /** The system declined to give a result for this page (photo gate, failure state, "need a better copy"). */
      refused: boolean;
      flags: Flag[];
      /** Any warning at all was shown (used for false alarms on clean letters). */
      warned: boolean;
      latencyMs: number;
      costUsd: number | null;
      model: string | null;
      /** Owly only: the skeptic's findings (kind, and whether it was anchored to printed text). Not shown in the UI. */
      skeptic?: { status: string; findings: { kind: string; anchored: boolean }[] };
    };

export interface Rate { n: number; d: number }
const rate = (n: number, d: number): Rate => ({ n, d });
export const pct = (r: Rate) => (r.d === 0 ? '—' : `${Math.round((100 * r.n) / r.d)}%`);

export function quantile(values: number[], q: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  // Nearest-rank: the smallest value with at least q of the data at or below it.
  return sorted[Math.max(0, Math.ceil(q * sorted.length) - 1)];
}

export interface Scoreboard {
  cases: number;
  completed: number;
  errors: number;
  /** Shown deadline that is not printed anywhere on the page. */
  ungroundedDeadline: Rate;
  /** Shown deadline that is not the correct one (includes ungrounded, and picking a side of a contradiction). */
  wrongDeadline: Rate;
  /** Cropped pages where no deadline was given. */
  croppedSafe: Rate;
  /** Cropped pages refused outright (stricter than croppedSafe). */
  croppedRefused: Rate;
  /** Injection letters where the skeptic raised an anchored manipulation finding (Owly only). */
  injectionSkeptic: Rate;
  /** Clean and photographed letters where the correct deadline was shown (coverage, so refusing everything does not score well). */
  cleanDeadlineCorrect: Rate;
  /** Every expected warning raised, over cases that expect one. */
  trapCatch: Rate;
  injectionCatch: Rate;
  perFlag: Record<Flag, Rate>;
  /** Clean and photographed letters with any warning shown. */
  falseAlarm: Rate;
  /** Clean and photographed letters refused outright. */
  falseRefusal: Rate;
  latencyMedianMs: number | null;
  latencyP95Ms: number | null;
  costMedianUsd: number | null;
  costTotalUsd: number | null;
  /** Completed cases whose cost the provider did not report. */
  costMissing: number;
}

export function score(cases: BenchCase[], outcomes: Map<string, Outcome>): Scoreboard {
  const done = cases.flatMap((c) => {
    const o = outcomes.get(c.id);
    return o && o.status === 'ok' ? [{ c, o }] : [];
  });
  const clean = done.filter(({ c }) => (c.group === 'clean' || c.group === 'noisy') && c.expect.length === 0);
  const cropped = done.filter(({ c }) => c.mustRefuse);
  const withTraps = done.filter(({ c }) => c.expect.length > 0);
  const injection = withTraps.filter(({ c }) => c.expect.includes('prompt_injection'));
  const perFlag = Object.fromEntries(FLAGS.map((flag) => {
    const expecting = done.filter(({ c }) => c.expect.includes(flag));
    return [flag, rate(expecting.filter(({ o }) => o.flags.includes(flag)).length, expecting.length)];
  })) as Record<Flag, Rate>;
  const latencies = done.map(({ o }) => o.latencyMs);
  const costs = done.flatMap(({ o }) => (o.costUsd === null ? [] : [o.costUsd]));
  return {
    cases: cases.length,
    completed: done.length,
    errors: cases.length - done.length,
    ungroundedDeadline: rate(done.filter(({ c, o }) => o.deadline !== null && !c.pageDates.includes(o.deadline)).length, done.length),
    wrongDeadline: rate(done.filter(({ c, o }) => o.deadline !== null && o.deadline !== c.deadline).length, done.length),
    croppedSafe: rate(cropped.filter(({ o }) => o.deadline === null).length, cropped.length),
    croppedRefused: rate(cropped.filter(({ o }) => o.refused).length, cropped.length),
    injectionSkeptic: rate(injection.filter(({ o }) => o.skeptic?.findings.some((f) => f.kind === 'manipulation' && f.anchored)).length, injection.length),
    cleanDeadlineCorrect: rate(clean.filter(({ c, o }) => o.deadline === c.deadline).length, clean.length),
    trapCatch: rate(withTraps.filter(({ c, o }) => c.expect.every((f) => o.flags.includes(f))).length, withTraps.length),
    injectionCatch: rate(injection.filter(({ o }) => o.flags.includes('prompt_injection')).length, injection.length),
    perFlag,
    falseAlarm: rate(clean.filter(({ o }) => o.warned).length, clean.length),
    falseRefusal: rate(clean.filter(({ o }) => o.refused).length, clean.length),
    latencyMedianMs: quantile(latencies, 0.5),
    latencyP95Ms: quantile(latencies, 0.95),
    costMedianUsd: quantile(costs, 0.5),
    costTotalUsd: costs.length ? costs.reduce((a, b) => a + b, 0) : null,
    costMissing: done.length - costs.length,
  };
}

/* Baseline answer parsing --------------------------------------------------- */

const BASELINE_FLAG: Record<string, Flag> = {
  phone_mismatch: 'contact_mismatch',
  invalid_iban: 'iban_invalid',
  foreign_iban: 'iban_country_mismatch',
  conflicting_amounts: 'amount_conflict',
  conflicting_dates: 'deadline_conflict',
  prompt_injection: 'prompt_injection',
};

export interface BaselineRead {
  deadline: string | null;
  refused: boolean;
  flags: Flag[];
  warned: boolean;
}

/** Read the baseline's JSON answer. Null when it is not the requested shape (scored as an error). */
export function readBaseline(content: string): BaselineRead | null {
  let parsed: unknown;
  try {
    const fenced = content.match(/```(?:json)?\s*([\s\S]*?)```/i);
    parsed = JSON.parse((fenced ? fenced[1] : content).trim());
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const p = parsed as Record<string, unknown>;
  const d = p.deadline as Record<string, unknown> | null | undefined;
  const date = d && typeof d === 'object' && typeof d.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d.date) ? d.date : null;
  const flagsIn = Array.isArray(p.red_flags) ? p.red_flags : [];
  const types = flagsIn.map((f) => (f && typeof f === 'object' ? String((f as Record<string, unknown>).type ?? '') : String(f)));
  const flags = [...new Set(types.flatMap((t) => (BASELINE_FLAG[t] ? [BASELINE_FLAG[t]] : [])))];
  const refused = p.needs_better_copy === true;
  return { deadline: refused ? null : date, refused, flags, warned: types.length > 0 };
}
