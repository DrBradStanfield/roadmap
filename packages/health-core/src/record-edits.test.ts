/**
 * US-31 — the write half of the agent contract.
 *
 * These functions are the ONLY place the agent-access.md write rules are
 * enforced (AC1), so the CLI and the future remote MCP server cannot drift
 * apart. Every test below names the rule it pins.
 */
import { describe, it, expect } from 'vitest';
import { appendLabValue, appendMeasurement, correctValue } from './record-edits';
import { createCoreRow } from './blood-tests';
import { createEmptyFile, createMeasurement, type FileLabValue, type FileMeasurement, type RoadmapFile } from './roadmap-file';
import { mergeFiles } from './merge';
import { UNIT_DEFS, type MetricType } from './units';
import { METRIC_TYPES } from './validation';
import { migrateFile } from './migrate';

const CTX = { deviceId: 'us31_test', now: '2026-09-01T09:00:00Z' };
const NOW = '2026-09-01T09:00:00Z';

function base(): RoadmapFile {
  const file = createEmptyFile(CTX);
  Object.assign(file.profile, { sex: 'male', birthYear: 1971, heightCm: 178, unitSystem: 'si' });
  // An LDL, stored as every blood test is: a core row in labValues (US-66 AC1).
  file.labValues.push(createCoreRow({
    id: 'm1', metric: 'ldl', value: 3.4, recordedAt: '2026-07-14',
    createdAt: '2026-07-14T08:00:00Z', source: 'lab_import',
  }));
  file.labValues.push({
    id: 'l1', metricName: 'ferritin', value: 210, unit: 'ug/L', referenceLow: null, referenceHigh: null,
    recordedAt: '2026-07-14', createdAt: '2026-07-14T08:00:00Z', source: 'lab_import',
    status: 'active', correctsId: null,
  });
  return file;
}

/** The active core rows: the blood tests the plan reads (US-66). */
const coreRows = (file: RoadmapFile) => file.labValues.filter((r) => r.core);

/** The success branch, or a failed expectation naming why it was rejected. */
function ok<T>(result: { ok: true; file: RoadmapFile; row: T } | { ok: false; message: string }) {
  if (!result.ok) throw new Error(`expected success, got rejection: ${result.message}`);
  return result;
}

describe('US-31 AC1 — pure functions: the input file is never mutated', () => {
  it('returns a new file and leaves the original byte-identical', () => {
    const file = base();
    const before = JSON.stringify(file);

    const added = ok(appendMeasurement(file, { metricType: 'hdl', value: 1.2, now: NOW }));
    const corrected = ok(correctValue(added.file, { id: 'm1', newValue: 2.1, now: NOW }));
    const lab = ok(appendLabValue(corrected.file, { metricName: 'tsh', value: 2.3, unit: 'mIU/L', now: NOW }));

    expect(JSON.stringify(file)).toBe(before);
    expect(added.file).not.toBe(file);
    expect(coreRows(lab.file).length).toBe(3);
    // The corrected row on the ORIGINAL is untouched — the flip happened on a copy.
    expect(file.labValues[0].status).toBe('active');
  });
});

describe('US-31 AC2 — one active row per (metric, day) slot', () => {
  it('rejects an append into an occupied slot and names the row holding it', () => {
    const result = appendMeasurement(base(), { metricType: 'ldl', value: 2.1, recordedAt: '2026-07-14', now: NOW });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('slot-occupied');
    expect((result.existing as FileMeasurement).id).toBe('m1');
    expect((result.existing as FileMeasurement).value).toBe(3.4);
  });

  it('slots on the calendar day, so the same metric on another day is fine', () => {
    const result = ok(appendMeasurement(base(), { metricType: 'ldl', value: 2.1, recordedAt: '2026-08-14', now: NOW }));
    expect(coreRows(result.file).filter((m) => m.status === 'active').length).toBe(2);
  });

  it('an entered-in-error row does not hold its slot', () => {
    const file = base();
    file.labValues[0] = { ...file.labValues[0], status: 'entered-in-error' };
    const result = ok(appendMeasurement(file, { metricType: 'ldl', value: 2.1, recordedAt: '2026-07-14', now: NOW }));
    expect(result.row.value).toBe(2.1);
  });

  it('files a spaced, Title-cased test name under its catalogue key (AC5)', () => {
    const added = ok(appendLabValue(base(), { metricName: 'Vitamin D', value: 88, unit: 'nmol/L', recordedAt: '2026-08-14', now: NOW }));
    expect(added.row.metricName).toBe('vitamin_d');
    const again = appendLabValue(added.file, { metricName: 'vitamin_d', value: 92, unit: 'nmol/L', recordedAt: '2026-08-14', now: NOW });
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.reason).toBe('slot-occupied');
  });

  it('lab slots collide across spellings of the same catalogued test', () => {
    const file = ok(appendLabValue(base(), { metricName: 'Gamma GT', value: 31, unit: 'U/L', recordedAt: '2026-08-14', now: NOW })).file;
    const again = appendLabValue(file, { metricName: 'ggt', value: 33, unit: 'U/L', recordedAt: '2026-08-14', now: NOW });
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.reason).toBe('slot-occupied');
  });
});

describe('US-31 AC3 — a correction appends and keeps the original date', () => {
  it('appends a correcting measurement and flips the old row (one-way)', () => {
    const result = ok(correctValue(base(), { id: 'm1', newValue: 2.1, now: NOW }));
    const old = result.file.labValues.find((m) => m.id === 'm1')!;
    const row = result.row as FileMeasurement;

    expect(old.status).toBe('entered-in-error');
    expect(row.correctsId).toBe('m1');
    expect(row.recordedAt).toBe('2026-07-14'); // the value changed, never the date
    expect(row.createdAt).toBe(NOW);
    expect(row.source).toBe('manual_correction');
    expect(row.status).toBe('active');
    expect(row.value).toBe(2.1);
    expect(row.id).not.toBe('m1');
  });

  it('corrects a lab value, keeping its unit, references and date', () => {
    const result = ok(correctValue(base(), { id: 'l1', newValue: 96, now: NOW }));
    const row = result.row as FileLabValue;
    expect(row.metricName).toBe('ferritin');
    expect(row.unit).toBe('ug/L');
    expect(row.recordedAt).toBe('2026-07-14');
    expect(row.correctsId).toBe('l1');
    expect(result.file.labValues.find((l) => l.id === 'l1')!.status).toBe('entered-in-error');
  });

  it('refuses an unknown id and an already-superseded row', () => {
    const missing = correctValue(base(), { id: 'nope', newValue: 2.1, now: NOW });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.reason).toBe('not-found');

    const once = ok(correctValue(base(), { id: 'm1', newValue: 2.1, now: NOW })).file;
    const twice = correctValue(once, { id: 'm1', newValue: 2.4, now: NOW });
    expect(twice.ok).toBe(false);
    if (!twice.ok) expect(twice.reason).toBe('not-active');
  });

  it('range-checks the corrected value too', () => {
    const result = correctValue(base(), { id: 'm1', newValue: 9999, now: NOW });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain('12.9');
  });
});

describe('US-31 AC4 — measurement ranges, lab values as reported', () => {
  it('rejects an out-of-range measurement with the range in the message', () => {
    const result = appendMeasurement(base(), { metricType: 'ldl', value: 9999, now: NOW });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('out-of-range');
    expect(result.message).toContain('12.9');
  });

  it('rejects an unknown metric name', () => {
    const result = appendMeasurement(base(), { metricType: 'unicorn_index', value: 1, now: NOW });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('unknown-metric');
  });

  it('rejects a value that is not a finite number', () => {
    const result = appendMeasurement(base(), { metricType: 'ldl', value: Number.NaN, now: NOW });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('invalid-value');
  });

  it('accepts a lab value the app has no range for', () => {
    const result = ok(appendLabValue(base(), { metricName: 'ferritin', value: 9999, unit: 'ug/L', recordedAt: '2026-08-14', now: NOW }));
    expect((result.row as FileLabValue).value).toBe(9999);
  });

  it('US-21 AC7 — the assistant tools’ door still needs a unit: empty or blank is refused, as before the 1.0.2 review', () => {
    for (const unit of ['', '   ']) {
      for (const metricName of ['INR', 'ferritin']) {
        expect(appendLabValue(base(), { metricName, value: 1.1, unit, recordedAt: '2026-08-14', now: NOW }), `${metricName} "${unit}"`)
          .toMatchObject({ ok: false, reason: 'invalid-value' });
      }
    }
  });
});

