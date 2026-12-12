// US-05 AC2: the unit a core value is shown and typed in, shared by the
// website's matrices and the iPhone app (US-25 AC20).
import { describe, expect, it } from 'vitest';
import { cellDecimalPlaces, cellFromSI, cellLabel, cellRange, cellText, cellToSI, isCellMetric, isLpaUnit, labRangeMessage, recordLpaUnit, typedRangeError, type CellUnit } from './cell-unit';
import { LPA_UNITS, UNIT_DEFS, type MetricType } from './units';

describe('cell units (US-05 AC2)', () => {
  it('reads Lp(a)\'s saved unit, else the units\' default', () => {
    expect(isLpaUnit('mg/L')).toBe(true);
    expect(isLpaUnit('mmol/L')).toBe(false);
    expect(recordLpaUnit('mg/L', 'si')).toBe('mg/L');
    expect(recordLpaUnit(undefined, 'conventional')).toBe('mg/dL');
    expect(recordLpaUnit(42, 'si')).toBe('nmol/L');
    expect(recordLpaUnit(undefined, undefined)).toBe('nmol/L');
  });

  it('shows, reads and bounds Lp(a) in each of its units', () => {
    expect(['nmol/L', 'mg/dL', 'mg/L'].map((u) => cellText('lpa', 124, u as 'mg/L'))).toEqual(['124', '49.6', '496']);
    expect(cellToSI('lpa', 156, 'mg/dL')).toBeCloseTo(390, 9);
    expect(cellToSI('lpa', 93, 'mg/L')).toBeCloseTo(23.25, 9);
    expect(cellFromSI('lpa', 125, 'mg/L')).toBe(500);
    expect(cellDecimalPlaces('lpa', 'mg/dL')).toBe(1);
    expect(cellLabel('lpa', 'mg/L')).toBe('mg/L');
    expect(cellRange('lpa', 'mg/L')).toEqual({ min: 0, max: 3000 });
    expect(cellLabel('ldl', 'conventional')).toBe('mg/dL');
  });
});

// US-13 AC26: a core metric the units table does not know gets no range, unit or typing in the
// upload review. A read value may name anything (the extraction's schema takes any text), so a name
// every JavaScript object inherits is not one the table holds.
describe('isCellMetric (US-13 AC26)', () => {
  it.each(['constructor', 'toString', '__proto__', 'hasOwnProperty'])('%s is not a core metric the table holds', (name) => {
    expect(isCellMetric(name)).toBe(false);
  });

  it('every metric the table holds is one', () => {
    expect(Object.keys(UNIT_DEFS).filter((m) => !isCellMetric(m))).toEqual([]);
  });
});

// US-66 AC6 (US-73 AC8): a core value typed in a printed unit and refused, said in that unit.
describe('labRangeMessage (US-66 AC6)', () => {
  it('names Lp(a)\'s range in the one of its three units typed, never another of them', () => {
    expect(labRangeMessage('lpa', 'mg/L', 'above')).toBe('Max 3000 mg/L');
    expect(labRangeMessage('lpa', 'mg/dl', 'above')).toBe(`Max ${cellRange('lpa', 'mg/dL').max} mg/dL`);
    expect(labRangeMessage('lpa', 'nmol/L', 'above')).toBe(`Max ${cellRange('lpa', 'nmol/L').max} nmol/L`);
  });

  it('names any other metric\'s range in the system of the unit typed; null for a unit it does not take', () => {
    expect(labRangeMessage('ldl', 'mg/dL', 'above')).toMatch(/^Max \d+ mg\/dL$/);
    expect(labRangeMessage('ldl', 'mmol/L', 'below')).toMatch(/ mmol\/L$/);
    expect(labRangeMessage('ldl', 'furlongs', 'above')).toBeNull();
  });

  // US-66 AC6 (US-73 AC8): ApoB typed in mg/L (a thousandth of g/L) is told its limit in mg/L, as a
  // whole number with no floating-point tail, the unit named as typed and trimmed.
  it('names ApoB\'s range in mg/L when typed in mg/L, and in g/L or mg/dL as before', () => {
    expect(labRangeMessage('apob', 'mg/L', 'above')).toBe('Max 3000 mg/L');
    expect(labRangeMessage('apob', 'mg/L', 'below')).toBe('Must be above 0 mg/L');
    expect(labRangeMessage('apob', ' mg/l ', 'above')).toBe('Max 3000 mg/l');
    expect(labRangeMessage('apob', 'g/L', 'above')).toBe('Max 3 g/L');
    expect(labRangeMessage('apob', 'mg/dL', 'above')).toBe('Max 300 mg/dL');
  });

  it('keeps Lp(a)\'s and PSA\'s words as they were', () => {
    expect(labRangeMessage('lpa', 'mg/L', 'below')).toBe('Min 0 mg/L');
    expect(labRangeMessage('psa', 'µg/L', 'above')).toBe('Max 10000 ng/mL');
  });
});

// US-25 AC44: a number typed past an end of its range, in the words the web's cells show, in the
// unit it was typed in. The iPhone's adds answer with the same function.
describe('typedRangeError (US-25 AC44)', () => {
  const units = (metric: MetricType): CellUnit[] => (metric === 'lpa' ? [...LPA_UNITS] : ['si', 'conventional']);
  const metrics = Object.keys(UNIT_DEFS) as MetricType[];

  it('says each metric\'s ends in every unit it is typed in, and nothing inside them', () => {
    for (const metric of metrics) {
      for (const unit of units(metric)) {
        const { min, max, minExclusive } = cellRange(metric, unit);
        const label = cellLabel(metric, unit);
        expect(typedRangeError(metric, max * 2 + 1, unit), `${metric} ${unit}`).toBe(`Max ${max} ${label}`);
        expect(typedRangeError(metric, max, unit), `${metric} ${unit} at max`).toBeNull();
        expect(typedRangeError(metric, minExclusive ? min : min - 1, unit), `${metric} ${unit} below`)
          .toBe(minExclusive ? `Must be above ${min} ${label}` : `Min ${min} ${label}`);
      }
    }
  });

  it('pins the sentences a person reads', () => {
    expect(typedRangeError('weight', 900, 'conventional')).toBe('Max 661 lbs');
    expect(typedRangeError('weight', 900, 'si')).toBe('Max 300 kg');
    expect(typedRangeError('waist', 8, 'conventional')).toBe('Min 16 in');
    expect(typedRangeError('ldl', 0, 'si')).toBe('Must be above 0 mmol/L');
    expect(typedRangeError('systolic_bp', 501, 'si')).toBe('Max 250 mmHg');
    expect(['nmol/L', 'mg/dL', 'mg/L'].map((u) => typedRangeError('lpa', 6001, u as CellUnit))).toEqual(['Max 750 nmol/L', 'Max 300 mg/dL', 'Max 3000 mg/L']);
  });
});
