import { currentValueRows, isActive, isCoreRow } from './blood-tests';
import { ageOnDay, isKnownMinorOnDay, knownMinorOf } from './calc-basic';
import { calculateEGFR } from './kidney';
import { comparatorOf } from './lab-limits';
import { dayOf } from './record-time';
import { compareStored } from './english';
import { isLabEgfrRow } from './plan-inputs';
import type { RoadmapFile } from './roadmap-file';
import { sanitizeInputs } from './validation';

export { whtrSeries, type WhtrPoint } from './whtr-series';

export interface EgfrPoint { id: string; day: string; value: number; source: 'lab' | 'calculated' }

/** Use only core creatinine rows. A kept-apart row may be urine.
 * A lab limit holds its day. Never calculate a number under it. */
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
    // Keep the same minor gate as calculateHealthResults, today and on the creatinine’s day.
    const adult = birthYear !== undefined && !minorToday && !isKnownMinorOnDay(birthYear, birthMonth, day);
    days.set(day, !comparatorOf(row).comparator && creatinine !== undefined && sex && adult
      ? { id: row.id, day, value: Math.round(calculateEGFR(creatinine, ageOnDay(birthYear, birthMonth, day), sex)), source: 'calculated' }
      : null);
  }
  return [...days.values()].filter((p): p is EgfrPoint => p !== null).sort((a, b) => compareStored(b.day, a.day));
}