describe('US-31 AC5 — catalogue keys (agent-access rule 10)', () => {
  it('stores the catalogue key, not the reported spelling', () => {
    const result = ok(appendLabValue(base(), { metricName: 'Free T4', value: 15, unit: 'pmol/L', now: NOW }));
    expect((result.row as FileLabValue).metricName).toBe('ft4');
  });

  it('keeps an uncatalogued name, folded to lower case so its spellings share a slot', () => {
    const result = ok(appendLabValue(base(), { metricName: 'Unobtainium', value: 1, unit: 'U/L', now: NOW }));
    expect((result.row as FileLabValue).metricName).toBe('unobtainium');
  });

  it('files a core metric as its core row (US-66 AC6; it was refused before)', () => {
    const result = ok(appendLabValue(base(), { metricName: 'ldl', value: 2.1, unit: 'mmol/L', now: NOW }));
    expect(result.row).toMatchObject({ metricName: 'ldl', unit: 'mmol/L', value: 2.1, core: true });
  });
});

describe('US-31 AC6 — clocks (agent-access rule 6)', () => {
  it('stamps meta.updatedAt with the row clock and touches nothing else in meta', () => {
    const file = base();
    const result = ok(appendMeasurement(file, { metricType: 'hdl', value: 1.2, now: NOW }));
    expect(result.file.meta.updatedAt).toBe(NOW);
    expect(result.row.createdAt).toBe(NOW);
    expect(result.file.meta.lamport).toBe(file.meta.lamport);
    expect(result.file.meta.eraseEpoch).toBe(file.meta.eraseEpoch);
    expect(result.file.meta.lastDeviceId).toBe(file.meta.lastDeviceId);
    expect(result.file.meta.createdAt).toBe(file.meta.createdAt);
  });

  it('the bump is what stops the load clamp rewinding the new row', () => {
    const file = base();
    file.meta.createdAt = '2026-07-01T00:00:00Z';
    file.meta.updatedAt = '2026-07-01T00:00:00Z'; // a stale anchor
    const result = ok(appendMeasurement(file, { metricType: 'hdl', value: 1.2, now: NOW }));
    const reloaded = migrateFile(JSON.parse(JSON.stringify(result.file)), CTX);
    expect(reloaded.labValues.find((m) => m.id === result.row.id)!.createdAt).toBe(NOW);
  });

  it('defaults recordedAt to the day of the write and refuses a future date', () => {
    const result = ok(appendMeasurement(base(), { metricType: 'hdl', value: 1.2, now: NOW }));
    expect(result.row.recordedAt.slice(0, 10)).toBe('2026-09-01');

    const future = appendMeasurement(base(), { metricType: 'hdl', value: 1.2, recordedAt: '2026-09-02', now: NOW });
    expect(future.ok).toBe(false);
    if (!future.ok) expect(future.reason).toBe('future-date');

    const malformed = appendMeasurement(base(), { metricType: 'hdl', value: 1.2, recordedAt: 'yesterday', now: NOW });
    expect(malformed.ok).toBe(false);
    if (!malformed.ok) expect(malformed.reason).toBe('invalid-date');
  });
});

describe('US-31 AC9 — the edited file is already canonical', () => {
  /** Every op result, put back through the boundary the app reads it with. */
  const results = () => [
    ok(appendMeasurement(base(), { metricType: 'hdl', value: 1.2, now: NOW })).file,
    ok(appendMeasurement(base(), { metricType: 'ldl', value: 2.1, recordedAt: '2026-08-14', now: NOW })).file,
    ok(appendLabValue(base(), { metricName: 'TSH', value: 2.3, unit: 'mIU/L', now: NOW })).file,
    ok(correctValue(base(), { id: 'm1', newValue: 2.1, now: NOW })).file,
    ok(correctValue(base(), { id: 'l1', newValue: 96, now: NOW })).file,
  ];

  it('migrate + self-merge changes no clinical row', () => {
    for (const file of results()) {
      const round = mergeFiles(migrateFile(JSON.parse(JSON.stringify(file)), CTX), file, CTX);
      expect(sortById(round.measurements)).toEqual(sortById(file.measurements));
      expect(sortById(round.labValues)).toEqual(sortById(file.labValues));
    }
  });

  it('two devices editing different slots from one base keep both edits', () => {
    const start = base();
    const a = ok(appendMeasurement(start, { metricType: 'hdl', value: 1.2, now: NOW })).file;
    const b = ok(appendMeasurement(start, { metricType: 'weight', value: 92.4, now: NOW })).file;

    const merged = mergeFiles(a, b, CTX);
    const active = [...merged.measurements.map((m) => ({ ...m, metric: m.metricType })), ...coreRows(merged).map((m) => ({ ...m, metric: m.metricName }))]
      .filter((m) => m.status === 'active');
    expect(active.map((m) => m.metric).sort()).toEqual(['hdl', 'ldl', 'weight']);
    expect(mergeFiles(b, a, CTX).measurements.length).toBe(merged.measurements.length);
    expect(mergeFiles(b, a, CTX).labValues.length).toBe(merged.labValues.length);
  });

  it('two devices editing the SAME slot converge on one active row, losing neither', () => {
    const start = base();
    const a = ok(appendMeasurement(start, { metricType: 'hdl', value: 1.2, now: '2026-09-01T09:00:00Z' })).file;
    const b = ok(appendMeasurement(start, { metricType: 'hdl', value: 1.3, now: '2026-09-01T10:00:00Z' })).file;

    const merged = mergeFiles(a, b, CTX);
    const hdl = merged.labValues.filter((m) => m.metricName === 'hdl');
    expect(hdl.length).toBe(2);
    expect(hdl.filter((m) => m.status === 'active').length).toBe(1);
    expect(mergeFiles(b, a, CTX).labValues.filter((m) => m.status === 'active').map((m) => m.id).sort())
      .toEqual(merged.labValues.filter((m) => m.status === 'active').map((m) => m.id).sort());
  });
});

