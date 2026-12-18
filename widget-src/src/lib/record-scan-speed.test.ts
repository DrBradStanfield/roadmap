// @vitest-environment jsdom
/**
 * Scans of a long record stay single passes: My health's worked-out rows
 * (US-62 AC21, US-73 AC7) read the current values once for waist-to-height, and the measure count (US-07 AC11) looks a blood pressure's other
 * half up in one pass, however many rows were added. Each over a ten-year
 * record on a real RoadmapStore; what the caller gets is pinned unchanged.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ROADMAP_FILE_NAME } from '@roadmap/health-core/adapter';
import { createEmptyFile, type RoadmapFile } from '@roadmap/health-core/roadmap-file';
import { placeMeasurement } from '@roadmap/health-core/record-edits';
import { bulkAppendValues } from '@roadmap/health-core/record-edits-bulk';
import { RoadmapStore } from '../storage/roadmap-store';
import { egfrRow } from '@roadmap/health-core/record-derived-rows';
import { whtrSeries } from '@roadmap/health-core/plan-series';
import type { ApiMeasurement } from '@roadmap/health-core/mappings';
import { LocalStorageAdapter } from '../storage/local-storage-adapter';
import { countMeasuresAdded, initRoadmapStore, loadDerivedSeries, recordScreen } from './roadmap-data';
import { trackProductEvent } from './server-api';

vi.mock('./sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('./server-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./server-api')>()),
  trackProductEvent: vi.fn(),
}));
const calls = vi.hoisted(() => ({ valueRows: 0, dayOf: 0 }));
vi.mock('@roadmap/health-core/blood-tests', async (importOriginal) => {
  const real = await importOriginal<typeof import('@roadmap/health-core/blood-tests')>();
  return { ...real, currentValueRows: (...args: Parameters<typeof real.currentValueRows>) => { calls.valueRows++; return real.currentValueRows(...args); } };
});
vi.mock('@roadmap/health-core/merge', async (importOriginal) => {
  const real = await importOriginal<typeof import('@roadmap/health-core/merge')>();
  return { ...real, dayOf: (...args: Parameters<typeof real.dayOf>) => { calls.dayOf++; return real.dayOf(...args); } };
});

const NOW = '2026-11-01T00:00:00.000Z';
const PROFILE = { sex: 'male' as const, heightCm: 178, birthYear: 1960, birthMonth: 5 };

/** Ten years kept well: a weight and a blood pressure each month; a waist, a
 *  creatinine and a lab eGFR each quarter. */
function tenYears(): RoadmapFile {
  let file: RoadmapFile = createEmptyFile({ deviceId: 'test', now: NOW });
  file = { ...file, profile: { ...file.profile, ...PROFILE } };
  const add = (metricType: string, value: number, day: string) => {
    const result = placeMeasurement(file, { metricType, value, recordedAt: `${day}T00:00:00.000Z`, now: NOW });
    if (!result.ok) throw new Error(`seed refused ${metricType} ${day}`);
    file = result.file;
  };
  for (let month = 0; month < 120; month++) {
    const day = `${2016 + Math.floor(month / 12)}-${String((month % 12) + 1).padStart(2, '0')}-15`;
    add('weight', 80 + (month % 7), day);
    // A blood pressure is both numbers in one write (US-02 AC16).
    const half = (metricType: string, value: number) => ({ kind: 'measurement' as const, metricType, value, recordedAt: `${day}T00:00:00.000Z`, source: 'manual' as const });
    file = bulkAppendValues(file, [half('systolic_bp', 125 + (month % 9)), half('diastolic_bp', 80 + (month % 5))], NOW).file;
    if (month % 3 === 0) {
      add('waist', 92 + (month % 4), day);
      add('creatinine', 85 + (month % 6), day);
    }
  }
  return file;
}

async function open(file: RoadmapFile): Promise<void> {
  await new LocalStorageAdapter().write(ROADMAP_FILE_NAME, file, null);
  await initRoadmapStore(new LocalStorageAdapter());
}

beforeEach(() => {
  localStorage.clear();
  vi.mocked(trackProductEvent).mockClear();
  calls.valueRows = 0; calls.dayOf = 0;
});

describe('My health\'s worked-out rows over a ten-year record (US-62 AC21, US-73 AC7)', () => {
  it('read the record\'s current values once for waist-to-height and use the screen for eGFR', async () => {
    const file = tenYears();
    await open(file);
    calls.valueRows = 0;
    const series = loadDerivedSeries(PROFILE);
    expect(calls.valueRows).toBe(1);
    expect(series.whtr).toHaveLength(40);
    expect(series).toEqual({ whtr: whtrSeries(file) });
    const kidney = recordScreen(new Date(NOW), {})?.myData.egfr;
    expect(kidney?.value).toBeTruthy();
    expect(kidney).toEqual(egfrRow(file, NOW));
  });
});

describe('the measure count over a ten-year record (US-07 AC11)', () => {
  const pair = (day: string): ApiMeasurement[] => [
    { id: 's', metricType: 'systolic_bp', value: 120, recordedAt: `${day}T00:00:00.000Z`, createdAt: NOW } as ApiMeasurement,
    { id: 'd', metricType: 'diastolic_bp', value: 80, recordedAt: `${day}T00:00:00.000Z`, createdAt: NOW } as ApiMeasurement,
  ];

  it('looks each half\'s other half up in one pass over the record', async () => {
    await open(tenYears());
    calls.dayOf = 0;
    countMeasuresAdded(pair('2025-06-15')); // both halves on record: one count
    expect(vi.mocked(trackProductEvent).mock.calls).toEqual([['measurement_added', { measure: 'blood_pressure' }]]);
    // 240 pressures on record: one pass reads each day once, plus the two added rows.
    expect(calls.dayOf).toBeLessThanOrEqual(240 + 2);
  });

  it('counts nothing for a half whose other half is not on record', async () => {
    await open(tenYears());
    countMeasuresAdded([{ ...pair('2027-01-01')[0] }]);
    expect(trackProductEvent).not.toHaveBeenCalled();
  });
});

it('US-79 AC29 saves a changed medicine once and schedules no write for the same answer', async () => {
  const adapter = new LocalStorageAdapter();
  const store = await RoadmapStore.create(adapter);
  const write = vi.spyOn(adapter, 'write');
  const answer = { medicationKey: 'statin' as const, drugName: 'atorvastatin', doseValue: 10, doseUnit: 'mg' };
  expect(store.saveMedicine(answer, store.eraseIdentity)).toBe(true);
  await store.flush();
  expect(write).toHaveBeenCalledTimes(1);
  expect(store.saveMedicine(answer, store.eraseIdentity)).toBe(true);
  await store.flush();
  expect(write).toHaveBeenCalledTimes(1);
});
