import { describe, expect, it } from 'vitest';
import { applyEdit, newRecord } from './my-data';
import { myData } from '../../packages/health-core/src/record-rows';
import type { RoadmapFile } from '../../packages/health-core/src/roadmap-file';

const NOW = '2026-12-02T08:00:00.000Z';
const LATER = '2026-12-02T09:00:00.000Z';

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
    const unit = applyEdit(file, { kind: 'supplement', supplementKey: 'vitamin_d', supplementName: 'Vitamin D', doseValue: dose, doseUnit: 'IU', status: 'active' }, LATER);
    if (!unit.ok) throw new Error(unit.message);
    expect(unit.file.supplements).toEqual([expect.objectContaining({ doseValue: dose, doseUnit: 'IU' })]);
  });
});
