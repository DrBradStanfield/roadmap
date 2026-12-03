/**
 * The derived histories a record's rows give, day by day: eGFR (the lab's or
 * ours from creatinine) and waist-to-height (US-73 AC7). Split out of plan.ts;
 * the lab eGFR row rule stays there, beside labEgfrOf.
 */
import { currentValueRows, isActive, isCoreRow } from './blood-tests';
import { ageOnDay, calculateEGFR, isKnownMinorOnDay, knownMinorOf } from './calculations';
import { comparatorOf } from './lab-limits';
import { compareReadings } from './measurement-history';
import { dayOf } from './merge';
import { isLabEgfrRow } from './plan';
import type { RoadmapFile } from './roadmap-file';
import { waistToHeightRatio } from './units';
import { sanitizeInputs } from './validation';

/** One day of the eGFR history: the lab's printed number, or ours from that day's creatinine. */
export interface EgfrPoint { id: string; day: string; value: number; source: 'lab' | 'calculated' }

/**
 * Every day's eGFR, newest first (US-73 AC7, US-07 AC7 and AC8). A day's lab
 * eGFR (labEgfrOf's rows) wins it, as withLabEgfr lets it win the plan's day.
 * Else the core creatinine's (never a kept-apart row, which may be urine,
 * US-12 AC11), calculated as the plan does, with the age on that day: only
 * with a sex and a birth year, and never by the plan's minor gate: a known
 * minor today (`now`) or on the creatinine's day, over the birth info the plan
 * keeps. A value printed as a limit gives no point (US-12 AC20); a lab limit
 * holds its day, so no number is worked out under it. A row with no status is
 * active (US-65 AC1).
 */
export function egfrSeries(file: Pick<RoadmapFile, 'measurements' | 'labValues' | 'profile'>, now = new Date(), rows = currentValueRows(file)): EgfrPoint[] {
  const days = new Map<string, EgfrPoint | null>();
  for (const l of file.labValues) {
    const day = dayOf(l.recordedAt);
    if (!isActive(l) || isCoreRow(l) || !isLabEgfrRow(l) || days.has(day)) continue;
    days.set(day, comparatorOf(l).comparator ? null : { id: l.id, day, value: Math.round(l.value), source: 'lab' });
  }
  const { sex, birthYear, birthMonth } = sanitizeInputs({
    sex: file.profile.sex ?? undefined, birthYear: file.profile.birthYear ?? undefined, birthMonth: file.profile.birthMonth ?? undefined,
  });
  const minorToday = knownMinorOf({ birthYear, birthMonth }, now);
  for (const row of rows) {
    const day = dayOf(row.recordedAt);
    if (row.metricType !== 'creatinine' || days.has(day)) continue;
    const { creatinine } = sanitizeInputs({ creatinine: row.value });
    // calculateHealthResults's gate exactly (US-07 AC7).
    const adult = birthYear !== undefined && !minorToday && !isKnownMinorOnDay(birthYear, birthMonth, day);
    days.set(day, !comparatorOf(row).comparator && creatinine !== undefined && sex && adult
      ? { id: row.id, day, value: Math.round(calculateEGFR(creatinine, ageOnDay(birthYear, birthMonth, day), sex)), source: 'calculated' }
      : null);
  }
  return [...days.values()].filter((p): p is EgfrPoint => p !== null).sort((a, b) => b.day.localeCompare(a.day));
}

/** One day of the waist-to-height history. */
export interface WhtrPoint { id: string; day: string; ratio: number }

/**
 * Every day's waist over the CURRENT height (the record holds one), to two
 * places, newest first (US-73 AC7): past ratios move if the height is edited.
 * The day's newest active waist decides it; one printed as a limit holds its
 * day with no ratio, as a lab eGFR limit does (US-12 AC20). None without a height the plan takes (US-62 AC21a).
 */
export function whtrSeries(file: Pick<RoadmapFile, 'measurements' | 'labValues' | 'profile'>, rows = currentValueRows(file)): WhtrPoint[] {
  const { heightCm: height } = sanitizeInputs({ heightCm: file.profile.heightCm });
  if (height === undefined) return [];
  const days = new Map<string, WhtrPoint | null>();
  const waists = rows.filter((m) => m.metricType === 'waist').sort((a, b) => compareReadings(b, a));
  for (const waist of waists) {
    const day = dayOf(waist.recordedAt);
    if (!days.has(day)) days.set(day, comparatorOf(waist).comparator ? null : { id: waist.id, day, ratio: waistToHeightRatio(waist.value, height) });
  }
  return [...days.values()].filter((p): p is WhtrPoint => p !== null);
}
