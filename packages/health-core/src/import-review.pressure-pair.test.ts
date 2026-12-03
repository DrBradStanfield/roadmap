// US-02 AC16 (Brad 2026-12-04): on an upload's review, a blood pressure is one reading. A half Save would write
// without its other half is refused with the iPhone's words and holds Save, as an inverted pair does; a half the
// person unticked is previewed beside its report's other half; and a half is never "refused alone", so the
// review still places two readings of one half on a day. Synthetic values only.
import { describe, expect, it } from 'vitest';
import { classifyImportValues, refusedAlone, type ClassifiedValue } from './import-review';
import { core, EMPTY, lab, NOW, recordWith } from './import-review.test-helpers';
import { PRESSURE_NEEDS_BOTH } from './pressure-halves';

const sys = core({ metric: 'systolic_bp', valueSI: 120, displayValue: 120, displayUnit: 'mmHg' });
const dia = core({ metric: 'diastolic_bp', valueSI: 80, displayValue: 80, displayUnit: 'mmHg' });
const byRef = (values: ClassifiedValue[]) => Object.fromEntries(values.map((v) => [v.ref, v]));
const needsBoth = (v: ClassifiedValue) => v.refusal !== undefined && 'measurement' in v.refusal && v.refusal.measurement.message === PRESSURE_NEEDS_BOTH;

describe('US-02 AC16: the review and half a blood pressure', () => {
  it('a report that read one half, on a day holding neither: refused with the sentence, not written, Save held', () => {
    const { values, rows } = classifyImportValues([lab({ values: [sys] })], EMPTY, NOW);
    expect(values).toHaveLength(1);
    expect(values[0]).toMatchObject({ sent: true, writes: false, group: 'unsure', reasons: ['outOfRange'] });
    expect(needsBoth(values[0])).toBe(true);
    expect(rows).toEqual([]);
  });

  it('one half that completes a half the record holds is written', () => {
    const record = recordWith([{ kind: 'measurement', metricType: 'diastolic_bp', value: 80 }]);
    const { values, rows } = classifyImportValues([lab({ values: [sys] })], record, NOW);
    expect(values[0]).toMatchObject({ writes: true, group: 'sure' });
    expect(rows).toHaveLength(1);
  });

  it('a pair with its systolic unticked: the diastolic is refused alone; the systolic previews as its pair would save', () => {
    const { values, rows } = classifyImportValues([lab({ values: [sys, dia] }, { unsent: ['v0'] })], EMPTY, NOW);
    const { v0, v1 } = byRef(values);
    expect(needsBoth(v1)).toBe(true);
    expect(v1).toMatchObject({ sent: true, writes: false });
    expect(v0).toMatchObject({ sent: false, writes: false, group: 'sure' });
    expect(rows).toEqual([]);
  });

  it('a pair with both halves unticked previews each as the pair would save', () => {
    const { values } = classifyImportValues([lab({ values: [sys, dia] }, { unsent: ['v0', 'v1'] })], EMPTY, NOW);
    expect(values.map((v) => [v.ref, v.group, needsBoth(v)])).toEqual([['v0', 'sure', false], ['v1', 'sure', false]]);
  });

  it('a whole pair is written, both halves', () => {
    const { rows } = classifyImportValues([lab({ values: [sys, dia] })], EMPTY, NOW);
    expect(rows.map((r) => r.kind === 'measurement' && r.metricType)).toEqual(['systolic_bp', 'diastolic_bp']);
  });

  it('a half is never refused alone, so a day\'s readings of it are still placed', () => {
    const { rows } = classifyImportValues([lab({ values: [sys, dia] })], EMPTY, NOW);
    expect(rows.map((r) => refusedAlone(r, NOW))).toEqual([false, false]);
  });
});
