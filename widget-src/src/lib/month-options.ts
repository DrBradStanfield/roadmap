import { screeningMonthChoices } from '@roadmap/health-core/input-form';
import { monthLabel } from '@roadmap/health-core/month-label';

export interface MonthOption { value: string; label: string }
export interface MonthGroup { year: string; options: MonthOption[] }

/**
 * A screening date's whole-month choices, grouped by year (US-06 AC16): the months health-core
 * allows (the iPhone's list too). A past date lists the newest first, a
 * future one the earliest. `min` (YYYY-MM, the form field's) drops every month before it (US-07 AC1j).
 * `extra`: a stored value outside them, exactly as stored.
 */
export function monthOptions({ when, today, stored, min }: {
  when: 'past' | 'future'; today: string; stored?: string; min?: string;
}): { extra?: MonthOption; groups: MonthGroup[] } {
  const { months, extra: kept } = screeningMonthChoices(when, today, stored, min);
  const groups: MonthGroup[] = [];
  for (const value of when === 'past' ? [...months].reverse() : months) {
    const year = value.slice(0, 4);
    if (groups[groups.length - 1]?.year !== year) groups.push({ year, options: [] });
    groups[groups.length - 1].options.push({ value, label: monthLabel(value) });
  }
  const extra = kept ? { value: kept, label: monthLabel(kept) } : undefined;
  return { extra, groups };
}
