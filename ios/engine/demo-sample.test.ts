/**
 * The simulator demo's synthetic record (ios/HealthRoadmap/App/DemoSample.swift, DEBUG only): it reads as a
 * record and fills My health: lipids with ApoB, HbA1c, blood pressure, weight, waist, creatinine, PSA, a lab eGFR,
 * two medicines, screening answers and a supplement, with plain rows and the record plan's cards.
 */
import { readCode } from '../../tests/source-code.mjs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readRecord } from './my-data';
import { screenJson } from './entry';

const swift = readCode(join(__dirname, '../HealthRoadmap/App/DemoSample.swift'));
const json = swift.slice(swift.indexOf('#"""\n') + 5, swift.indexOf('\n"""#'));
const NOW = '2026-12-09T09:00:00.000Z';

describe('the demo sample record', () => {
  it('reads as a record, synthetic and DEBUG-only', () => {
    expect(swift.startsWith('#if DEBUG')).toBe(true);
    expect(() => readRecord(json, NOW, 'demo')).not.toThrow();
  });

  it('fills My health: every asked row has a value, and the plan shows its cards and plain tiles', () => {
    const { myData, plan } = JSON.parse(screenJson(json, NOW, 'demo', '{}'));
    const value = (rows: Array<{ metric: string; latest: { value: string } | null }>, metric: string) => rows.find((r) => r.metric === metric)?.latest?.value;
    for (const metric of ['ldl', 'apob', 'total_cholesterol', 'hdl', 'triglycerides', 'lpa', 'hba1c', 'creatinine']) expect(value(myData.bloodTests, metric), metric).toBeTruthy();
    for (const metric of ['weight', 'waist', 'blood_pressure']) expect(value(myData.vitals, metric), metric).toBeTruthy();
    expect(value(myData.labTests, 'egfr')).toBe('88');
    expect(myData.psa.latest?.value, 'a PSA value, drawn as a plain Blood tests row').toBe('1.2');
    expect(myData.profile).toMatchObject({ sex: 'male', birthYear: 1972, height: '176' });
    const answers = myData.medications.flatMap((s: { groups: Array<{ fields: Array<{ key: string; value: string }> }> }) => s.groups.flatMap((g) => g.fields));
    expect(answers.find((f: { key: string }) => f.key === 'statin')).toMatchObject({ value: 'atorvastatin' });
    expect(answers.find((f: { key: string }) => f.key === 'ezetimibe')).toMatchObject({ value: 'yes' });
    expect(myData.supplements.active.map((s: { name: string }) => s.name)).toContain('Vitamin D3');
    expect(plan.tiles.map((t: { key: string }) => t.key)).toEqual(['whtr', 'bmi', 'ibw', 'protein', 'nonHdl']);
    // Non-HDL as on main: total cholesterol 4.5 less HDL 1.4, plain (no status).
    expect(plan.tiles.find((t: { key: string }) => t.key === 'nonHdl')).toMatchObject({ value: '3.1', unit: 'mmol/L' });
    expect(plan.tiles.find((t: { key: string }) => t.key === 'nonHdl').status).toBeUndefined();
    expect(plan.sections.length).toBeGreaterThan(0);
  });

  it('holds three colorectal tests: the latest and two past ones', () => {
    const { myData } = JSON.parse(screenJson(json, NOW, 'demo', '{}'));
    expect(myData.screeningHistory.colorectal.map((t: { date: string }) => t.date)).toEqual(['2025-09', '2024-09', '2023-08']);
  });

  it('holds screening answers', () => {
    expect(readRecord(json, NOW, 'demo').screenings).toMatchObject({ colorectalMethod: 'fit_annual', colorectalResult: 'normal', prostateDiscussion: 'will_screen' });
  });
});
