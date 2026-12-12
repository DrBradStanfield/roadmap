/**
 * US-03 AC18: which calendar day a write may target. A day on or before the
 * caller's latest day is open; a later day is open only when an active row of
 * the record already holds it and someone on Earth has reached it.
 */
import { describe, expect, it } from 'vitest';
import { canWriteDay } from './measurement-history';
import { dayOf } from './merge';
import { bulkAppendValues, resolveRecordedAt } from './record-edits';
import { createEmptyFile, type RoadmapFile } from './roadmap-file';

// 11:30 UTC on 21 Oct: UTC-12 is on 20 Oct, UTC+13 and UTC+14 are on 22 Oct.
const NOW = '2026-10-21T11:30:00.000Z';
const SAVED = '2026-10-22'; // the latest day on Earth at NOW
const BEYOND = '2026-10-23'; // no one has reached it yet
const TYPO = '2062-10-22';

const empty = () => createEmptyFile({ deviceId: 't', now: NOW });
/** A record holding one active weight on each day, written past every day check. */
const holding = (...days: string[]): RoadmapFile =>
  bulkAppendValues(empty(), days.map((d) => ({ kind: 'measurement' as const, metricType: 'weight', value: 80, recordedAt: d, source: 'manual' as const })), NOW, '9999-12-31').file;
const voided = (file: RoadmapFile): RoadmapFile => ({ ...file, measurements: file.measurements.map((m) => ({ ...m, status: 'entered-in-error' as const })) });
const localDayAt = (offsetHours: number) => dayOf(new Date(Date.parse(NOW) + offsetHours * 3_600_000).toISOString());

describe('US-03 AC18: a write day, for a device at each UTC offset', () => {
  const offsets = Array.from({ length: 27 }, (_, i) => i - 12);
  it.each(offsets)('UTC%+d', (offset) => {
    const latestDay = localDayAt(offset);
    const reached = SAVED <= latestDay; // true only from UTC+13
    expect(canWriteDay(SAVED, latestDay, NOW, holding(SAVED))).toBe(true);
    expect(canWriteDay(SAVED, latestDay, NOW, empty())).toBe(reached);
    expect(canWriteDay(SAVED, latestDay, NOW)).toBe(reached);
    expect(canWriteDay(SAVED, latestDay, NOW, voided(holding(SAVED)))).toBe(reached);
    expect(canWriteDay(BEYOND, latestDay, NOW, holding(BEYOND))).toBe(false);
    expect(canWriteDay(TYPO, latestDay, NOW, holding(TYPO))).toBe(false);
    expect(canWriteDay(latestDay, latestDay, NOW, empty())).toBe(true);
  });
});

describe('US-03 AC18: the write boundaries', () => {
  const latestDay = localDayAt(-8);

  it('a single write takes a saved day and refuses a new, a voided or a far-future one', () => {
    expect(resolveRecordedAt(SAVED, { now: NOW, latestDay }, holding(SAVED))).toBe(SAVED);
    expect(resolveRecordedAt(SAVED, { now: NOW, latestDay }, voided(holding(SAVED)))).toMatchObject({ reason: 'future-date' });
    expect(resolveRecordedAt(TYPO, { now: NOW, latestDay }, holding(TYPO))).toMatchObject({ reason: 'future-date' });
  });

  it('a bulk write refuses a new row on a far-future day and corrects a row there in place', () => {
    const file = holding(TYPO);
    const [held] = file.measurements;
    const typed = { kind: 'measurement' as const, metricType: 'waist', value: 90, recordedAt: TYPO, source: 'manual' as const };
    const fix = { kind: 'measurement' as const, metricType: 'weight', value: 81, recordedAt: TYPO, source: 'manual' as const, correctsId: held.id };
    const run = bulkAppendValues(file, [typed, fix], NOW, latestDay);
    expect(run.outcomes).toEqual(['refused', 'written']);
    expect(run.file.measurements.map((m) => [m.metricType, m.value, m.status, m.correctsId ?? null])).toEqual([
      ['weight', 80, 'entered-in-error', null],
      ['weight', 81, 'active', held.id],
    ]);
  });
});
