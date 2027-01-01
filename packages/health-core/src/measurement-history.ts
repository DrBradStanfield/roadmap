import { METRIC_TO_FIELD } from './mappings';
import type { HealthInputs, ScreeningInputs } from './types';
import { comparatorOf, type Comparator } from './lab-limits';
import { cmpStr, latestDayOnEarth, stampInstant } from './merge';
import { datedPsa, type Birth, type DatedPsa } from './psa-band';
import { UNIT_DEFS } from './units';
import { ISO_DATE } from './validation';

export interface DatedMeasurement {
  date: string;
  /** SI value, same units as the corresponding HealthInputs field. */
  value: number;
  /** For a lab limit, value is the bound. */
  comparator?: Comparator;
  /** Unsaved creatinine reading. The server reads its day, then drops it. */
  draft?: true;
  /**
   * The newest PSA is inconclusive and the last conclusive PSA was raised.
   * The flag itself carries no earlier value or date.
   */
  raisedBefore?: true;
}

export const isDraftPoint = (p: unknown): boolean => !!p && typeof p === 'object' && (p as { draft?: unknown }).draft === true;

/** Per-metric chronological series, oldest first (last entry is most recent). */
export type MeasurementHistoryMap = Record<string, DatedMeasurement[]>;

export const HISTORY_CAP_PER_METRIC = 24;

export { ISO_DATE };

// Date.parse alone rolls an invalid February 30 into March.
export function isCalendarDay(day: string): boolean {
  return ISO_DATE.test(day) && !Number.isNaN(Date.parse(day)) && new Date(day).toISOString().slice(0, 10) === day;
}

export function isClinicalDay(recordedAt: unknown): recordedAt is string {
  return typeof recordedAt === 'string' && isCalendarDay(recordedAt.slice(0, 10));
}

// The record accepts a day once it begins anywhere (UTC+14). A screen can use its own today.
export function canWriteDay(day: string, now: string): boolean {
  return day <= latestDayOnEarth(now);
}

export function buildMeasurementHistory(
  records: Array<{ metricType: string; value: number; recordedAt?: string | null; comparator?: Comparator; id?: string; createdAt?: string; raisedBefore?: boolean }>,
  cap = HISTORY_CAP_PER_METRIC,
  now = new Date(),
  answers?: PsaAnswers,
  birth: Birth = {},
): MeasurementHistoryMap {
  const out: MeasurementHistoryMap = {};
  // Reject unusable PSAs before capping so they cannot displace the plan’s reading.
  const latestDay = latestDayOnEarth(now);
  const ranked = [...records].sort(compareReadings);
  let newestPsa: (typeof records)[number] | undefined;
  let anchor: (typeof records)[number] | undefined;
  for (const r of ranked) {
    const date = (r.recordedAt || '').slice(0, 10);
    if (!ISO_DATE.test(date) || (r.metricType === 'psa' && !usablePsa(r, latestDay))) continue;
    (out[r.metricType] ??= []).push({ date, value: r.value, ...comparatorOf(r) });
    if (r.metricType === 'psa') [newestPsa, anchor] = [r, decides(r, birth) ? r : anchor];
  }
  // The last conclusive PSA may fall outside the cap. Keep a carried answer even when false.
  const latest = out.psa?.at(-1);
  if (latest && newestPsa && raisedBeforeOf(newestPsa, birth, anchor, answers, newestPsa.raisedBefore)) latest.raisedBefore = true;
  for (const [k, readings] of Object.entries(out)) {
    if (readings.length > cap) out[k] = readings.slice(-cap);
  }
  return out;
}

const usablePsa = (r: { value: number; recordedAt?: string | null }, latestDay: string) =>
  inPsaRange(r.value) && isClinicalDay(r.recordedAt) && r.recordedAt.slice(0, 10) <= latestDay;

// PSA values are in ng/mL.
const inPsaRange = (value: number) => {
  const { min, max } = UNIT_DEFS.psa.validationRange.si;
  return value >= min && value <= max;
};

export function newestUsablePsa<
  T extends { id: string; metricType: string; value: number; recordedAt: string; createdAt?: string; status?: string },
