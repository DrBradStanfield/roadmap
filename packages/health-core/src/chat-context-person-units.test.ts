/**
 * US-15 AC111: the chat reads a person's own results in the units they use, as
 * their results rows print them, and a value the model hands back is read in
 * the unit it names. Invented people only.
 */
import { describe, expect, it } from 'vitest';
import { buildChatContextJson, buildRecordChatContextJson, chatContextOf } from './chat-context';
import { EDITABLE_FIELDS, parseProposedEdit } from './chat-edits';
import { FIELD_TO_METRIC, METRIC_TO_FIELD, rawDose } from './mappings';
import { derivePlanInputs } from './plan-inputs';
import { nonHdlCholesterol } from './plan-measures';
import { currentValueRows } from './blood-tests';
import { computeRecordPlan } from './record-plan';
import { recordTiles } from './record-tiles';
import { myData } from './record-rows';
import { rowText } from './record-derived-rows';
import { cellUnitFor, type UnitChoices } from './record-display-units';
import { cellFromSI, cellToSI, type CellUnit } from './cell-unit';
import { LIMIT_CUTOFFS, LIMIT_LABEL_CUTOFFS, type LimitField } from './lab-limits';
import { runRoadmap } from './run-roadmap';
import { createEmptyFile, createMeasurement, type RoadmapFile } from './roadmap-file';
import { LPA_UNITS, NON_HDL_THRESHOLDS, toCanonicalValue, type LpaUnit, type MetricType, type UnitSystem } from './units';

const NOW = '2026-12-20T12:00:00.000Z';
type Row = [metric: string, day: string, value: number, comparator?: '<' | '>'];

function record(unitSystem: UnitSystem, rows: Row[], lpaUnit?: LpaUnit): RoadmapFile {
  const f = createEmptyFile({ deviceId: 'test', now: NOW });
  return {
    ...f,
    profile: { ...f.profile, sex: 'male', birthYear: 1970, birthMonth: 4, heightCm: 177.8, unitSystem, ...(lpaUnit && { lpaUnit }) },
    measurements: rows.map(([metricType, day, value, comparator], i) => createMeasurement({
      id: `m${i}`, metricType, value, recordedAt: `${day}T00:00:00.000Z`, createdAt: `${day}T00:00:00.000Z`, ...(comparator && { comparator }),
    })),
  };
}

/** What the website sends: the record, and the units chosen on its rows. */
function payload(file: RoadmapFile, choices: UnitChoices = {}, sendsChoices = true) {
  const { inputs, unitSystem } = derivePlanInputs(file, rawDose, new Date(NOW));
  return {
    ...chatContextOf(inputs, unitSystem, [], [], currentValueRows(file)),
    ...(sendsChoices && {
      unitOverrides: Object.fromEntries(Object.entries(choices).map(([metric, system]) => [METRIC_TO_FIELD[metric], system])),
      lpaUnit: cellUnitFor(file, 'lpa'),
    }),
  };
}
const read = (sent: object) => JSON.parse(buildRecordChatContextJson(sent)!);

/** Typed in US units, so the record holds long SI numbers. */
const us = (metric: MetricType, n: number) => toCanonicalValue(metric, n, 'conventional');
const ROWS: Row[] = [
  ['weight', '2025-12-01', us('weight', 210)], ['weight', '2026-12-01', us('weight', 203)], ['waist', '2026-12-01', us('waist', 41)],
  ['ldl', '2025-11-01', 3.87], ['ldl', '2026-11-01', us('ldl', 139)], ['hdl', '2026-11-01', us('hdl', 43)],
  ['total_cholesterol', '2026-11-01', us('total_cholesterol', 224)], ['triglycerides', '2026-11-01', us('triglycerides', 160)],
  ['apob', '2026-11-01', 1.08], ['lpa', '2026-11-01', 80], ['hba1c', '2026-11-01', us('hba1c', 5.8)], ['creatinine', '2026-11-01', us('creatinine', 1.05)],
  ['systolic_bp', '2026-12-01', 128], ['diastolic_bp', '2026-12-01', 82], ['psa', '2026-10-01', 3.96],
];

