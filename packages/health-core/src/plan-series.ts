/**
 * The derived histories a record's rows give, day by day: eGFR (the lab's or
 * ours from creatinine) and waist-to-height (US-73 AC7, whtr-series.ts). Split
 * out of plan.ts; the lab eGFR row rule stays beside labEgfrOf (plan-inputs.ts).
 */
import { currentValueRows, isActive, isCoreRow } from './blood-tests';
import { ageOnDay, isKnownMinorOnDay, knownMinorOf } from './calc-basic';
import { calculateEGFR } from './kidney';
import { comparatorOf } from './lab-limits';
import { dayOf } from './merge';
import { isLabEgfrRow } from './plan-inputs';
import type { RoadmapFile } from './roadmap-file';
import { sanitizeInputs } from './validation';

// The waist-to-height history lives in its own file, so a caller can import it without the eGFR calculator; its
// importers read it here too.
export { whtrSeries, type WhtrPoint } from './whtr-series';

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
