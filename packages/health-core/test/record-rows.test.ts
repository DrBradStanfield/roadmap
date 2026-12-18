import { describe, expect, it } from 'vitest';
import { myData } from '../src/record-rows';
import { applyEdit, newRecord, readView } from '../../../ios/engine/my-data';
import { metricHistory } from '../../../ios/engine/my-data-forms';
import { readUnitChoices } from '../../../ios/engine/unit-choices';
import { planJson, screenJson } from '../../../ios/engine/entry';
import type { RoadmapFile } from '../src/roadmap-file';
import { NOW, edited, valueRows } from '../../../ios/engine/my-data.test-helpers';

describe('myData (AC5)', () => {
  it('carries the record\'s erase count, so every phone sees an erase (US-54 AC7)', () => {
    const file = newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland');
    expect(myData(file).eraseEpoch).toBe(0);
    expect(myData({ ...file, meta: { ...file.meta, eraseEpoch: 3 } }).eraseEpoch).toBe(3);
  });

  it('lists the web\'s vitals and blood tests, PSA left to screening (labels in sentence case, US-62 AC52)', () => {
    const data = myData(newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland'));
    expect(data.vitals.map((row) => row.metric)).toEqual(['weight', 'waist', 'blood_pressure']);
    expect(data.bloodTests.map((row) => row.metric)).toEqual(['hba1c', 'creatinine', 'apob', 'ldl', 'total_cholesterol', 'hdl', 'triglycerides', 'lpa']);
    expect(data.bloodTests.find((row) => row.metric === 'ldl')).toMatchObject({ label: 'LDL cholesterol', unit: 'mmol/L', latest: null });
  });

  it('shows the plan\'s current value, in the user\'s units', () => {
    let file = newRecord(NOW, 'phone', 'en-US', 'America/New_York');
    file = edited(file, { kind: 'add', metric: 'ldl', value: 100, day: '2026-09-01' }, { kind: 'add', metric: 'ldl', value: 130, day: '2026-10-01' });
    const ldl = myData(file).bloodTests.find((row) => row.metric === 'ldl');
    expect(ldl).toMatchObject({ unit: 'mg/dL', latest: { value: '130', day: '2026-10-01' } });
  });

  it('gives each row its trend: one active value a day, oldest first, in the user\'s units (US-25 AC17d)', () => {
    let file = newRecord(NOW, 'phone', 'en-US', 'America/New_York');
    file = edited(file,
      { kind: 'add', metric: 'ldl', value: 130, day: '2026-10-01' },
      { kind: 'add', metric: 'ldl', value: 100, day: '2026-09-01' },
      { kind: 'bloodPressure', systolic: 128, diastolic: 82, day: '2026-09-02', replace: false },
      { kind: 'bloodPressure', systolic: 121, diastolic: 78, day: '2026-10-02', replace: false });
    const wrong = valueRows(file).find((row) => row.metricType === 'ldl' && row.recordedAt.startsWith('2026-10-01'))!;
    file = edited(file, { kind: 'correct', id: wrong.id, value: 120 });
    const data = myData(file);
    // The corrected 130 is gone, its correction in its place.
    expect(data.bloodTests.find((row) => row.metric === 'ldl')!.trend.map(Math.round)).toEqual([100, 120]);
    expect(data.vitals.find((row) => row.metric === 'blood_pressure')!.trend).toEqual([128, 121]);
    expect(data.vitals.find((row) => row.metric === 'waist')!.trend).toEqual([]);
    // Metric units for the same record: mmol/L.
    const si = edited(file, { kind: 'units', unitSystem: 'si' });
    expect(myData(si).bloodTests.find((row) => row.metric === 'ldl')!.trend[0]).toBeCloseTo(2.59, 2);
  });

  it('shows the last 30 days in a row\'s trend, today and the 29 days before (US-25 AC17f)', () => {
    let file = newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland');
    // NOW is 2026-10-21: 2026-09-22 is the 30-day window's first day.
    const days = ['2026-08-01', '2026-08-15', '2026-09-01', '2026-09-21', '2026-09-22', '2026-10-05', '2026-10-21'];
    file = edited(file, ...days.map((day, i) => ({ kind: 'add' as const, metric: 'weight', value: 60 + i, day })));
    expect(myData(file, NOW).vitals.find((row) => row.metric === 'weight')!.trend).toEqual([64, 65, 66]);
  });

  it('falls back to the last seven readings, however old, with fewer than two in 30 days (US-25 AC17f)', () => {
    let file = newRecord(NOW, 'phone', 'en-US', 'America/New_York');
    const years = Array.from({ length: 9 }, (_, i) => `${2017 + i}-03-01`);
    file = edited(file, ...years.map((day, i) => ({ kind: 'add' as const, metric: 'ldl', value: 100 + i, day })));
    const ldl = () => myData(file, NOW).bloodTests.find((row) => row.metric === 'ldl')!.trend.map(Math.round);
    expect(ldl()).toEqual([102, 103, 104, 105, 106, 107, 108]);
    // One reading in the last 30 days is still fewer than two: the last seven, ending on it.
    file = edited(file, { kind: 'add', metric: 'ldl', value: 90, day: '2026-10-20' });
    expect(ldl()).toEqual([103, 104, 105, 106, 107, 108, 90]);
    // A second recent reading: only the last 30 days.
    file = edited(file, { kind: 'add', metric: 'ldl', value: 95, day: '2026-09-30' });
    expect(ldl()).toEqual([95, 90]);
  });

  it('shows and takes a test in its own units, the rest in the record\'s (US-25 AC17e)', () => {
    let file = newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland');
    const ldlInUs = { ldl: 'conventional' as const };
    // Typed in mg/dL because LDL is switched to US; the record keeps SI.
    file = edited(file, { kind: 'add', metric: 'weight', value: 80, day: '2026-09-01' });
    const typed = applyEdit(file, { kind: 'add', metric: 'ldl', value: 116, day: '2026-09-01' }, NOW, ldlInUs);
    if (!typed.ok) throw new Error(typed.message);
    file = typed.file;
    expect(valueRows(file).find((row) => row.metricType === 'ldl')!.value).toBeCloseTo(3.0, 1);
    const data = myData(file, NOW, ldlInUs);
    expect(data.bloodTests.find((row) => row.metric === 'ldl')).toMatchObject({ unit: 'mg/dL', latest: { value: '116' }, switchable: true });
    expect(data.vitals.find((row) => row.metric === 'weight')).toMatchObject({ unit: 'kg', switchable: true });
    expect(data.vitals.find((row) => row.metric === 'blood_pressure')).toMatchObject({ switchable: false });
    expect(data.bloodTests.find((row) => row.metric === 'lpa')).toMatchObject({ switchable: false });
    expect(data.psa).toMatchObject({ switchable: false });
    expect(metricHistory(file, 'ldl', NOW, ldlInUs).unit).toBe('mg/dL');
    // A correction is read in the row's units too.
    const ldlRow = valueRows(file).find((row) => row.metricType === 'ldl')!;
    const corrected = applyEdit(file, { kind: 'correct', id: ldlRow.id, value: 120 }, NOW, ldlInUs);
    if (!corrected.ok) throw new Error(corrected.message);
    expect(corrected.file.labValues.find((row) => row.correctsId === ldlRow.id)!.value).toBeCloseTo(3.1, 1);
  });

  it('keeps only real choices for switchable tests (US-25 AC17e)', () => {
    expect(readUnitChoices('{"ldl":"conventional","lpa":"conventional","weight":"imperial","x":"si"}')).toEqual({ ldl: 'conventional' });
    expect(readUnitChoices('not json')).toEqual({});
    expect(readUnitChoices(undefined)).toEqual({});
    expect(readUnitChoices('[1]')).toEqual({});
  });

  it('gives the plan the per-test units, and nothing changes without them (US-25 AC17e, US-77)', () => {
    const file = edited(newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland'),
      { kind: 'profile', sex: 'male', birthYear: 1970, height: 180 }, { kind: 'add', metric: 'weight', value: 80, day: '2026-09-01' },
      { kind: 'add', metric: 'ldl', value: 3.5, day: '2026-09-01' });
    const record = JSON.stringify(file);
    const plain = JSON.parse(planJson(record, NOW, 'phone'));
    expect(JSON.parse(planJson(record, NOW, 'phone', '{}'))).toEqual(plain);
    const ibw = (units: string) => JSON.parse(screenJson(record, NOW, 'phone', units)).plan.tiles.find((t: { key: string }) => t.key === 'ibw');
    expect(ibw('{}').unit).toBe('kg');
    expect(ibw('{"weight":"conventional"}').unit).toBe('lbs');
  });

  it('shows the profile, height in the user\'s units', () => {
    const file = edited(newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland'), { kind: 'profile', sex: 'female', birthYear: 1970, birthMonth: 4, height: 165 });
    expect(myData(file).profile).toEqual({ sex: 'female', birthYear: 1970, birthMonth: 4, height: '165', heightUnit: 'cm', feetInches: null, heightText: '165 cm', alcohol: null });
  });
});

// US-62 AC8/AC9, US-25 AC17: each row as the web's phone rows draw it (MyDataRows.tsx):
// "target · date" under the name, and the latest value with the previous one in brackets.
describe('myData rows: target and previous value (US-62 AC8, AC9)', () => {
  const rows = (data: ReturnType<typeof myData>) => new Map([...data.vitals, ...data.bloodTests].map((row) => [row.metric, row]));
  const adult = () => edited(newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland'),
    { kind: 'profile', sex: 'male', birthYear: 1970, height: 180 },
    { kind: 'add', metric: 'ldl', value: 2.9, day: '2026-09-01' },
    { kind: 'add', metric: 'ldl', value: 3.4, day: '2026-10-01' },
    { kind: 'add', metric: 'hba1c', value: 38, day: '2026-10-01' },
    { kind: 'bloodPressure', systolic: 128, diastolic: 82, day: '2026-09-02', replace: false },
    { kind: 'bloodPressure', systolic: 121, diastolic: 79, day: '2026-10-02', replace: false });

  it('gives the previous day\'s value beside the latest, in the row\'s units, and none with one reading', () => {
    const shown = rows(myData(adult(), NOW));
    expect(shown.get('ldl')).toMatchObject({ latest: { value: '3.4' }, previous: '2.9' });
    expect(shown.get('hba1c')).toMatchObject({ latest: { value: '38' }, previous: null });
    expect(shown.get('blood_pressure')).toMatchObject({ latest: { value: '121/79' }, previous: '128/82' });
    expect(shown.get('weight')).toMatchObject({ latest: null, previous: null });
    const us = rows(myData(adult(), NOW, { ldl: 'conventional' }));
    expect(us.get('ldl')).toMatchObject({ unit: 'mg/dL', latest: { value: '131' }, previous: '112' });
  });

  const idOf = (file: RoadmapFile, metric: string, day: string) =>
    valueRows(file).find((row) => row.metricType === metric && row.status === 'active' && row.recordedAt.startsWith(day))!.id;

  it('takes a corrected earlier day\'s new value as the previous one, never the struck row (US-04)', () => {
    const file = adult();
    const fixed = edited(file, { kind: 'correct', id: idOf(file, 'ldl', '2026-09-01'), value: 3.0 });
    expect(rows(myData(fixed, NOW)).get('ldl')).toMatchObject({ latest: { value: '3.4' }, previous: '3.0' });
  });

  it('reads a corrected latest day as its new value, with the day before as the previous one', () => {
    const file = adult();
    const fixed = edited(file, { kind: 'correct', id: idOf(file, 'ldl', '2026-10-01'), value: 3.5 });
    expect(rows(myData(fixed, NOW)).get('ldl')).toMatchObject({ latest: { value: '3.5', day: '2026-10-01' }, previous: '2.9' });
  });

  it('counts a day after today as the latest, as the web\'s rows do, while the trend leaves it out (US-25 AC17f)', () => {
    const file = adult();
    const held = file.labValues.find((row) => row.id === idOf(file, 'ldl', '2026-10-01'))!;
    const ahead = { ...file, labValues: [...file.labValues, { ...held, id: 'ahead-ldl', value: 3.8, recordedAt: '2026-10-23', createdAt: NOW }] };
    const ldl = rows(myData(ahead, NOW)).get('ldl');
    expect(ldl).toMatchObject({ latest: { value: '3.8', day: '2026-10-23' }, previous: '3.4' });
    expect(ldl?.trend).toEqual([2.9, 3.4]);
  });

  it('gives Lp(a)\'s previous value in the unit Lp(a) is shown in (US-05 AC2)', () => {
    const file = edited(adult(), { kind: 'add', metric: 'lpa', value: 100, day: '2026-09-01' }, { kind: 'add', metric: 'lpa', value: 150, day: '2026-10-01' });
    expect(rows(myData(file, NOW)).get('lpa')).toMatchObject({ unit: 'nmol/L', latest: { value: '150' }, previous: '100' });
    const mg = rows(myData(edited(file, { kind: 'lpaUnit', unit: 'mg/dL' }), NOW)).get('lpa');
    expect(mg).toMatchObject({ unit: 'mg/dL', latest: { value: '60.0' }, previous: '40.0' });
  });

  it('still gives a known minor\'s blood pressure its previous pair (US-07 AC6)', () => {
    const minor = rows(myData(edited(adult(), { kind: 'profile', birthYear: 2015 }), NOW)).get('blood_pressure');
    expect(minor).toMatchObject({ latest: { value: '121/79' }, previous: '128/82' });
  });

  it('shows the newest complete reading over a newer lone half, with the complete one before it (US-07 AC30)', () => {
    const file = adult();
    const sys = file.measurements.find((row) => row.id === idOf(file, 'systolic_bp', '2026-10-02'))!;
    const lone = { ...file, measurements: [...file.measurements, { ...sys, id: 'lone-sys', value: 135, recordedAt: '2026-10-20', createdAt: NOW }] };
    expect(rows(myData(lone, NOW)).get('blood_pressure')).toMatchObject({ latest: { value: '121/79', day: '2026-10-02' }, previous: '128/82' });
    expect(rows(myData(lone, NOW)).get('blood_pressure')?.trend).toEqual([128, 121]);
    // A full pair after it takes the last complete pair before it, skipping the half-pair day.
    const fixed = edited(lone, { kind: 'bloodPressure', systolic: 118, diastolic: 76, day: '2026-10-21', replace: false });
    expect(rows(myData(fixed, NOW)).get('blood_pressure')).toMatchObject({ latest: { value: '118/76' }, previous: '121/79' });
  });
});

// US-77 AC7: the record profile's rows carry the value, its day, the one before it and the trend. No target, cut-off,
// grade, colour, spoken grade or "cannot grade" note, whatever the value.
describe('myData rows: plain values, no target or grade (US-77 AC7)', () => {
  const adult = (birthYear = 1970) => edited(newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland'),
    { kind: 'profile', sex: 'male', birthYear, height: 180 },
    { kind: 'add', metric: 'ldl', value: 6.4, day: '2026-10-01' },
    { kind: 'add', metric: 'hba1c', value: 70, day: '2026-10-01' },
    { kind: 'add', metric: 'weight', value: 130, day: '2026-10-01' },
    { kind: 'add', metric: 'waist', value: 130, day: '2026-10-01' },
    { kind: 'add', metric: 'psa', value: 9, day: '2026-10-01' },
    { kind: 'bloodPressure', systolic: 185, diastolic: 121, day: '2026-10-02', replace: false });
  const graded = ['status', 'gradeWords', 'note'];

  it('no row carries a grade, spoken grade or note, high values and a known minor alike', () => {
    for (const file of [adult(), adult(2015)]) {
      for (const units of [{}, { ldl: 'conventional', hba1c: 'conventional' } as const]) {
        const data = myData(file, NOW, units);
        for (const row of [...data.vitals, ...data.bloodTests, data.psa]) {
          for (const key of graded) expect(row, `${row.metric}.${key}`).not.toHaveProperty(key);
        }
      }
    }
    const rows = myData(adult(), NOW);
    expect(rows.bloodTests.find((r) => r.metric === 'ldl')!.latest).toMatchObject({ value: '6.4' });
    expect(rows.vitals.find((r) => r.metric === 'blood_pressure')!.latest).toMatchObject({ value: '185/121' });
  });

  it('no core row carries a target or cut-off line, an adult and a known minor alike', () => {
    const lines = (file: RoadmapFile) => Object.fromEntries([...myData(file, NOW).vitals, ...myData(file, NOW).bloodTests, myData(file, NOW).psa].map((r) => [r.metric, r.target]));
    for (const file of [adult(), adult(2015)]) {
      expect(Object.keys(lines(file)).length).toBe(12);
      expect(Object.entries(lines(file)).filter(([, line]) => line !== null)).toEqual([]);
    }
  });

  it('the history page carries no grading note on a limit', () => {
    const limit = { ...adult(), measurements: adult().measurements.map((m) => (m.metricType === 'weight' ? { ...m, comparator: '>' } : m)) } as RoadmapFile;
    for (const row of metricHistory(limit, 'weight', NOW).rows) expect(row).not.toHaveProperty('note');
    for (const row of metricHistory(adult(), 'blood_pressure', NOW).rows) expect(row).not.toHaveProperty('note');
  });
});

// US-62 AC8, US-25 AC17: the lab tests beyond the core ones, as the web's Blood tests rows list
// them (MyDataRows.tsx labRows): one row per series, catalogue label, "Ref …" target, newest value
// and the one before it in the unit the lab printed.
describe('myData lab test rows (US-62 AC8, US-25 AC17)', () => {
  const lab = (id: string, metricName: string, value: number, unit: string, recordedAt: string, extra: Partial<RoadmapFile['labValues'][number]> = {}): RoadmapFile['labValues'][number] => ({
    id, metricName, value, unit, referenceLow: null, referenceHigh: null, recordedAt, createdAt: recordedAt, source: 'manual', status: 'active', correctsId: null, ...extra,
  });
  const withLabs = () => {
    const file = newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland');
    return { ...file, labValues: [
      lab('f1', 'ferritin', 80, 'µg/L', '2026-09-01T00:00:00.000Z', { referenceLow: 30, referenceHigh: 400 }),
      lab('f2', 'Ferritin', 112.456, 'ng/mL', '2026-10-01T00:00:00.000Z', { referenceLow: 30, referenceHigh: 500 }),
      lab('f0', 'ferritin', 999, 'µg/L', '2026-10-05T00:00:00.000Z', { status: 'entered-in-error' }),
      lab('s1', 'sodium', 140, 'mmol/L', '2026-10-01T00:00:00.000Z', { referenceHigh: 145 }),
      lab('z1', 'zinc_custom', 12, 'µmol/L', '2026-09-01T00:00:00.000Z'),
      lab('z2', 'zinc_custom', 80, 'µg/dL', '2026-10-01T00:00:00.000Z'),
    ] };
  };

  it('lists each series in the web\'s order, with its label, target, newest and previous value and unit', () => {
    const tests = myData(withLabs(), NOW).labTests;
    expect(tests.map((row) => row.label)).toEqual(['Sodium', 'Ferritin', 'Zinc Custom']);
    expect(tests[0]).toMatchObject({ metric: 'sodium', unit: 'mmol/L', target: 'Ref <145', latest: { id: 's1', value: '140', day: '2026-10-01' }, previous: null, switchable: false });
    // The entered-in-error row is left out; ng/mL reads as the catalogue's µg/L, so one unit.
    expect(tests[1]).toMatchObject({ metric: 'ferritin', unit: 'µg/L', target: 'Ref 30–500', latest: { id: 'f2', value: '112.46' }, previous: '80', trend: [80, 112.456] });
  });

  it('gives a series in more than one unit no previous value and no trend (US-21 AC3a), and grades none', () => {
    const tests = myData(withLabs(), NOW).labTests;
    expect(tests[2]).toMatchObject({ metric: 'zinc custom', unit: 'µg/dL', latest: { value: '80' }, previous: null, trend: [], target: null });
    expect(tests.every((row) => !('status' in row) && !('gradeWords' in row))).toBe(true);
  });

  it('reads a lab limit with its symbol and draws it on no trend, as the core rows (US-12 AC20)', () => {
    const file = withLabs();
    file.labValues.push(lab('s2', 'sodium', 150, 'mmol/L', '2026-10-10T00:00:00.000Z', { comparator: '>' }));
    const sodium = myData(file, NOW).labTests.find((row) => row.metric === 'sodium')!;
    expect(sodium).toMatchObject({ latest: { id: 's2', value: '> 150' }, previous: '140', trend: [140] });
  });

  it('a lab row with no unit, no range or an empty name never blanks My data (US-65)', () => {
    // Rows readers accept (readable-rows.ts: unit, references optional), as another build might write them.
    const file = withLabs();
    const odd = [
      { ...lab('n1', 'ferritin', 90, 'µg/L', '2026-10-15T00:00:00.000Z'), unit: null },
      { ...lab('n2', 'vitamin_b12', 300, 'pmol/L', '2026-10-15T00:00:00.000Z'), unit: undefined },
      lab('n3', '', 4, 'mmol/L', '2026-10-15T00:00:00.000Z', { referenceLow: null, referenceHigh: null }),
    ];
    const text = JSON.stringify({ ...file, labValues: [...file.labValues, ...odd] });
    const tests = myData(readView(text, NOW, 'phone'), NOW).labTests;
    expect(tests.find((row) => row.latest?.id === 'n1')).toMatchObject({ label: 'Ferritin', unit: '', latest: { value: '90' } });
    expect(tests.find((row) => row.latest?.id === 'n2')).toMatchObject({ unit: '', latest: { value: '300' } });
    expect(tests.find((row) => row.latest?.id === 'n3')).toMatchObject({ unit: 'mmol/L', target: null, latest: { value: '4' } });
    expect(tests.find((row) => row.metric === 'sodium')).toMatchObject({ latest: { value: '140' } });
  });

  it('never lists a core blood test as a lab test: it is a Blood tests row (US-66 AC8)', () => {
    const file = withLabs();
    file.labValues.push(lab('c1', 'ldl', 2.4, 'mmol/L', '2026-10-01T00:00:00.000Z', { core: true }));
    file.labValues.push(lab('c2', 'hdl', 1.5, 'mmol/L', '2026-10-01T00:00:00.000Z', { core: true, comparator: '>' }));
    const shown = myData(file, NOW);
    expect(shown.labTests.map((row) => row.metric)).toEqual(['sodium', 'ferritin', 'zinc custom']);
    expect(shown.bloodTests.find((row) => row.metric === 'ldl')!.latest).toMatchObject({ id: 'c1' });
    expect(shown.bloodTests.find((row) => row.metric === 'hdl')!.latest).toMatchObject({ id: 'c2', value: '> 1.5' });
  });

  it('is empty for a record with no lab tests', () => {
    expect(myData(newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland'), NOW).labTests).toEqual([]);
  });
});