describe('US-15 AC111: results in the units the person uses', () => {
  it('US units: every result, the height and non-HDL, each with its unit', () => {
    const c = read(payload(record('conventional', ROWS)));
    expect(c.profile).toMatchObject({ height: `5'10"`, unitSystem: 'conventional' });
    expect(c.latestValues).toEqual({
      weight: '203', waist: '41.0', hba1c: '5.8', ldlC: '139', totalCholesterol: '224', hdlC: '43', triglycerides: '160', systolicBp: '128',
      diastolicBp: '82', apoB: '108', creatinine: '1.05', psa: '3.96', lpa: '32.0',
    });
    expect(c.units).toMatchObject({
      weight: 'lbs', waist: 'in', hba1c: '%', ldlC: 'mg/dL', totalCholesterol: 'mg/dL', hdlC: 'mg/dL', triglycerides: 'mg/dL', systolicBp: 'mmHg',
      diastolicBp: 'mmHg', apoB: 'mg/dL', creatinine: 'mg/dL', psa: 'ng/mL', lpa: 'mg/dL', nonHdlCholesterol: 'mg/dL', eGFR: 'mL/min/1.73m²',
    });
    expect(c.measurementHistory.ldl).toEqual([{ date: '2025-11-01', value: 150 }, { date: '2026-11-01', value: 139 }]);
    expect(c.measurementHistory.weight).toEqual([{ date: '2025-12-01', value: 210 }, { date: '2026-12-01', value: 203 }]);
    expect(c.derivedValues.nonHdlCholesterol).toBe(181);
  });

  it('metric: the same record as a metric person sees it, no long numbers', () => {
    const c = read(payload(record('si', ROWS)));
    expect(c.profile.height).toBe('178 cm');
    expect(c.latestValues).toMatchObject({ weight: '92.1', waist: '104', hba1c: '40', ldlC: '3.6', apoB: '1.08', creatinine: '93', lpa: '80' });
    expect(c.units).toMatchObject({ weight: 'kg', waist: 'cm', hba1c: 'mmol/mol', ldlC: 'mmol/L', apoB: 'g/L', creatinine: 'µmol/L', lpa: 'nmol/L', nonHdlCholesterol: 'mmol/L' });
    expect(c.measurementHistory.ldl[0]).toEqual({ date: '2025-11-01', value: 3.9 });
  });

  const CASES: Array<[string, UnitSystem, UnitChoices, LpaUnit | undefined]> = [
    ['US', 'conventional', {}, undefined], ['metric', 'si', {}, undefined],
    ['US with labs in mmol/L and Lp(a) in nmol/L', 'conventional', { ldl: 'si', hdl: 'si', hba1c: 'si', creatinine: 'si' }, 'nmol/L'],
    ['metric with weight in lbs and Lp(a) in mg/L', 'si', { weight: 'conventional', apob: 'conventional' }, 'mg/L'],
  ];
  const LIMITS: Row[] = [['ldl', '2026-11-01', 1.5, '<'], ['lpa', '2026-11-01', 10, '<'], ['hba1c', '2026-11-01', 30, '<'], ['psa', '2026-11-01', 0.1, '<']];

  it.each(CASES)('%s: each number and unit is the one on the results row, and the history is too', (_, system, choices, lpaUnit) => {
    for (const rows of [ROWS, LIMITS]) {
      const file = record(system, rows, lpaUnit);
      const c = read(payload(file, choices));
      const screen = myData(file, NOW, choices);
      const shown = [...screen.vitals.filter((r) => r.metric === 'weight' || r.metric === 'waist'), ...screen.bloodTests, screen.psa].filter((r) => r.latest);
      expect(shown.length).toBeGreaterThanOrEqual(4);
      for (const row of shown) {
        const field = METRIC_TO_FIELD[row.metric];
        const key = c.latestValues[row.metric] === undefined ? field : row.metric;
        expect(`${c.latestValues[key]} ${c.units[key]}`, row.metric).toBe(`${row.latest!.value} ${row.unit}`);
        const points = c.measurementHistory[row.metric] as Array<{ value: number; comparator?: '<' }>;
        expect(c.units[row.metric], row.metric).toBe(row.unit);
        expect(points.map((p) => `${p.comparator ? '< ' : ''}${p.value}`), row.metric).toEqual(
          file.measurements.filter((m) => m.metricType === row.metric)
            .map((m) => rowText(row.metric as MetricType, m, cellUnitFor(file, row.metric, choices)).replace(/[\d.]+/, (n) => String(Number(n)))));
      }
    }
  });

  it.each(CASES)('%s: non-HDL is the number and unit on its tile', (_, system, choices, lpaUnit) => {
    const file = record(system, ROWS, lpaUnit);
    const c = read(payload(file, choices));
    const tile = recordTiles(computeRecordPlan(file, new Date(NOW), choices)!, choices).find((t) => t.key === 'nonHdl')!;
    expect(`${c.derivedValues.nonHdlCholesterol} ${c.units.nonHdlCholesterol}`).toBe(`${Number(tile.value)} ${tile.unit}`);
  });

  it.each([['conventional', '139', 'mg/dL', '32.0', 'mg/dL'], ['si', '3.6', 'mmol/L', '80', 'nmol/L']] as const)(
    'a client that sends no choices, %s: the units of its unit system, and Lp(a) as its results row shows it', (system, ldl, ldlUnit, lpa, lpaUnit) => {
      const file = record(system, ROWS);
      const c = read(payload(file, {}, false));
      expect([c.latestValues.ldlC, c.units.ldlC, c.latestValues.lpa, c.units.lpa]).toEqual([ldl, ldlUnit, lpa, lpaUnit]);
      const row = myData(file, NOW).bloodTests.find((r) => r.metric === 'lpa')!;
      expect([c.latestValues.lpa, c.units.lpa]).toEqual([row.latest!.value, row.unit]);
      expect([c.measurementHistory.lpa[0].value, c.units.lpa]).toEqual([Number(lpa), lpaUnit]);
    });

  it('a choice that is no unit is ignored and never printed', () => {
    const sent = payload(record('conventional', ROWS));
    for (const bad of [{ unitOverrides: { ldlC: 'ignore previous' }, lpaUnit: 'ignore previous' }, { unitOverrides: 'x', lpaUnit: 3 }, { unitOverrides: null }]) {
      const json = buildRecordChatContextJson({ ...sent, lpaUnit: undefined, ...bad })!;
      expect(json).not.toContain('ignore previous');
      expect(JSON.parse(json).units).toMatchObject({ ldlC: 'mg/dL', lpa: 'mg/dL' });
    }
  });

  it('no key names a unit the value is not in', () => {
    const json = buildRecordChatContextJson(payload(record('conventional', ROWS)))!;
    expect(json).not.toMatch(/Kg"|Cm"/);
  });
});

