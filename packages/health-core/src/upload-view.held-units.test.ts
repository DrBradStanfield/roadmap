/**
 * US-13 AC3a: the saved value beside an upload conflict's Replace reads as the person's grid shows it: a core value at
 * its display step, in the unit the person reads that test in, its limit sign kept (US-12 AC20). The web's list
 * (`uploadList`), the view with the person's units (`uploadView` with `unitOf`), the iPhone's view (`uploadView` without
 * one, the engine door's call: the record's units) and the move-test clash line (`moveTestView`) agree. Another lab
 * test's saved value and a row no reader can read keep their words. Synthetic values.
 */
import { describe, expect, it } from 'vitest';
import { core, DAY, EMPTY, NOW, recordWith } from './import-review.test-helpers';
import type { UnifiedExtractionResult } from './lab-extraction';
import type { FileChoices } from './upload-choices';
import type { UploadFile, UploadState } from './upload-flow';
import { uploadReview } from './upload-review';
import { heldText, uploadView } from './upload-view';
import { uploadList } from './upload-list';
import { moveTestView } from './move-test-view';
import type { CellUnit } from './cell-unit';
import type { FileLabValue, RoadmapFile } from './roadmap-file';
import { toCanonicalValue, type MetricType, type UnitSystem } from './units';
import { UNREADABLE_VALUE_TEXT } from './upload-text';
import type { MovePlan } from './record-edits';

const CHOICES: FileChoices = { ticks: {}, testDay: null, previousDay: null, replace: {}, edits: {}, document: {} };
const read = (extraction: UnifiedExtractionResult): UploadFile =>
  ({ id: 'lab', name: 'lab.pdf', bytes: 1, hash: 'h-lab', pages: { count: 1, truncated: false }, status: { s: 'read', extraction, choices: CHOICES } });
const open = (values = [core()]): UploadState => ({ platform: 'web', run: 1, started: NOW, firstRead: null, phase: 'open',
  files: [read({ classification: 'lab_report', reportDate: DAY, values, additionalValues: [], unrecognized: [], document: null })] });
const units = (file: RoadmapFile, unitSystem: UnitSystem, lpaUnit?: string): RoadmapFile => ({ ...file, profile: { ...file.profile, unitSystem, ...(lpaUnit ? { lpaUnit } : {}) } } as RoadmapFile);
/** The record's own saved row for a test, as the review's held row. */
const saved = (file: RoadmapFile, metric: string) => [...file.labValues, ...file.measurements].find((r) => ('metricType' in r ? r.metricType : r.metricName) === metric)!;

/** Each reader's held text for the record's one conflict. */
function readers(record: RoadmapFile, unitOf: (m: MetricType) => CellUnit, values = [core()]) {
  const s = open(values);
  const review = uploadReview(s, record, NOW);
  const rows = (v: ReturnType<typeof uploadView>) => v.sections.flatMap((x) => (x.kind === 'unsure' ? x.rows : []));
  const list = uploadList(s, record, NOW, review, unitOf).rows.find((r) => r.replaces)!;
  const plan = { from: DAY, to: DAY, rows: [], matches: [], documentDated: false, clashes: [{ moving: saved(record, values[0].metric), held: saved(record, values[0].metric) }] } as unknown as MovePlan;
  return {
    list: list.held,
    view: rows(uploadView(s, record, NOW, review, true, unitOf)).find((r) => r.replaces)!.held,
    phone: rows(uploadView(s, record, NOW, review, true)).find((r) => r.replaces)!.held,
    move: moveTestView(plan, { from: DAY, unitOf }).clashes[0].held.replace(/^keep (.*) \(already there\)$/, '$1'),
  };
}

const ldl131 = toCanonicalValue('ldl', 131, 'conventional'); // 3.3876389966382208 mmol/L as stored