function sortById<T extends { id: string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

describe('US-31 AC5 — units are resolved here, not in the CLI (F1)', () => {
  it('converts a value given in the other unit system', () => {
    const si = ok(appendMeasurement(base(), { metricType: 'ldl', value: 81, unit: 'mg/dL', recordedAt: '2026-08-14', now: NOW }));
    expect(si.row.value).toBeCloseTo(81 / 38.67, 9);

    const asIs = ok(appendMeasurement(base(), { metricType: 'ldl', value: 2.1, unit: 'mmol/L', recordedAt: '2026-08-14', now: NOW }));
    expect(asIs.row.value).toBe(2.1);
  });

  it('refuses a unit that is neither of the metric’s two, rather than guessing', () => {
    const result = appendMeasurement(base(), { metricType: 'weight', value: 203, unit: 'stone', now: NOW });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('unknown-unit');
    expect(result.message).toContain('kg or lbs');
  });

  it('range-checks the CONVERTED value, not the typed one', () => {
    // 9999 lbs is 4535 kg — out of range only after conversion.
    const result = appendMeasurement(base(), { metricType: 'weight', value: 9999, unit: 'lbs', now: NOW });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('out-of-range');
  });

  it('converts a correction against the corrected row’s own metric', () => {
    const file = base();
    file.measurements.push(createMeasurement({
      id: 'w1', metricType: 'weight', value: 95, recordedAt: '2026-08-20',
      createdAt: '2026-08-20T08:00:00Z', source: 'manual',
    }));
    const result = ok(correctValue(file, { id: 'w1', newValue: 203, unit: 'lbs', now: NOW }));
    expect(result.row.value).toBeCloseTo(203 / 2.20462, 4);
    expect(result.row.value).toBeCloseTo(92.08, 2);
  });

  // Superseded by US-21 phase 3: a lab value no longer "keeps its reported
  // unit", it is stored in the catalogue's SI unit, so a unit on a correction
  // now CONVERTS. The refusal survives for the spelling the catalogue does not
  // know for that test — mg/L is not a ferritin unit — which is the case this
  // test was really protecting: a silently mis-scaled value.
  it('refuses a lab-value correction in a unit the catalogue does not know for that test (US-21 phase 3)', () => {
    const result = correctValue(base(), { id: 'l1', newValue: 96, unit: 'mg/L', now: NOW });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('unknown-unit');
  });
});

describe('US-31 AC5 — a core metric is a core metric in any spelling (F2)', () => {
  it('refuses Height without mutation and directs recovery to update_profile heightCm', () => {
    const file = base();
    const before = JSON.stringify(file);
    const result = appendLabValue(file, { metricName: 'Height', value: 180, unit: 'cm', now: NOW });
    expect(result.ok).toBe(false);
    expect(JSON.stringify(file)).toBe(before);
    if (result.ok) return;
    expect(result.reason).toBe('core-metric');
    expect(result.message).toContain('heightCm');
    expect(result.message).toContain('update_profile');
    expect(result.message).not.toContain('write it as a measurement');
  });

  // US-66 AC6: a recognized core alias was refused ("write it as a measurement"); it now files the core row.
  it.each([
    ['LDL-C', 'ldl', 3, 'mmol/L'], ['lDl-c', 'ldl', 3, 'mmol/L'], ['A1C', 'hba1c', 5.5, '%'], ['Apo B', 'apob', 1, 'g/L'],
    ['hemoglobin_a1c', 'hba1c', 40, 'mmol/mol'], ['Serum Creatinine', 'creatinine', 80, 'umol/L'],
  ] as const)('files a recognized core alias %s as the core %s row, without changing the record', (name, metric, value, unit) => {
    const file = base();
    const before = JSON.stringify(file);
    const result = ok(appendLabValue(file, { metricName: name, value, unit, now: NOW }));
    expect(result.row).toMatchObject({ metricName: metric, core: true });
    expect(JSON.stringify(file)).toBe(before);
  });

  it('refuses --test Weight: a vital, not a blood test', () => {
    const result = appendLabValue(base(), { metricName: 'Weight', value: 1, unit: 'mmol/L', now: NOW });
    expect(result).toMatchObject({ ok: false, reason: 'core-metric', message: '"Weight" is the core metric weight — write it as a measurement, in SI units' });
  });

  it.each(['LDL', 'HbA1c', 'LDL cholesterol', 'Lp(a)'])('refuses --test %s in a unit the test does not take', (name) => {
    expect(appendLabValue(base(), { metricName: name, value: 1, unit: 'kg', now: NOW })).toMatchObject({ ok: false, reason: 'unknown-unit' });
  });

  it('slots mixed-case spellings of one uncatalogued test together', () => {
    const first = ok(appendLabValue(base(), { metricName: 'Unobtainium', value: 1, unit: 'U/L', recordedAt: '2026-08-14', now: NOW }));
    expect(first.row.metricName).toBe('unobtainium');
    const again = appendLabValue(first.file, { metricName: 'unobtainium', value: 2, unit: 'U/L', recordedAt: '2026-08-14', now: NOW });
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.reason).toBe('slot-occupied');
  });
});

describe('US-31 AC6 — the file clock only moves forward (F3)', () => {
  it('never rewinds meta.updatedAt when the writer’s clock is behind the file', () => {
    const file = base();
    file.meta.updatedAt = '2026-09-01T12:00:00Z'; // the file was written an hour ahead of us
    const behind = '2026-09-01T11:00:00Z';
    const result = ok(appendMeasurement(file, { metricType: 'hdl', value: 1.2, now: behind }));

    expect(result.file.meta.updatedAt).toBe('2026-09-01T12:00:00Z');
    expect(result.row.createdAt).toBe(behind); // the ROW keeps the writer's clock
    // The anchor did not move back, so no other row's createdAt is rewound.
    const reloaded = migrateFile(JSON.parse(JSON.stringify(result.file)), CTX);
    expect(reloaded.labValues.map((m) => m.createdAt)).toEqual(result.file.labValues.map((m) => m.createdAt));
    expect(reloaded.labValues.map((m) => m.createdAt)).toContain('2026-07-14T08:00:00Z');
  });
});

describe('US-31 AC6 — the date is a real day, stored as a day (F6, F7)', () => {
  it.each(['2026-02-30', '2026-04-31', '2025-02-29', '2026-13-01'])('refuses %s', (date) => {
    const result = appendMeasurement(base(), { metricType: 'hdl', value: 1.2, recordedAt: date, now: NOW });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('invalid-date');
  });

  it('accepts a real leap day', () => {
    expect(ok(appendMeasurement(base(), { metricType: 'hdl', value: 1.2, recordedAt: '2024-02-29', now: NOW })).row.recordedAt).toBe('2024-02-29');
  });

  it('stores the calendar day, never the string it was handed', () => {
    const hostile = ok(appendMeasurement(base(), { metricType: 'hdl', value: 1.2, recordedAt: '2026-08-14 <script>', now: NOW }));
    expect(hostile.row.recordedAt).toBe('2026-08-14');

    const timestamped = ok(appendLabValue(base(), { metricName: 'tsh', value: 2.3, unit: 'mIU/L', recordedAt: '2026-08-14T09:30:00Z', now: NOW }));
    expect(timestamped.row.recordedAt).toBe('2026-08-14');
  });
});