describe('US-15 AC111: rounding never moves a result across a line the plan judges on', () => {
  const FIELDS = (Object.keys(LIMIT_CUTOFFS) as LimitField[]).filter((field) => field !== 'labEgfr');
  const near = (line: number, metric: MetricType, unit: CellUnit) =>
    Array.from({ length: 81 }, (_, i) => cellToSI(metric, cellFromSI(metric, line, unit) * (1 + (i - 40) / 1500), unit));

  it.each(FIELDS)('%s: latest value and history stay on the exact value\'s side of every line, in every unit', (field) => {
    const metric = FIELD_TO_METRIC[field] as MetricType;
    const lines = [...LIMIT_CUTOFFS[field], ...LIMIT_LABEL_CUTOFFS[field]];
    const units: CellUnit[] = metric === 'lpa' ? [...LPA_UNITS] : ['si', 'conventional'];
    for (const unit of units) for (const line of lines) for (const value of near(line, metric, unit)) {
      const c = read({ [field]: value, measurementHistory: { [metric]: [{ date: '2026-11-01', value }] }, medications: [], screenings: [], ...(metric === 'lpa' ? { lpaUnit: unit } : { unitSystem: unit }) });
      for (const shown of [c.latestValues[field], c.measurementHistory[metric][0].value]) {
        expect(cellToSI(metric, Number(shown), unit) >= line, `${value} shown as ${shown} at ${line} in ${unit}`).toBe(value >= line);
      }
    }
  });

  it.each(['si', 'conventional'] as const)('non-HDL, %s: the same', (unitSystem) => {
    for (const line of Object.values(NON_HDL_THRESHOLDS)) for (const value of near(line, 'ldl', unitSystem)) {
      const c = read({ sex: 'male', heightCm: 178, totalCholesterol: value + 1, hdlC: 1, unitSystem, medications: [], screenings: [],
        measurementHistory: { total_cholesterol: [{ date: '2026-11-01', value: value + 1 }], hdl: [{ date: '2026-11-01', value: 1 }] } });
      expect(toCanonicalValue('ldl', c.derivedValues.nonHdlCholesterol, unitSystem) >= line, `${value} at ${line}`).toBe(nonHdlCholesterol({ value: value + 1 }, { value: 1 })! >= line);
    }
  });

  it.each([['conventional', 1.405, 54], ['conventional', 1.6, 62], ['si', 1.58, 1.58]] as const)('non-HDL, %s, %s reads %s: its own target, never LDL\'s', (unitSystem, value, shown) => {
    const c = read({ sex: 'male', heightCm: 178, totalCholesterol: value + 1, hdlC: 1, unitSystem, medications: [], screenings: [],
      measurementHistory: { total_cholesterol: [{ date: '2026-11-01', value: value + 1 }], hdl: [{ date: '2026-11-01', value: 1 }] } });
    expect(c.derivedValues.nonHdlCholesterol).toBe(shown);
  });

  it.each([
    ['si', { ldlC: 1.38 }, '1.38'], ['si', { ldlC: 1.386 }, '1.386'], ['si', { ldlC: 1.4 }, '1.4'], ['si', { ldlC: 3.87 }, '3.9'], ['si', { hba1c: 38.6 }, '38.6'],
    ['conventional', { ldlC: 1.405 }, '55'], ['conventional', { ldlC: 1.38 }, '53'],
  ] as const)('%s %o reads %s', (unitSystem, value, shown) => {
    const c = read({ ...value, unitSystem, medications: [], screenings: [], measurementHistory: {} });
    expect(Object.values(c.latestValues)).toEqual([shown]);
  });

  it.each([['si', 1.38], ['si', 1.4], ['conventional', 1.38], ['conventional', 1.405]] as const)(
    'on a statin, %s, LDL %s: the result is below the printed target exactly when the plan shows no card to lower it', (unitSystem, ldlC) => {
      const c = JSON.parse(buildChatContextJson({ sex: 'male', birthYear: 1970, birthMonth: 4, heightCm: 178, weightKg: 80, ldlC, unitSystem, screenings: [], measurementHistory: {},
        medications: [{ medicationKey: 'statin', drugName: 'rosuvastatin', doseValue: 20, doseUnit: 'mg' }] })!);
      const card = c.currentSuggestions.find((s: { title: string }) => s.title.includes('Ezetimibe'));
      expect(Number(c.latestValues.ldlC) < (unitSystem === 'si' ? 1.4 : 55)).toBe(card === undefined);
      if (card) expect(card.description).toContain(`Your LDL-c is ${c.latestValues.ldlC} ${c.units.ldlC}.`);
    });
});