describe('US-13 AC3a: the saved value beside Replace reads at the display step, in the person\'s unit', () => {
  it('an LDL saved as 131 mg/dL reads "131 mg/dL" in a US-units record, not the stored 3.3876389966382208 mmol/L', () => {
    const record = units(recordWith([{ kind: 'measurement', metricType: 'ldl', value: ldl131 }]), 'conventional');
    expect(readers(record, () => 'conventional')).toEqual({ list: '131 mg/dL', view: '131 mg/dL', phone: '131 mg/dL', move: '131 mg/dL' });
  });

  it('the same row in a metric record reads "3.4 mmol/L" everywhere', () => {
    const record = units(recordWith([{ kind: 'measurement', metricType: 'ldl', value: ldl131 }]), 'si');
    expect(readers(record, () => 'si')).toEqual({ list: '3.4 mmol/L', view: '3.4 mmol/L', phone: '3.4 mmol/L', move: '3.4 mmol/L' });
  });

  it('the web follows a test\'s own unit chip (mmol/L in a US-units record); the iPhone view, given no chip, reads the record\'s units', () => {
    const record = units(recordWith([{ kind: 'measurement', metricType: 'ldl', value: ldl131 }]), 'conventional');
    const got = readers(record, (m) => (m === 'ldl' ? 'si' : 'conventional'));
    expect(got).toEqual({ list: '3.4 mmol/L', view: '3.4 mmol/L', phone: '131 mg/dL', move: '3.4 mmol/L' });
  });

  it('the audit\'s row, verbatim: a core LDL lab row held at the raw stored float', () => {
    const f = units(EMPTY, 'conventional');
    const row = { id: 'h1', metricName: 'ldl', value: ldl131, unit: 'mmol/L', core: true, recordedAt: '2026-01-01', createdAt: NOW, status: 'active', source: 'manual', referenceLow: null, referenceHigh: null, correctsId: null, externalId: null };
    const record = { ...f, labValues: [row] } as unknown as RoadmapFile;
    expect(heldText(row as FileLabValue, record)).toBe('131 mg/dL');
    expect(heldText(row as FileLabValue, units(record, 'si'))).toBe('3.4 mmol/L');
  });

  it('a limit keeps its sign and reads as its grid cell does (US-12 AC20, `limitCellText`)', () => {
    const lim = (unitSystem: UnitSystem) => {
      const record = units(recordWith([{ kind: 'measurement', metricType: 'ldl', value: 0.6, comparator: '<' } as never]), unitSystem);
      return heldText(saved(record, 'ldl'), record);
    };
    expect([lim('si'), lim('conventional')]).toEqual(['< 0.6 mmol/L', '< 23.202 mg/dL']);
  });

  it('Lp(a) reads in the record\'s own Lp(a) unit, as its grid does', () => {
    const lpa = (unitSystem: UnitSystem, lpaUnit?: string) => {
      const record = units(recordWith([{ kind: 'measurement', metricType: 'lpa', value: 125 }]), unitSystem, lpaUnit);
      return heldText(saved(record, 'lpa'), record);
    };
    expect([lpa('si'), lpa('conventional'), lpa('si', 'mg/L')]).toEqual(['125 nmol/L', '50.0 mg/dL', '500 mg/L']);
  });

  it('a vital the record holds reads at its step and in its unit too: 81.6 kg, 180 lbs', () => {
    const weight = (unitSystem: UnitSystem) => {
      const record = units(recordWith([{ kind: 'measurement', metricType: 'weight', value: toCanonicalValue('weight', 180, 'conventional') }]), unitSystem);
      return heldText(saved(record, 'weight'), record);
    };
    expect([weight('si'), weight('conventional')]).toEqual(['81.6 kg', '180 lbs']);
  });

  it('another lab test keeps its own number, limit sign and unit, and a row no reader can read keeps its words', () => {
    const lab = { id: 'x', metricName: 'Ferritin', value: 85.25, unit: 'µg/L', recordedAt: `${DAY}T00:00:00.000Z`, createdAt: NOW, source: 'manual', status: 'active', correctsId: null, referenceLow: null, referenceHigh: null };
    const record = units({ ...EMPTY, labValues: [lab] } as unknown as RoadmapFile, 'conventional');
    expect(heldText(lab as FileLabValue, record)).toBe('85.25 µg/L');
    const limit = { ...lab, id: 'y', value: 60, comparator: '>' };
    expect(heldText(limit as FileLabValue, { ...record, labValues: [limit] } as unknown as RoadmapFile)).toBe('> 60 µg/L');
    expect(heldText({ ...lab, value: 'x' } as unknown as FileLabValue, record)).toBe(UNREADABLE_VALUE_TEXT);
    expect(heldText(undefined, record)).toBeNull();
  });
});
