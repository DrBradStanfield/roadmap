// US-67 AC2b: the iPhone engine door saves a chat dose stated in micrograms as
// mg, through the server's own parser, and its screen reads the mg dose; a dose
// the parser asks about reaches the engine as no edit, so nothing is saved.
import { describe, expect, it } from 'vitest';
import { applyEdit } from './my-data';
import { chatEditsJson, screenJson } from './entry';
import { parseProposedEdits } from '../../packages/health-core/src/chat-edits';
import type { RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { localDay } from '../../packages/health-core/src/merge';
import { NOW, nz } from './blood-pressure.test-helpers';

const TODAY = localDay(NOW);
const proposed = (drugName: string, doseValue: number, doseUnit: string) => parseProposedEdits([{
  type: 'tool_use', name: 'propose_medication_edit', input: { medicationKey: 'glp1', drugName, doseValue, doseUnit },
}]);

function saved(edits: unknown): RoadmapFile {
  const outcome = applyEdit(nz(), { kind: 'chatEdits', part: 'medications', edits, today: TODAY }, NOW);
  if (!outcome.ok) throw new Error(outcome.message);
  return outcome.file;
}

describe('US-67 AC2b: the iPhone engine saves a chat dose in micrograms as mg, or nothing', () => {
  it.each([[250, 'mcg'], [250, 'µg'], [250, 'micrograms'], [0.25, 'mg'], [0.25, 'mg/week']])('semaglutide %s %s', (dose, unit) => {
    const file = saved(proposed('semaglutide_injection', dose, unit));
    expect(file.medications.find((m) => m.medicationKey === 'glp1')).toMatchObject({ doseValue: 0.25, doseUnit: 'mg' });
    const preview = JSON.parse(chatEditsJson(JSON.stringify(nz()), JSON.stringify(proposed('semaglutide_injection', dose, unit)), NOW, 'phone', TODAY));
    expect(preview.medications.lines).toEqual([{ text: 'GLP-1 medication: Semaglutide injection (Ozempic/Wegovy) 0.25 mg' }]);
    const screen = JSON.parse(screenJson(JSON.stringify(file), NOW, 'phone'));
    expect(screen.myData.medicines.find((m: { key: string }) => m.key === 'glp1')).toMatchObject({ summary: 'Semaglutide injection 0.25 mg' });
  });

  it.each([
    ['semaglutide_injection', 24, 'mcg'], ['liraglutide', 1200, 'mcg'], ['semaglutide_injection', 250, 'mcg/week'],
    ['semaglutide_injection', 250, 'microgramme'], ['semaglutide_injection', 250, 'mcgs'], ['semaglutide_injection', 250, 'g'],
  ] as Array<[string, number, string]>)('%s %s %s: no edit arrives and the record keeps no GLP-1 dose', (drug, dose, unit) => {
    const edits = proposed(drug, dose, unit);
    expect(edits).toEqual([]);
    const preview = JSON.parse(chatEditsJson(JSON.stringify(nz()), JSON.stringify(edits), NOW, 'phone', TODAY));
    expect(JSON.stringify(preview)).not.toContain('GLP-1');
    expect(saved(edits).medications.find((m) => m.medicationKey === 'glp1')).toBeUndefined();
  });
});
