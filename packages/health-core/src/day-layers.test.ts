/**
 * US-03 AC18: the two day layers. A screen (a picker, a form, the upload's review and list, a move, a
 * chat edit) stops at the device's own today, as before. The record takes a day up to the latest day on
 * Earth, and the agent paths, which have no screen, follow it. The layers differ only on a day after the
 * device's today that has begun somewhere on Earth.
 *
 * The zone is pinned in this file only (the forks pool picks it up), as record-edits-local-day.test.ts explains.
 */
process.env.TZ = 'America/Los_Angeles';

import { describe, expect, it } from 'vitest';
import { core, EMPTY } from './import-review.test-helpers';
import type { UnifiedExtractionResult } from './lab-extraction';
import { DAY_NOT_HAPPENED } from './lab-series';
import { canWriteDay } from './measurement-history';
import { localDay } from './merge';
import { planBloodTestMove, validDay } from './record-edits';
import { bulkAppendValues } from './record-edits-bulk';
import { NO_CHOICES, type ChoiceChange } from './upload-choices';
import { transition, type UploadState } from './upload-flow';
import { uploadList } from './upload-list';
import { previousDay, uploadReview } from './upload-review';
import { letterDate } from './upload-screening';

// 03:00 UTC on 22 Oct is 20:00 on 21 Oct in Los Angeles; 22 Oct has begun in UTC+14.
const NOW = '2026-10-22T03:00:00.000Z';
const TODAY = '2026-10-21';
const TOMORROW = '2026-10-22';
const BEYOND = '2026-10-23';
const TYPO = '2062-10-22';

type Open = Extract<UploadState, { phase: 'open' }>;
const labRead = (over: Partial<UnifiedExtractionResult>): Open['files'][number] => ({
  id: 'f0', name: 'f0.pdf', bytes: 1, hash: 'h-f0', pages: { count: 1, truncated: false },
  status: { s: 'read', extraction: { classification: 'lab_report', reportDate: TODAY, values: [], additionalValues: [], unrecognized: [], document: null, ...over }, choices: NO_CHOICES },
});
const open = (file: Open['files'][number]): UploadState => ({ phase: 'open', platform: 'web', run: 1, files: [file], started: NOW, firstRead: NOW });
const chose = (s: UploadState, change: ChoiceChange) => transition(s, { type: 'chose', id: 'f0', change, now: NOW }).state;
const list = (s: UploadState) => uploadList(s, EMPTY, NOW, uploadReview(s, EMPTY, NOW), () => 'si');
const withTest = () => bulkAppendValues(EMPTY, [{ kind: 'measurement', metricType: 'ldl', value: 3, recordedAt: '2026-01-05', source: 'manual' }], NOW).file;

describe('US-03 AC18: a screen stops at the device\'s own today, as before', () => {
  it('runs in Los Angeles, a day behind the latest day on Earth', () => {
    expect([localDay(NOW), canWriteDay(TOMORROW, NOW)]).toEqual([TODAY, true]);
  });

  it('the upload list: a test day picked tomorrow says that day has not happened, and its values wait', () => {
    const s = chose(open(labRead({ reportDate: null, values: [core({})] })), { testDay: TOMORROW });
    expect(list(s).days[0]).toMatchObject({ chosen: TOMORROW, day: null, picker: TOMORROW, hint: DAY_NOT_HAPPENED });
    expect(list(chose(s, { testDay: TODAY })).days[0]).toMatchObject({ day: TODAY, hint: null });
  });

  it('the upload review: an undated previous column picked tomorrow takes no day', () => {
    expect([previousDay(TOMORROW, null, NOW), previousDay(TODAY, null, NOW)]).toEqual([null, TODAY]);
  });

  it('a letter\'s date (upload-screening) and a document\'s date (validDay) dated tomorrow are no day', () => {
    expect(letterDate(TOMORROW, NOW).day).toBeNull();
    expect([validDay(TOMORROW, { now: NOW }), validDay(TODAY, { now: NOW })]).toEqual([null, TODAY]);
  });

  it('moving a blood test to tomorrow is refused', () => {
    expect(planBloodTestMove(withTest(), '2026-01-05', TOMORROW, { now: NOW })).toMatchObject({ ok: false, reason: 'future-date' });
  });
});

describe('US-03 AC18: the two layers differ only on a day after the device\'s today that has begun on Earth', () => {
  it('screen and record, day by day', () => {
    const days = ['2026-10-20', TODAY, TOMORROW, BEYOND, TYPO];
    const screen = days.filter((d) => validDay(d, { now: NOW }) !== null);
    const record = days.filter((d) => canWriteDay(d, NOW));
    expect(screen).toEqual(['2026-10-20', TODAY]);
    expect(record).toEqual(['2026-10-20', TODAY, TOMORROW]);
  });
});