>(rows: readonly T[], now: Date): T | undefined {
  const latestDay = latestDayOnEarth(now);
  return latestActivePerMetric(rows.filter((r) => r.metricType === 'psa' && usablePsa(r, latestDay)))[0];
}

function decides(row: DatedPsa, birth: Birth) {
  const band = datedPsa(row, birth);
  return band && band.kind !== 'undecided';
}

export type PsaAnswers = Pick<ScreeningInputs, 'prostatePsaValue' | 'prostateLastDate'>;

/** Pass answers through screeningsToInputs first to drop out-of-range PSA values. */
const raisedBeforeOf = (
  newest: DatedPsa,
  birth: Birth,
  anchor?: DatedPsa,
  answers?: PsaAnswers,
  carried?: boolean,
) => {
  const { prostatePsaValue: value, prostateLastDate: day } = answers ?? {};
  const decider = value !== undefined && day && day > (anchor?.recordedAt ?? '').slice(0, 10) ? { value, recordedAt: day } : anchor;
  return datedPsa(newest, birth)?.kind === 'undecided' && (carried ?? (decider && datedPsa(decider, birth)?.kind === 'raised'));
};

/** A vague PSA limit never ends Dr Brad's 3-month rule. Never store the flag in the record. */
export function planPsa<
  T extends { id: string; metricType: string; value: number; recordedAt: string; createdAt?: string; status?: string; comparator?: unknown },
>(rows: readonly T[], now: Date, answers?: PsaAnswers, birth: Birth = {}): (T & { raisedBefore?: true }) | undefined {
  const newest = newestUsablePsa(rows, now);
  if (!newest || datedPsa(newest, birth)?.kind !== 'undecided') return newest;
  const anchor = newestUsablePsa(rows.filter((r) => decides(r, birth)), now);
  return raisedBeforeOf(newest, birth, anchor, answers) ? { ...newest, raisedBefore: true } : newest;
}

// File order can change on merge. Use the same reading order on every device.
export function latestActivePerMetric<
  T extends { id: string; metricType: string; recordedAt: string; createdAt?: string; status?: string },
>(rows: T[]): T[] {
  const best = new Map<string, T>();
  for (const r of rows) {
    if (r.status !== undefined && r.status !== 'active') continue;
    const held = best.get(r.metricType);
    if (!held || compareReadings(r, held) > 0) best.set(r.metricType, r);
  }
  return [...best.values()];
}

// The stored day wins even across time zones. Within a day, date-only means 00:00 UTC.
export function compareRecordedAt(a: string, b: string): number {
  const day = cmpStr(a.slice(0, 10), b.slice(0, 10));
  if (day !== 0) return day;
  const [ta, tb] = [stampInstant(a), stampInstant(b)];
  const [na, nb] = [Number.isNaN(ta), Number.isNaN(tb)];
  if (na || nb) return na && nb ? cmpStr(a, b) : na ? -1 : 1;
  return Math.sign(ta - tb);
}

export function compareReadings(
  a: { id?: string; recordedAt?: string | null; createdAt?: string },
  b: { id?: string; recordedAt?: string | null; createdAt?: string },
): number {
  return compareRecordedAt(a.recordedAt ?? '', b.recordedAt ?? '') || cmpStr(a.createdAt ?? '', b.createdAt ?? '') || cmpStr(a.id ?? '', b.id ?? '');
}

export function newestExactPoint(series: DatedMeasurement[] | undefined): DatedMeasurement | undefined {
  const newest = series?.[series.length - 1];
  return newest && !newest.comparator ? newest : undefined;
}

// Merge these values over the snapshot so the reported value and trend agree.
export function latestFromHistory(
  history: MeasurementHistoryMap,
): Partial<Record<keyof HealthInputs, number>> {
  const out: Partial<Record<keyof HealthInputs, number>> = {};
  for (const [metric, series] of Object.entries(history)) {
    const field = METRIC_TO_FIELD[metric];
    const newest = newestExactPoint(series);
    if (field && newest) out[field] = newest.value;
  }
  return out;
}
