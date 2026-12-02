// US-73 AC15: the engine tells the app whether the lab eGFR's page links to creatinine,
// health-core's creatinineLinkShows over the record's active values.
import { describe, expect, it } from 'vitest';
import { myData, newRecord } from './my-data';
import type { RoadmapFile } from '../../packages/health-core/src/roadmap-file';

const NOW = '2026-10-15T12:00:00.000Z';
const lab = (id: string, metricName: string, value: number, unit: string, core: boolean, status = 'active') => ({
  id, metricName, ...(core ? { core: true } : null), value, unit, referenceLow: null, referenceHigh: null,
  recordedAt: '2026-10-01T00:00:00.000Z', createdAt: NOW, source: 'manual', status, correctsId: null,
});
const withLabs = (...labValues: ReturnType<typeof lab>[]) =>
  myData({ ...newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland'), labValues } as RoadmapFile, NOW);
const egfr = lab('e1', 'egfr', 72, 'mL/min/1.73m²', false);

describe('myData.creatinineLink (US-73 AC15)', () => {
  it('is true when creatinine has a value', () => {
    expect(withLabs(egfr, lab('c1', 'creatinine', 85, 'µmol/L', true)).creatinineLink).toBe(true);
  });

  it('is false with a lab eGFR and no creatinine value', () => {
    expect(withLabs(egfr).creatinineLink).toBe(false);
  });

  it('is false when the only creatinine was entered in error', () => {
    expect(withLabs(egfr, lab('c1', 'creatinine', 85, 'µmol/L', true, 'entered-in-error')).creatinineLink).toBe(false);
  });

  // The link and the creatinine row's value come from the same active rows, so they never part.
  it.each([
    ['a typed value', [egfr, lab('c1', 'creatinine', 85, 'µmol/L', true)]],
    ['a corrected value', [egfr, lab('c1', 'creatinine', 85, 'µmol/L', true, 'entered-in-error'),
      { ...lab('c2', 'creatinine', 88, 'µmol/L', true), correctsId: 'c1' }]],
    ['a value entered in error', [egfr, lab('c1', 'creatinine', 85, 'µmol/L', true, 'entered-in-error')]],
    ['no creatinine', [egfr]],
  ])('matches whether the creatinine row has a value: %s', (_, labs) => {
    const data = withLabs(...(labs as ReturnType<typeof lab>[]));
    const row = data.bloodTests.find((r) => r.metric === 'creatinine');
    expect(data.creatinineLink).toBe(row!.latest !== null);
  });
});
