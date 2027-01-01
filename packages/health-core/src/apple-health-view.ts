import { measures, sleepWords } from './apple-health-display';
import type { AppleHealthFile } from './apple-health-file';
import { localDay } from './merge';
import { recentTrend } from './recent-trend';
import { stampInstant } from './record-time';
import { vo2MaxBandPosition, vo2MaxShown, vo2MaxText, type Vo2MaxBandPosition } from './vo2max-band-place';
import type { Vo2MaxBandsRow } from './vo2max-bands';

type Measure = typeof measures[number];
type Days = AppleHealthFile['days'];
type Row = { day: string; value: number; text: string };
export type AppleHealthCard = Measure & {
  latest: Row;
  rows: Row[];
  updated: string;
  position: Vo2MaxBandPosition | null;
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
  const dates = Object.entries(days).sort(([a], [b]) => a < b ? 1 : a > b ? -1 : 0);
  const updated = dates.reduce((last, [, { at }]) =>
    !last || stampInstant(at) > stampInstant(last) ? at : last, '');
  return measures.flatMap(measure => {
    const rows: Row[] = [];
    for (const [day, data] of dates) {
      if (measure.key === 'sleep' && day > today) continue;
      const row = reading(measure, data, day);
      if (row) rows.push(row);
    }
    const latest = rows[0];
    if (!latest) return [];
    const position = measure.key === 'vo2Max' && bands ? vo2MaxBandPosition(bands, latest.value) : null;
    return [{ ...measure, latest, rows, updated, position, trend: recentTrend(rows, now).map(r => r.value) }];
  });
}