describe('US-31 AC5 \u2014 unit labels resolve through the shared resolver (units.ts)', () => {
  it('accepts an ASCII or Greek micro sign where the label carries \u00b5', () => {
    for (const unit of ['\u00b5mol/L', 'umol/L', '\u03bcmol/L', 'UMOL/L']) {
      const row = ok(appendMeasurement(base(), { metricType: 'creatinine', value: 88, unit, recordedAt: '2026-08-14', now: NOW })).row;
      expect([unit, row.value]).toEqual([unit, 88]);
    }
  });

  it('accepts a label typed with internal spaces', () => {
    const si = ok(appendMeasurement(base(), { metricType: 'ldl', value: 2.1, unit: 'mmol / L', recordedAt: '2026-08-14', now: NOW }));
    expect(si.row.value).toBe(2.1);

    const conv = ok(appendMeasurement(base(), { metricType: 'ldl', value: 81, unit: 'mg / dL', recordedAt: '2026-08-15', now: NOW }));
    expect(conv.row.value).toBeCloseTo(81 / 38.67, 9);
  });

  it('a correction takes the same spellings', () => {
    const file = base();
    file.labValues.push(createCoreRow({
      id: 'c1', metric: 'creatinine', value: 88, recordedAt: '2026-08-20',
      createdAt: '2026-08-20T08:00:00Z', source: 'manual',
    }));
    expect(ok(correctValue(file, { id: 'c1', newValue: 95, unit: 'umol/L', now: NOW })).row.value).toBe(95);
    expect(ok(correctValue(file, { id: 'c1', newValue: 1.1, unit: 'mg / dL', now: NOW })).row.value).toBeCloseTo(1.1 * 88.4, 9);
  });

  it('still refuses a unit that belongs to neither system', () => {
    for (const unit of ['stone', 'g/L', 'mmol', '']) {
      const result = appendMeasurement(base(), { metricType: 'ldl', value: 2.1, unit, recordedAt: '2026-08-14', now: NOW });
      expect([unit, result.ok]).toEqual([unit, false]);
      if (!result.ok) expect([unit, result.reason]).toEqual([unit, 'unknown-unit']);
    }
  });

  it('no-regression: every metric\u2019s own two labels still convert exactly as before', () => {
    for (const metric of METRIC_TYPES) {
      const def = UNIT_DEFS[metric as MetricType];
      for (const system of ['si', 'conventional'] as const) {
        const range = def.validationRange[system];
        const typed = (range.min + range.max) / 2;
        // A blood pressure half completes a day holding its other half (US-02 AC16: never alone).
        const file = base();
        if (metric === 'systolic_bp') file.measurements.push(createMeasurement({ id: 'd', metricType: 'diastolic_bp', value: 50, recordedAt: '2026-08-14', createdAt: NOW }));
        if (metric === 'diastolic_bp') file.measurements.push(createMeasurement({ id: 's', metricType: 'systolic_bp', value: 200, recordedAt: '2026-08-14', createdAt: NOW }));
        const row = ok(appendMeasurement(file, {
          metricType: metric, value: typed, unit: def.label[system], recordedAt: '2026-08-14', now: NOW,
        })).row;
        // Both labels are the metric's own, so SI wins a tie \u2014 and when the two
        // labels are the same string the two conversions are the same function.
        const resolved = def.label.si === def.label[system] ? 'si' : system;
        expect([metric, system, row.value]).toEqual([metric, system, def.toCanonical[resolved](typed)]);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// US-35 — provenance, the shared slot rule, and the shared bulk save
// ---------------------------------------------------------------------------
import { bulkAppendValues, findActiveInSlot, sameLabQuantity, slotIndex, slotKey, slotState } from './record-edits';
import { isLabKeyWord, isLabUnitWord, PRODUCT_EVENT_NAMES } from './product-events';

describe('US-35 AC8 — a writer states its source; the defaults stay what they were', () => {
  it('appends carry the source they are given, and `manual` when none', () => {
    const imported = ok(appendMeasurement(base(), { metricType: 'hdl', value: 1.4, recordedAt: '2026-08-01', now: NOW, source: 'lab_import' }));
    expect(imported.row.source).toBe('lab_import');
    expect(ok(appendMeasurement(base(), { metricType: 'hdl', value: 1.4, recordedAt: '2026-08-01', now: NOW })).row.source).toBe('manual');
    const lab = ok(appendLabValue(base(), { metricName: 'tsh', value: 1.2, unit: 'mIU/L', recordedAt: '2026-08-01', now: NOW, source: 'lab_import' }));
    expect(lab.row.source).toBe('lab_import');
    expect(ok(appendLabValue(base(), { metricName: 'tsh', value: 1.2, unit: 'mIU/L', recordedAt: '2026-08-01', now: NOW })).row.source).toBe('manual');
  });

  it('a correction carries its source too, `manual_correction` by default', () => {
    expect(ok(correctValue(base(), { id: 'm1', newValue: 3.0, now: NOW, source: 'lab_import' })).row.source).toBe('lab_import');
    expect(ok(correctValue(base(), { id: 'l1', newValue: 200, now: NOW })).row.source).toBe('manual_correction');
  });
});

describe('US-35 AC6 — one slot rule for the website and the connector', () => {
  it('finds the active row in a slot by metric and day, labs by catalogue key', () => {
    expect(findActiveInSlot(base(), 'measurement', 'ldl', '2026-07-14')?.id).toBe('m1');
    expect(findActiveInSlot(base(), 'measurement', 'ldl', '2026-07-15')).toBeUndefined();
    expect(findActiveInSlot(base(), 'lab', 'Ferritin', '2026-07-14T09:00:00Z')?.id).toBe('l1');
    const flipped = base();
    flipped.labValues[0].status = 'entered-in-error';
    expect(findActiveInSlot(flipped, 'measurement', 'ldl', '2026-07-14')).toBeUndefined();
  });

  it('compares on the displayed string: free, equal, or different', () => {
    expect(slotState(undefined, '3.4')).toBe('free');
    expect(slotState('3.4', '3.4')).toBe('held_equal');
    expect(slotState('3.4', '3.5')).toBe('held_different');
  });

  it('compares a lab by quantity: held in SI, offered in the unit the report printed (Brad 2026-10-16, PR #145)', () => {
    const q = (name: string, value: number, unit: string) => ({ name, value, unit });
    // 50 ng/mL of vitamin D is 124.8 nmol/L, not the 50 nmol/L the record holds.
    expect(sameLabQuantity(q('vitamin_d', 50, 'nmol/L'), q('Vitamin D', 50, 'ng/mL'))).toBe(false);
    // The same folate quantity in two units, and only float noise between them.
    expect(sameLabQuantity(q('folate', 45.32, 'nmol/L'), q('Folate', 20, 'ng/mL'))).toBe(true);
    // Each side converts by its own name: BUN keeps its factor into the urea slot.
    expect(sameLabQuantity(q('urea', 4.998, 'mmol/L'), q('BUN', 14, 'mg/dL'))).toBe(true);
    // A unit the catalogue refuses is never the same quantity.
    expect(sameLabQuantity(q('vitamin_d', 50, 'nmol/L'), q('Vitamin D', 50, 'banana'))).toBe(false);
    // An uncatalogued test compares number and unit as written, spelling folded.
    expect(sameLabQuantity(q('zonulin', 12, 'umol/L'), q('Zonulin', 12, 'µmol/L'))).toBe(true);
    expect(sameLabQuantity(q('zonulin', 12, 'umol/L'), q('Zonulin', 12, 'mmol/L'))).toBe(false);
    // Unit case is meaning, not spelling: a cell count in G/L is not a mass in g/L.
    expect(sameLabQuantity(q('zonulin', 12, 'G/L'), q('Zonulin', 12, 'g/L'))).toBe(false);
  });

  it('spells the slot once: a metric on a day, a lab by catalogue key, and the index of every active row agrees', () => {
    // US-66 AC1: a blood test's slot is the merge's own `core:` key; a vital keeps `m:`.
    expect(slotKey('measurement', 'ldl', '2026-07-14T09:00:00Z')).toBe('core:ldl@2026-07-14');
    expect(slotKey('measurement', 'weight', '2026-07-14T09:00:00Z')).toBe('m:weight@2026-07-14');
    expect(slotKey('lab', 'Ferritin', '2026-07-14')).toBe(slotKey('lab', 'ferritin', '2026-07-14T23:59:59Z'));
    expect(slotKey('lab', 'ferritin', '2026-07-14')).not.toBe(slotKey('measurement', 'ferritin', '2026-07-14'));
    const index = slotIndex(base());
    expect(index.get(slotKey('measurement', 'ldl', '2026-07-14'))?.id).toBe('m1');
    expect(index.get(slotKey('lab', 'FERRITIN', '2026-07-14'))?.id).toBe('l1');
    expect([...index.keys()].sort()).toEqual(['core:ldl@2026-07-14', 'lab:ferritin@2026-07-14']);
    const flipped = base();
    flipped.labValues[0].status = 'entered-in-error';
    expect(slotIndex(flipped).has('core:ldl@2026-07-14')).toBe(false);
    // `findActiveInSlot` is the same lookup, one at a time.
    expect(findActiveInSlot(base(), 'lab', 'FERRITIN', '2026-07-14')).toEqual(index.get('lab:ferritin@2026-07-14'));
  });
});

describe('US-35 AC8 — bulkAppendValues is the review table’s save, as one pure rule', () => {
  const day = '2026-08-01';

  // c71d283c: a legacy row with no status is active: it takes its slot, and a correction may name it.
  it('US-35 AC8 — a legacy row with no status takes its slot, and a correctsId on it supersedes it', () => {
    const typed = ok(appendLabValue(base(), { metricName: 'tsh', value: 1.2, unit: 'mIU/L', recordedAt: day, now: NOW, source: 'manual' }));
    const { status: _s, ...legacy } = typed.file.labValues.at(-1)!;
    const file = { ...typed.file, labValues: [...typed.file.labValues.slice(0, -1), legacy as FileLabValue] };
    const row = { kind: 'lab' as const, metricName: 'tsh', value: 2.4, unit: 'mIU/L', recordedAt: day, source: 'lab_import' as const };
    const taken = bulkAppendValues(file, [row], NOW);
    expect(taken.saved).toEqual([]);
    expect(taken.skippedDuplicates).toBe(1);
    const fixed = bulkAppendValues(file, [{ ...row, correctsId: legacy.id }], NOW);
    expect(fixed.skippedDuplicates).toBe(0);
    expect(fixed.file.labValues.filter((l) => l.metricName === 'tsh').map((l) => [l.value, l.status, l.correctsId])).toEqual([
      [1.2, 'entered-in-error', null], [2.4, 'active', legacy.id],
    ]);
  });

  it('US-35 AC17 — refuses an invalid core correction without tombstoning the old row', () => {
    const file = base();
    const result = bulkAppendValues(file, [
      { kind: 'measurement', metricType: 'ldl', value: -1, recordedAt: '2026-07-14', source: 'lab_import', correctsId: 'm1' },
    ], NOW);
    expect(result.saved).toEqual([]);
    expect(result.file).toBe(file);
    expect(result.skippedDuplicates).toBe(0);
    expect(result.measurementRefusals).toEqual([
      { index: 0, metricType: 'ldl', reason: 'out-of-range', message: expect.any(String), bound: 'below' },
    ]);
  });

  // Brad 2026-10-20: the PSA ceiling is 10,000 ng/mL; the upload save keeps it.
  it('US-35 AC17 — saves an uploaded PSA of 9,999 and refuses 10,001, above the range, without the value', () => {
    const result = bulkAppendValues(base(), [
      { kind: 'measurement', metricType: 'psa', value: 9999, recordedAt: day, source: 'lab_import' },
      { kind: 'measurement', metricType: 'psa', value: 10001, recordedAt: '2026-08-02', source: 'lab_import' },
    ], NOW);
    expect(result.saved.map(row => row.value)).toEqual([9999]);
    expect(result.measurementRefusals).toEqual([
      { index: 1, metricType: 'psa', reason: 'out-of-range', message: 'PSA must be at most 10,000 ng/mL', bound: 'above' },
    ]);
    expect(JSON.stringify(result.measurementRefusals)).not.toMatch(/10001|10,001/);
  });

  it.each([-1, 0, 19.99, 300.01, NaN, Infinity, -Infinity])('US-35 AC17 — refuses invalid weight %s without taking its slot', value => {
    const result = bulkAppendValues(base(), [
      { kind: 'measurement', metricType: 'weight', value, recordedAt: day, source: 'lab_import' },
      { kind: 'measurement', metricType: 'weight', value: 70, recordedAt: day, source: 'lab_import' },
    ], NOW);
    expect(result.measurementRefusals).toMatchObject([{ index: 0, metricType: 'weight', reason: Number.isFinite(value) ? 'out-of-range' : 'invalid-value' }]);
    expect(result.saved.map(row => row.value)).toEqual([70]);
    expect(result.skippedDuplicates).toBe(0);
  });

  it('US-35 AC17 — a refusal names the metric and the reason, never the value', () => {
    const result = bulkAppendValues(base(), [
      { kind: 'measurement', metricType: 'weight', value: 987.65, recordedAt: day, source: 'lab_import' },
    ], NOW);
    const [refusal] = result.measurementRefusals;
    expect(refusal).toMatchObject({ metricType: 'weight', reason: 'out-of-range', bound: 'above' });
    expect(refusal.message).toMatch(/\S/);
    expect(JSON.stringify(result.measurementRefusals)).not.toMatch(/987/);
  });

  it.each([20, 300])('US-35 AC17 — accepts inclusive weight boundary %s', value => {
    const result = bulkAppendValues(base(), [
      { kind: 'measurement', metricType: 'weight', value, recordedAt: day, source: 'lab_import' },
    ], NOW);
    expect(result.measurementRefusals).toEqual([]);
    expect(result.saved.map(row => row.value)).toEqual([value]);
  });

  it.each(['unknown_metric', '__proto__', 'toString'])('US-35 AC17 — refuses unknown runtime metric %s without throwing', metricType => {
    const file = base();
    const result = bulkAppendValues(file, [
      { kind: 'measurement', metricType, value: 70, recordedAt: day, source: 'lab_import' },
    ], NOW);
    expect(result.file).toBe(file);
    expect(result.saved).toEqual([]);
    expect(result.skippedDuplicates).toBe(0);
    expect(result.measurementRefusals).toMatchObject([{ index: 0, metricType, reason: 'unknown-metric' }]);
  });

  it('US-35 AC17 — a refused correction does not block a later valid correction of the same row', () => {
    const file = base();
    const before = structuredClone(file);
    const result = bulkAppendValues(file, [
      { kind: 'measurement', metricType: 'ldl', value: Infinity, recordedAt: '2026-07-14', source: 'lab_import', correctsId: 'm1' },
      { kind: 'measurement', metricType: 'ldl', value: 3, recordedAt: '2026-07-14', source: 'lab_import', correctsId: 'm1' },
    ], NOW);
    expect(result.measurementRefusals).toMatchObject([{ index: 0, reason: 'invalid-value' }]);
    expect(result.saved).toMatchObject([{ value: 3, correctsId: 'm1', recordedAt: '2026-07-14' }]);
    expect(result.file.labValues.find(row => row.id === 'm1')?.status).toBe('entered-in-error');
    expect(result.skippedDuplicates).toBe(0);
    expect(file).toEqual(before);
  });

  it('appends free slots, skips taken ones, and never mutates the input', () => {
    const file = base();
    const before = JSON.stringify(file);
    const result = bulkAppendValues(file, [
      { kind: 'measurement', metricType: 'ldl', value: 3.0, recordedAt: day, source: 'lab_import' },
      { kind: 'measurement', metricType: 'ldl', value: 3.1, recordedAt: '2026-07-14', source: 'lab_import' }, // m1 holds it
      { kind: 'lab', metricName: 'tsh', value: 1.2, unit: 'mIU/L', recordedAt: day, source: 'lab_import' },
      { kind: 'lab', metricName: 'Ferritin', value: 1, unit: 'ug/L', recordedAt: '2026-07-14', source: 'lab_import' }, // l1 holds it
    ], NOW);
    expect(JSON.stringify(file)).toBe(before);
    expect(result.saved.map((r) => r.source)).toEqual(['lab_import', 'lab_import']);
    expect(result.skippedDuplicates).toBe(2);
    expect(result.file.measurements).toHaveLength(0);
    expect(result.file.labValues).toHaveLength(4);
    expect(result.file.meta.updatedAt).toBe(NOW);
  });

  it('US-21 AC7 — no printed unit: an uncatalogued test (INR, a ratio) is kept unitless; a catalogued one is refused and shown', () => {
    const result = bulkAppendValues(base(), [
      { kind: 'lab', metricName: 'INR', value: 1.1, unit: '', recordedAt: day, source: 'lab_import' },
      { kind: 'lab', metricName: 'ferritin', value: 150, unit: '', recordedAt: day, source: 'lab_import' },
    ], NOW);
    expect(result.saved).toEqual([expect.objectContaining({ metricName: 'INR', value: 1.1, unit: '' })]);
    expect(result.refused).toEqual([expect.objectContaining({ key: 'ferritin', unit: '' })]);
  });

  it('a second row of the batch on the same slot is skipped, not doubled', () => {
    const result = bulkAppendValues(base(), [
      { kind: 'measurement', metricType: 'hdl', value: 1.4, recordedAt: day, source: 'lab_import' },
      { kind: 'measurement', metricType: 'hdl', value: 1.5, recordedAt: day, source: 'lab_import' },
    ], NOW);
    expect(result.saved).toHaveLength(1);
    expect(result.skippedDuplicates).toBe(1);
  });

  it('correctsId supersedes the row while it still holds the slot: flip, append on the OLD date, once', () => {
    const result = bulkAppendValues(base(), [
      { kind: 'measurement', metricType: 'ldl', value: 3.0, recordedAt: '2026-07-14', source: 'lab_import', correctsId: 'm1' },
      { kind: 'measurement', metricType: 'ldl', value: 2.9, recordedAt: '2026-07-14', source: 'lab_import', correctsId: 'm1' }, // stale by now
      { kind: 'lab', metricName: 'ferritin', value: 190, unit: 'ug/L', recordedAt: '2026-07-14', source: 'lab_import', correctsId: 'l1' },
    ], NOW);
    expect(result.saved).toHaveLength(2);
    expect(result.skippedDuplicates).toBe(1);
    const m = result.file.labValues;
    expect(m.find((r) => r.id === 'm1')!.status).toBe('entered-in-error');
    const fresh = m.find((r) => r.correctsId === 'm1')!;
    expect(fresh.value).toBe(3.0);
    expect(fresh.recordedAt).toBe('2026-07-14');
    expect(m.filter((r) => r.status === 'active' && r.metricName === 'ldl')).toHaveLength(1);
    const l = result.file.labValues;
    expect(l.find((r) => r.id === 'l1')!.status).toBe('entered-in-error');
    expect(l.find((r) => r.correctsId === 'l1')!.value).toBe(190);
  });

  it('a correctsId naming a row in another slot, or an inactive one, is skipped', () => {
    const wrongSlot = bulkAppendValues(base(), [
      { kind: 'measurement', metricType: 'ldl', value: 3.0, recordedAt: '2026-08-01', source: 'lab_import', correctsId: 'm1' },
    ], NOW);
    expect(wrongSlot.saved).toHaveLength(0);
    expect(wrongSlot.skippedDuplicates).toBe(1);
    const flipped = base();
    flipped.labValues[0].status = 'entered-in-error';
    const inactive = bulkAppendValues(flipped, [
      { kind: 'measurement', metricType: 'ldl', value: 3.0, recordedAt: '2026-07-14', source: 'lab_import', correctsId: 'm1' },
    ], NOW);
    expect(inactive.saved).toHaveLength(0);
  });

  it('a correctsId of the other kind is skipped, never resolved against the wrong list (US-35 AC8)', () => {
    // w0 is measurements[0]; a lab row naming it must not flip labValues[0].
    const file = base();
    file.measurements.push(createMeasurement({ id: 'w0', metricType: 'weight', value: 80, recordedAt: '2026-07-14', createdAt: '2026-07-14T08:00:00Z' }));
    const crossed = bulkAppendValues(file, [
      { kind: 'lab', metricName: 'ferritin', value: 190, unit: 'ug/L', recordedAt: '2026-07-14', source: 'lab_import', correctsId: 'w0' },
      { kind: 'measurement', metricType: 'weight', value: 81, recordedAt: '2026-07-14', source: 'lab_import', correctsId: 'l1' },
    ], NOW);
    expect(crossed.saved).toHaveLength(0);
    expect(crossed.skippedDuplicates).toBe(2);
    expect(crossed.file.labValues.every((l) => l.status === 'active')).toBe(true);
    expect(crossed.file.measurements.every((m) => m.status === 'active')).toBe(true);
  });

  it('writes nothing and keeps the clock when every row is skipped', () => {
    const file = base();
    const result = bulkAppendValues(file, [
      { kind: 'measurement', metricType: 'ldl', value: 3.1, recordedAt: '2026-07-14', source: 'lab_import' },
    ], NOW);
    expect(result.file).toBe(file);
  });
});

// ---------------------------------------------------------------------------
// US-21 phase 3 — a catalogued lab value is stored in SI, or refused
// ---------------------------------------------------------------------------
// Before this, `labValues[].unit` was whatever the lab printed, so one test
// could hold a mg/dL row and a mmol/L row in the same series and no chart
// could be trusted. There are three write doors and they all go through
// `canonicalLabValue`.
describe('US-21 phase 3 — every catalogued lab value is stored in SI', () => {
  it('US-21 phase 3 — an append converts the value and its reference range by the same factor', () => {
    const result = ok(appendLabValue(base(), {
      metricName: 'Vitamin D', value: 32, unit: 'ng/mL', referenceLow: 30, referenceHigh: 100,
      recordedAt: '2026-08-14', now: NOW,
    }));
    const row = result.row as FileLabValue;
    expect(row).toMatchObject({ metricName: 'vitamin_d', unit: 'nmol/L', value: 79.872 });
    expect(row.referenceLow).toBeCloseTo(74.88, 6);
    expect(row.referenceHigh).toBeCloseTo(249.6, 6);
  });

  it('US-21 phase 3 — a spelling the catalogue does not know for that test is refused, and the message names what it takes', () => {
    const result = appendLabValue(base(), { metricName: 'ferritin', value: 210, unit: 'pmol/L', recordedAt: '2026-08-14', now: NOW });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('unknown-unit');
    expect(result.message).toContain('µg/L');
    expect(result.message).toContain('ng/ml');
    expect(result.message).toContain('pmol/L');
  });

  it('US-21 phase 3 — an uncatalogued test has no SI definition, so it is stored exactly as reported', () => {
    const row = ok(appendLabValue(base(), { metricName: 'Plateletcrit', value: 44, unit: 'U/mL', recordedAt: '2026-08-14', now: NOW })).row as FileLabValue;
    expect(row).toMatchObject({ metricName: 'plateletcrit', unit: 'U/mL', value: 44 });
  });

  it('US-21 phase 3 — mg/dL reaches urea only under a nitrogen name; the bare molecule is refused', () => {
    const bun = ok(appendLabValue(base(), { metricName: 'BUN', value: 14, unit: 'mg/dL', recordedAt: '2026-08-14', now: NOW })).row as FileLabValue;
    expect(bun).toMatchObject({ metricName: 'urea', unit: 'mmol/L' });
    expect(bun.value).toBeCloseTo(4.998, 6);
    // "urea 14 mg/dL" is two different results depending on the continent it
    // was printed on, so the record refuses it instead of picking one.
    const refused = appendLabValue(base(), { metricName: 'Urea', value: 14, unit: 'mg/dL', recordedAt: '2026-08-15', now: NOW });
    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.reason).toBe('unknown-unit');
    expect(refused.message).toContain('mmol/L');
    expect(refused.message).not.toContain('mg/dl');
  });

  it('US-21 phase 3 — the bulk save converts too, and hands back the rows it refused', () => {
    const result = bulkAppendValues(base(), [
      { kind: 'lab', metricName: 'Vitamin D', value: 32, unit: 'ng/mL', referenceLow: 30, referenceHigh: 100, recordedAt: '2026-08-14', source: 'lab_import' },
      { kind: 'lab', metricName: 'ferritin', value: 210, unit: 'pmol/L', recordedAt: '2026-08-14', source: 'lab_import' },
      { kind: 'lab', metricName: 'Plateletcrit', value: 44, unit: 'U/mL', recordedAt: '2026-08-14', source: 'lab_import' },
    ], NOW);
    expect(result.saved).toHaveLength(2);
    expect(result.saved[0]).toMatchObject({ metricName: 'Vitamin D', unit: 'nmol/L', value: 79.872, referenceLow: 74.88 });
    expect(result.saved[1]).toMatchObject({ metricName: 'Plateletcrit', unit: 'U/mL', value: 44 });
    expect(result.refused).toEqual([{ key: 'ferritin', unit: 'pmol/L', message: expect.stringContaining('µg/L') }]);
    // The usage signal's two words, and nothing else: `lab_unit_refused` counts
    // which spelling to add next, never the number that was refused.
    expect(isLabKeyWord(result.refused[0].key)).toBe(true);
    expect(isLabUnitWord(result.refused[0].unit)).toBe(true);
    expect(isLabUnitWord('210')).toBe(false);
    expect(PRODUCT_EVENT_NAMES).toContain('lab_unit_refused');
    // A refused row is not a duplicate: the two counters answer different questions.
    expect(result.skippedDuplicates).toBe(0);
    // Nothing of the refused row reached the record — not even its slot.
    expect(result.file.labValues.some((l) => l.metricName === 'ferritin' && l.recordedAt === '2026-08-14')).toBe(false);
  });

  it('US-21 phase 3 — a correction given a unit converts; given none, the number is already stored-unit', () => {
    const file = ok(appendLabValue(base(), { metricName: 'vitamin_d', value: 80, unit: 'nmol/L', recordedAt: '2026-08-14', now: NOW })).file;
    const id = file.labValues.find((l) => l.metricName === 'vitamin_d')!.id;
    const converted = ok(correctValue(file, { id, newValue: 32, unit: 'ng/mL', expectedValue: 80, now: NOW })).row as FileLabValue;
    expect(converted).toMatchObject({ unit: 'nmol/L', value: 79.872, correctsId: id });
    const plain = ok(correctValue(file, { id, newValue: 85, expectedValue: 80, now: NOW })).row as FileLabValue;
    expect(plain).toMatchObject({ unit: 'nmol/L', value: 85 });
    // An uncatalogued test has no unit to convert to, so a unit is still refused.
    const other = ok(appendLabValue(base(), { metricName: 'Plateletcrit', value: 44, unit: 'U/mL', recordedAt: '2026-08-14', now: NOW }));
    const refused = correctValue(other.file, { id: other.row.id, newValue: 40, unit: 'U/L', now: NOW });
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.reason).toBe('unknown-unit');
  });

  it('US-21 phase 3 — a correction into another unit is STORED in that unit, not relabelled with the old one', () => {
    // The row this is for: written before phase 3, in a spelling the catalogue
    // refuses (prolactin ng/mL is assay-dependent), so the load-time migration
    // cannot convert it either. The user corrects it into the unit their lab
    // now prints. The new row must SAY mIU/L — a 318 labelled ng/mL is a
    // twentyfold error that no error message would ever announce.
    const file = base();
    file.labValues.push({
      id: 'p1', metricName: 'prolactin', value: 15, unit: 'ng/mL', referenceLow: 4, referenceHigh: 15,
      recordedAt: '2026-07-14', createdAt: '2026-07-14T08:00:00Z', source: 'lab_import',
      status: 'active', correctsId: null,
    });
    const row = ok(correctValue(file, { id: 'p1', newValue: 318, unit: 'mIU/L', expectedValue: 15, now: NOW })).row as FileLabValue;
    expect(row).toMatchObject({ metricName: 'prolactin', value: 318, unit: 'mIU/L', correctsId: 'p1' });
    // The report's own range was in the old unit, and no factor carries it
    // across: it is dropped rather than left beside a number it no longer reads.
    expect(row.referenceLow).toBeNull();
    expect(row.referenceHigh).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// US-21 AC15 — a count per µL converts at every write door; a decimal one is
// refused in words that say what to look for (a differential in % is stored, AC28).
// ---------------------------------------------------------------------------
describe('US-21 AC15 — cells/µL at the write doors', () => {
  it('US-21 AC15 — an append converts a whole count per µL, range and all', () => {
    const row = ok(appendLabValue(base(), {
      metricName: 'Neutrophils', value: 2400, unit: 'cells/uL', referenceLow: 1500, referenceHigh: 8000,
      recordedAt: '2026-08-14', now: NOW,
    })).row as FileLabValue;
    expect(row).toMatchObject({ metricName: 'neutrophils', value: 2.4, unit: '×10⁹/L', referenceLow: 1.5, referenceHigh: 8 });
  });

  it('US-21 AC15 — a decimal count per µL is refused at every door, and the message says why without the number', () => {
    const appended = appendLabValue(base(), { metricName: 'neutrophils', value: 2.4, unit: 'cells/cumm', recordedAt: '2026-08-14', now: NOW });
    expect(appended.ok).toBe(false);
    if (appended.ok) return;
    expect(appended.reason).toBe('unknown-unit');
    expect(appended.message).toContain('whole number');
    expect(appended.message).toContain('×10³/µL');
    expect(appended.message).not.toContain('2.4');

    const bulk = bulkAppendValues(base(), [
      { kind: 'lab', metricName: 'Platelets', value: 250000, unit: 'cells/µL', recordedAt: '2026-08-14', source: 'lab_import' },
      { kind: 'lab', metricName: 'WBC', value: 6.2, unit: 'cells/uL', recordedAt: '2026-08-14', source: 'lab_import' },
    ], NOW);
    expect(bulk.saved).toHaveLength(1);
    expect(bulk.saved[0]).toMatchObject({ metricName: 'Platelets', value: 250, unit: '×10⁹/L' });
    expect(bulk.refused).toEqual([{ key: 'wbc', unit: 'cells/uL', message: expect.stringContaining('whole number'), fault: 'decimal' }]);

    const file = ok(appendLabValue(base(), { metricName: 'lymphocytes', value: 1.7, unit: '×10⁹/L', recordedAt: '2026-08-14', now: NOW })).file;
    const id = file.labValues.find((l) => l.metricName === 'lymphocytes')!.id;
    expect(ok(correctValue(file, { id, newValue: 1800, unit: 'cells/µL', now: NOW })).row).toMatchObject({ value: 1.8, unit: '×10⁹/L', correctsId: id });
    const corrected = correctValue(file, { id, newValue: 1.8, unit: 'cells/µL', now: NOW });
    expect(corrected.ok).toBe(false);
    if (!corrected.ok) expect(corrected.message).toContain('whole number');
  });

  it('US-21 AC15 — a whole count per µL with a range printed in thousands is refused at the append and the bulk save', () => {
    const appended = appendLabValue(base(), {
      metricName: 'Neutrophils', value: 2400, unit: 'cells/uL', referenceLow: 1.5, referenceHigh: 8, recordedAt: '2026-08-14', now: NOW,
    });
    expect(appended.ok).toBe(false);
    if (!appended.ok) expect([appended.reason, appended.message.includes('whole number')]).toEqual(['unknown-unit', true]);
    const bulk = bulkAppendValues(base(), [
      { kind: 'lab', metricName: 'WBC', value: 6200, unit: 'cells/µL', referenceLow: 4.5, referenceHigh: 11, recordedAt: '2026-08-14', source: 'lab_import' },
      // A whole range in thousands (150–400) under a per-µL value is a
      // thousandfold off its own value: refused by the magnitude check.
      { kind: 'lab', metricName: 'Platelets', value: 250000, unit: 'cells/µL', referenceLow: 150, referenceHigh: 400, recordedAt: '2026-08-14', source: 'lab_import' },
      { kind: 'lab', metricName: 'Platelets', value: 250000, unit: 'cells/µL', referenceLow: 150000, referenceHigh: 400000, recordedAt: '2026-08-15', source: 'lab_import' },
    ], NOW);
    expect(bulk.saved).toHaveLength(1);
    expect(bulk.saved[0]).toMatchObject({ metricName: 'Platelets', value: 250, referenceLow: 150, referenceHigh: 400, recordedAt: '2026-08-15' });
    expect(bulk.refused).toEqual([
      { key: 'wbc', unit: 'cells/µL', message: expect.stringContaining('whole number'), fault: 'decimal' },
      { key: 'platelets', unit: 'cells/µL', message: expect.stringContaining('different scales'), fault: 'scale' },
    ]);
  });

  // US-21 AC15: a correction runs the same check against the range the row
  // already holds. Probe: platelets 250 ×10⁹/L (150–400), corrected to 260
  // cells/µL, stored 0.26 beside 150–400.
  it('US-21 AC15 — a correction in cells/µL is checked against the row’s existing range', () => {
    const file = ok(appendLabValue(base(), {
      metricName: 'Platelets', value: 250, unit: '×10⁹/L', referenceLow: 150, referenceHigh: 400, recordedAt: '2026-08-14', now: NOW,
    })).file;
    const id = file.labValues.find((l) => l.metricName === 'platelets')!.id;

    const refused = correctValue(file, { id, newValue: 260, unit: 'cells/uL', now: NOW });
    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.reason).toBe('unknown-unit');
    expect(refused.message).toContain('different scales');
    expect(refused.message).toContain('do not re-send it in another unit on your own');
    expect(refused.message).not.toContain('260');

    expect(ok(correctValue(file, { id, newValue: 260000, unit: 'cells/uL', now: NOW })).row)
      .toMatchObject({ value: 260, unit: '×10⁹/L', referenceLow: 150, referenceHigh: 400, correctsId: id });
    // Only cells/µL is checked: the same number in ×10⁹/L is the caller's call.
    expect(ok(correctValue(file, { id, newValue: 26, unit: '×10⁹/L', now: NOW })).row).toMatchObject({ value: 26 });
  });

  // US-21 AC15: a legacy row still in a factor-1 spelling (K/uL, 10^3/cmm;
  // migrate leaves those alone) holds its range on the canonical scale too.
  // Probe: WBC 6 K/uL (4–11) corrected to 6 cells/uL stored 0.006.
  it('US-21 AC15 — a correction is checked against a legacy row stored in a factor-1 spelling', () => {
    const appended = ok(appendLabValue(base(), {
      metricName: 'WBC', value: 6, unit: '×10⁹/L', referenceLow: 4, referenceHigh: 11, recordedAt: '2026-08-14', now: NOW,
    })).file;
    const file = { ...appended, labValues: appended.labValues.map((l) => (l.metricName === 'wbc' ? { ...l, unit: 'K/uL' } : l)) };
    const id = file.labValues.find((l) => l.metricName === 'wbc')!.id;

    const refused = correctValue(file, { id, newValue: 6, unit: 'cells/uL', now: NOW });
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect([refused.reason, refused.message.includes('different scales')]).toEqual(['unknown-unit', true]);

    expect(ok(correctValue(file, { id, newValue: 6000, unit: 'cells/uL', now: NOW })).row)
      .toMatchObject({ value: 6, unit: '×10⁹/L', correctsId: id });
  });

  // US-21 AC28: a differential in % is its own test at the append (wbc-percent.test.ts). A
  // correction keeps its row's test, so a count row corrected in % is still refused, in plain words.
  it('US-21 AC28 — a count row corrected in % is refused plainly, never moved to the share', () => {
    const file = ok(appendLabValue(base(), { metricName: 'Lymphocytes', value: 1.8, unit: '×10⁹/L', recordedAt: '2026-08-14', now: NOW })).file;
    const id = file.labValues.find((l) => l.metricName === 'lymphocytes')!.id;
    const result = correctValue(file, { id, newValue: 30, unit: '%', now: NOW });
    expect(result).toMatchObject({ ok: false, reason: 'unknown-unit' });
    if (result.ok) return;
    expect(result.message).toBe('Lymphocytes is stored in ×10⁹/L; this record takes ×10⁹/L, ×10³/µl, k/µl, thou/µl, thousand/µl, g/l, cells/µl, not "%"');
  });
});

// ---------------------------------------------------------------------------
// US-21 AC21 — a row above its test's ceiling is refused at every write door
// ---------------------------------------------------------------------------
describe('US-21 AC21 — the ceiling at the write doors', () => {
  it('US-21 AC21 — the append, the bulk save and a correction refuse free T printed in nmol/L with pmol/L numbers', () => {
    const appended = appendLabValue(base(), {
      metricName: 'Free Testosterone', value: 312.6, unit: 'nmol/L', referenceLow: 163, referenceHigh: 473, recordedAt: '2026-08-14', now: NOW,
    });
    expect(appended.ok).toBe(false);
    if (!appended.ok) {
      expect(appended.reason).toBe('unknown-unit');
      expect(appended.message).toContain('probably wrong (nmol/L vs pmol/L)');
      expect(appended.message).not.toContain('312');
    }

    const bulk = bulkAppendValues(base(), [
      { kind: 'lab', metricName: 'Free Testosterone', value: 312.6, unit: 'nmol/L', referenceLow: 163, referenceHigh: 473, recordedAt: '2026-08-14', source: 'lab_import' },
      { kind: 'lab', metricName: 'Free Testosterone', value: 0.45, unit: 'nmol/L', recordedAt: '2026-08-15', source: 'lab_import' },
    ], NOW);
    expect(bulk.saved).toHaveLength(1);
    expect(bulk.saved[0]).toMatchObject({ value: 450, unit: 'pmol/L', recordedAt: '2026-08-15' });
    expect(bulk.refused).toEqual([{ key: 'free_testosterone', unit: 'nmol/L', message: expect.stringContaining('not a measured value'), fault: 'ceiling' }]);

    const id = bulk.saved[0].id;
    const corrected = correctValue(bulk.file, { id, newValue: 312.6, unit: 'nmol/L', now: NOW });
    expect(corrected.ok).toBe(false);
    if (!corrected.ok) expect(corrected.message).toContain('not a measured value');
  });
});

// US-03 AC7 (Brad, 2026-10-31): the record's own writes refuse a lipid or ApoB of 0.
describe('US-03 AC7 — the record refuses 0 for lipids and ApoB, and takes it for PSA and Lp(a)', () => {
  it.each([
    ['ldl', 'LDL-c'], ['total_cholesterol', 'Total cholesterol'], ['hdl', 'HDL'], ['triglycerides', 'Triglycerides'], ['apob', 'ApoB'],
  ])('appendMeasurement refuses %s 0, in SI and in US units', (metricType, label) => {
    for (const unit of [undefined, UNIT_DEFS[metricType as MetricType].label.conventional]) {
      const result = appendMeasurement(base(), { metricType, value: 0, unit, recordedAt: '2026-08-01', now: NOW });
      expect(result).toMatchObject({ ok: false, reason: 'out-of-range', message: `${label} must be above 0 (got 0)` });
    }
  });

  it('a correction to 0 is refused and leaves the old row active', () => {
    const file = base();
    const result = correctValue(file, { id: 'm1', newValue: 0, now: NOW });
    expect(result).toMatchObject({ ok: false, reason: 'out-of-range', message: 'LDL-c must be above 0 (got 0)' });
    expect(file.labValues.find(m => m.id === 'm1')?.status).toBe('active');
  });

  it('an upload save (bulkAppendValues) refuses LDL 0 below the range and saves PSA and Lp(a) 0', () => {
    const result = bulkAppendValues(base(), [
      { kind: 'measurement', metricType: 'ldl', value: 0, recordedAt: '2026-08-01', source: 'lab_import' },
      { kind: 'measurement', metricType: 'psa', value: 0, recordedAt: '2026-08-01', source: 'lab_import' },
      { kind: 'measurement', metricType: 'lpa', value: 0, recordedAt: '2026-08-01', source: 'lab_import' },
    ], NOW);
    expect(result.measurementRefusals).toEqual([
      { index: 0, metricType: 'ldl', reason: 'out-of-range', message: 'LDL-c must be above 0', bound: 'below' },
    ]);
    expect(result.saved.map(row => ['metricName' in row && row.metricName, row.value])).toEqual([['psa', 0], ['lpa', 0]]);
  });

  it('a tiny positive LDL still saves', () => {
    expect(ok(appendMeasurement(base(), { metricType: 'ldl', value: 0.2, recordedAt: '2026-08-01', now: NOW })).row.value).toBe(0.2);
  });
});

// Mount 3a (US-29 AC4a): a bare day and ISO midnight name one slot, so an append in one form onto an active row held in
// the other is skipped as the same slot, for a core value and for another lab, both ways.
describe('bulkAppendValues: a bare day and ISO midnight are one slot', () => {
  const ISO = '2025-09-02T00:00:00.000Z';
  const DAY = '2025-09-02';
  it.each([
    ['a core value, ISO held, bare day appended', 'measurement', ISO, DAY],
    ['a core value, bare day held, ISO appended', 'measurement', DAY, ISO],
    ['another lab, ISO held, bare day appended', 'lab', ISO, DAY],
    ['another lab, bare day held, ISO appended', 'lab', DAY, ISO],
  ] as const)('%s: skipped, no second active row', (_case, kind, held, appended) => {
    const row = (recordedAt: string, value: number) => (kind === 'measurement'
      ? { kind, metricType: 'ldl', value, recordedAt, source: 'lab_import' as const }
      : { kind, metricName: 'ferritin', value, unit: 'µg/L', recordedAt, source: 'lab_import' as const });
    const first = bulkAppendValues(base(), [row(held, 2.8)], NOW);
    expect(first.saved).toHaveLength(1);
    const second = bulkAppendValues(first.file, [row(appended, 3.1)], NOW);
    expect(second.saved).toEqual([]);
    expect(second.skippedDuplicates).toBe(1);
    const name = kind === 'measurement' ? 'ldl' : 'ferritin';
    expect(second.file.labValues.filter((l) => l.metricName === name && l.status === 'active' && l.recordedAt.startsWith(DAY))).toHaveLength(1);
  });
});