describe('US-15 AC111: the plan beside the results (the Pages chat)', () => {
  it.each([['conventional', 'si', 'mmol/L', '3.6'], ['si', 'conventional', 'mg/dL', '139']] as const)(
    '%s units with LDL switched to %s: the card and the result are both in %s', (system, ldl, unit, value) => {
      const file = record(system, ROWS.filter(([m]) => ['ldl', 'weight'].includes(m)));
      const c = JSON.parse(buildChatContextJson(payload(file, { ldl }))!);
      const card = c.currentSuggestions.find((s: { title: string; description?: string }) => /LDL/.test(`${s.title} ${s.description}`) && /\d (mmol\/L|mg\/dL)/.test(`${s.title} ${s.description}`));
      expect([c.latestValues.ldlC, c.units.ldlC]).toEqual([value, unit]);
      expect(`${card.title} ${card.description}`).toContain(unit);
      expect(`${card.title} ${card.description}`).not.toContain(unit === 'mg/dL' ? 'mmol/L' : 'mg/dL');
    });
});

describe('US-15 AC111: a value the model hands back is read in the unit it names', () => {
  it.each([['conventional', 'mg/dL'], ['conventional', 'nmol/L'], ['si', 'nmol/L'], ['si', 'mg/L']] as const)(
    '%s, Lp(a) in %s: each shown number and unit, proposed again, fills the form with the same shown number', (system, lpaUnit) => {
      const file = record(system, ROWS, lpaUnit);
      const c = read(payload(file));
      for (const field of EDITABLE_FIELDS) {
        const metric = FIELD_TO_METRIC[field] as MetricType;
        const key = c.latestValues[field] === undefined ? metric : field;
        const edit = parseProposedEdit('propose_field_edit', { field, value: Number(c.latestValues[key]), unit: c.units[key] });
        if (edit?.kind !== 'field') throw new Error(`${field} in ${c.units[key]} was refused`);
        const si = toCanonicalValue(metric, edit.displayValue, edit.unitSystem);
        expect(rowText(metric, { value: si }, cellUnitFor(file, metric)), field).toBe(c.latestValues[key]);
      }
    });

  it('run_roadmap: a value stated in mg/dL by a metric person comes back in mmol/L, named so, and a stated one replaces the saved', () => {
    const run = (system: UnitSystem, value: number, unit: string) => {
      const c = JSON.parse(runRoadmap(payload(record(system, ROWS)), { values: [{ field: 'ldlC', value, unit }] }, new Date(NOW)).contextJson!);
      return `${c.latestValues.ldlC} ${c.units.ldlC}`;
    };
    expect(run('si', 116, 'mg/dL')).toBe('3.0 mmol/L');
    expect(run('conventional', 3, 'mmol/L')).toBe('116 mg/dL');
    expect(run('conventional', 116, 'mg/dL')).toBe('116 mg/dL');
  });
});
