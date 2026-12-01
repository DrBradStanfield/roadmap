// US-06 AC25: the iPhone's supplement dose box stops at the web's limit. The box's
// typing guard runs in Swift (TypedNumber), outside the engine, so the number is
// written twice; this fails if the Swift copy drifts from SUPPLEMENT_DOSE_MAX.
// A dose stored above the limit (an older phone allowed 99999.99) still reaches
// the phone and survives an unrelated save. Synthetic values.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyEdit, myData, newRecord } from './my-data';
import { SUPPLEMENT_DOSE_MAX } from '../../packages/health-core/src/supplement-dose';
import type { RoadmapFile } from '../../packages/health-core/src/roadmap-file';

const swift = readFileSync(join(__dirname, '../HealthRoadmap/MyData/TypedNumber.swift'), 'utf8');
const NOW = '2026-12-02T08:00:00.000Z';
const LATER = '2026-12-02T09:00:00.000Z';

/** The declared limit, only when a plain number is the whole right-hand side of its line. */
const declaredMax = (source: string): string | undefined =>
  source.match(/^[ \t]*static let doseMax: Double = (\d+(?:\.\d+)?)[ \t]*$/m)?.[1];

describe('US-06 AC25: the phone dose limit matches the web', () => {
  it('TypedNumber.doseMax is SUPPLEMENT_DOSE_MAX', () => {
    const max = declaredMax(swift);
    expect(max, 'TypedNumber.swift declares doseMax as a plain number').toBeDefined();
    expect(Number(max)).toBe(SUPPLEMENT_DOSE_MAX);
  });

  it('the dose box is the one that carries it', () => {
    expect(swift).toMatch(/^[ \t]*static let dose = TypedNumber\([^)]*limit: doseMax\)/m);
  });

  it('the matcher takes only a whole literal, never the first number of an expression', () => {
    const line = (rhs: string) => `    static let doseMax: Double = ${rhs}\n`;
    expect(declaredMax(line('99999'))).toBe('99999');
    expect(declaredMax(line('99999.99'))).toBe('99999.99');
    expect(declaredMax(line('99999 + 1'))).toBeUndefined();
    expect(declaredMax(line('99999 // web'))).toBeUndefined();
    expect(declaredMax('    // static let doseMax: Double = 99999\n'), 'a commented-out line').toBeUndefined();
  });
});

describe('US-06 AC25: a dose stored above the limit', () => {
  function stored(dose: number): RoadmapFile {
    const outcome = applyEdit(newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland'),
      { kind: 'supplement', supplementKey: 'vitamin_d', supplementName: 'Vitamin D', doseValue: dose, doseUnit: null, status: 'active' }, NOW);
    if (!outcome.ok) throw new Error(outcome.message);
    return outcome.file;
  }

  it.each([99999.99, 100000])('%s reaches the phone as stored and is kept by a unit change', (dose) => {
    const file = stored(dose);
    expect(myData(file, NOW).supplements.active).toEqual([expect.objectContaining({ key: 'vitamin_d', dose })]);
    // The phone's unit change sends the row's own dose back (SupplementsSection.swift).
    const unit = applyEdit(file, { kind: 'supplement', supplementKey: 'vitamin_d', supplementName: 'Vitamin D', doseValue: dose, doseUnit: 'IU', status: 'active' }, LATER);
    if (!unit.ok) throw new Error(unit.message);
    expect(unit.file.supplements).toEqual([expect.objectContaining({ doseValue: dose, doseUnit: 'IU' })]);
  });
});
