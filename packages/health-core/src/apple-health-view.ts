import { measures, sleepWords } from './apple-health-display';
import type { AppleHealthFile } from './apple-health-file';
import { localDay } from './merge';
import { recentTrend } from './recent-trend';
import { stampInstant } from './record-time';
import { vo2MaxBandOf, vo2MaxShown, vo2MaxText } from './vo2max-band-place';
import type { Vo2MaxBandsRow } from './vo2max-bands';

type Measure = typeof measures[number];
type Days = AppleHealthFile['days'];
type Row = { day: string; value: number; text: string };
export type AppleHealthCard = Measure & {
  latest: Row;
  rows: Row[];
  updated: string;
  band?: string;
  trend: number[];
};

function duration(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [hours && `${hours} ${sleepWords.hour}`, rest && `${rest} ${sleepWords.minute}`].filter(Boolean).join(' ');
}

function reading({ key, unit, grouped }: Measure, entry: Days[string], day: string): Row | undefined {
  if (key === 'sleep') {
    const sleep = entry.sleep;
    const value = sleep?.asleep || sleep?.inBed;
    if (value) return { day, value, text: duration(value) + (sleep?.asleep ? '' : ` ${sleepWords.inBed}`) };
    return;
  }
  const raw = entry[key];
  if (raw === undefined) return;
  const value = key === 'vo2Max' ? vo2MaxShown(raw) : Math.round(raw);
  const number = key === 'vo2Max' ? vo2MaxText(raw) : grouped ? value.toLocaleString() : String(value);
  return { day, value, text: `${number} ${unit}` };
}

export function appleHealthCards(days: Days, bands: Vo2MaxBandsRow | null, now: Date): AppleHealthCard[] {
  const today = localDay(now);
  const dates = Object.keys(days).sort().reverse();
  const updated = dates.reduce((last, day) =>
    !last || stampInstant(days[day].at) > stampInstant(last) ? days[day].at : last, '');
  return measures.flatMap(measure => {
    const rows: Row[] = [];
    for (const day of dates) {
      if (measure.key === 'sleep' && day > today) continue;
      const row = reading(measure, days[day], day);
      if (row) rows.push(row);
    }
    const latest = rows[0];
    if (!latest) return [];
    const band = measure.key === 'vo2Max' && bands ? vo2MaxBandOf(bands, latest.value)?.label : undefined;
    return [{ ...measure, latest, rows, updated, band, trend: recentTrend(rows, now).map(r => r.value) }];
  });
}
