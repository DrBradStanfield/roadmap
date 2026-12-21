// US-67 AC2b: the iPhone engine door saves a chat dose stated in micrograms as
// mg, through the server's own parser, and its screen reads the mg dose.
import { describe, expect, it } from 'vitest';
import { applyEdit } from './my-data';
import { chatEditsJson, screenJson } from './entry';
import { parseProposedEdit } from '../../packages/health-core/src/chat-edits';
import type { RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { localDay } from '../../packages/health-core/src/merge';
import { NOW, nz } from './blood-pressure.test-helpers';

const TODAY = localDay(NOW);
const semaglutide = (doseValue: number, doseUnit: string) =>
  [parseProposedEdit('propose_medication_edit', { medicationKey: 'glp1', drugName: 'semaglutide_injection', doseValue, doseUnit })];

function saved(edits: unknown): RoadmapFile {
  const outcome = applyEdit(nz(), { kind: 'chatEdits', part: 'medications', edits, today: TODAY }, NOW);
  if (!outcome.ok) throw new Error(outcome.message);
  return outcome.file;
}

describe('US-67 AC2b: the iPhone engine saves a chat dose in micrograms as mg', () => {
  it.each([[250, 'mcg'], [250, 'µg'], [250, 'micrograms'], [0.25, 'mg']])('semaglutide %s %s', (dose, unit) => {
    const file = saved(semaglutide(dose, unit));
    expect(file.medications.find((m) => m.medicationKey === 'glp1')).toMatchObject({ doseValue: 0.25, doseUnit: 'mg' });
    const preview = JSON.parse(chatEditsJson(JSON.stringify(nz()), JSON.stringify(semaglutide(dose, unit)), NOW, 'phone', TODAY));
    expect(preview.medications.lines).toEqual([{ text: 'GLP-1 medication: Semaglutide injection (Ozempic/Wegovy) 0.25 mg' }]);
    const screen = JSON.parse(screenJson(JSON.stringify(file), NOW, 'phone'));
    expect(screen.myData.medicines.find((m: { key: string }) => m.key === 'glp1')).toMatchObject({ summary: 'Semaglutide injection 0.25 mg' });
  });
});
