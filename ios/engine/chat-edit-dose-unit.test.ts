import { describe, expect, it } from 'vitest';
import { applyEdit } from './my-data';
import { chatContextJson, chatEditsJson, screenJson } from './entry';
import { buildChatContextJson, buildRecordChatContextJson } from '../../packages/health-core/src/chat-context';
import { parseProposedEdits } from '../../packages/health-core/src/chat-edits';
import type { RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { localDay } from '../../packages/health-core/src/merge';
import { NOW, nz } from './blood-pressure.test-helpers';

const TODAY = localDay(NOW);
const proposed = (drugName: string, doseValue: number, doseUnit: string) => parseProposedEdits([{
  type: 'tool_use', name: 'propose_medication_edit', input: { medicationKey: 'glp1', drugName, doseValue, doseUnit },
}]);

function saved(edits: unknown, file = nz()): RoadmapFile {
  const outcome = applyEdit(file, { kind: 'chatEdits', part: 'medications', edits, today: TODAY }, NOW);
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

describe('US-67 AC2b (2026-12-27): the iPhone chat and a weekly dose of a statin', () => {
  const statin = (doseUnit: string, doseValue = 5) => parseProposedEdits([{
    type: 'tool_use', name: 'propose_medication_edit', input: { medicationKey: 'statin', drugName: 'rosuvastatin', doseValue, doseUnit },
  }]);
  it('"mg weekly" changes nothing in the record; "mg" and a blank unit save 5', () => {
    const held = (unit: string) => saved(statin(unit)).medications.find((m) => m.medicationKey === 'statin');
    expect(held('mg weekly')).toBeUndefined();
    expect(held('mg')).toMatchObject({ doseValue: 5, doseUnit: 'mg' });
    expect(held(' ')).toMatchObject({ doseValue: 5, doseUnit: null });
  });

  it('10 mg on record stays when "5 mg weekly" or "5 mg every other day" is proposed', () => {
    const before = saved(statin('mg', 10));
    for (const unit of ['mg weekly', 'mg every other day']) expect(saved(statin(unit), before).medications).toEqual(before.medications);
    expect(saved(statin('mg'), before).medications.find((m) => m.medicationKey === 'statin')).toMatchObject({ doseValue: 5 });
  });
});

describe('US-67 AC9: the iPhone engine reads a saved microgram dose in mg, or as no dose', () => {
  const withMeds = (...rows: Array<[string, string, number, string]>): RoadmapFile => ({
    ...nz(), medications: rows.map(([medicationKey, drugName, doseValue, doseUnit], i) =>
      ({ id: `m${i}`, medicationKey, drugName, doseValue, doseUnit, updatedAt: NOW, lamport: i + 1 })),
  });
  const read = (file: RoadmapFile) => {
    const screen = JSON.parse(screenJson(JSON.stringify(file), NOW, 'phone'));
    const medicine = (key: string) => screen.myData.medicines.find((m: { key: string }) => m.key === key);
    const field = (key: string) => screen.myData.medications.flatMap((s: { groups: Array<{ fields: unknown[] }> }) => s.groups)
      .flatMap((g: { fields: unknown[] }) => g.fields).find((f: { key: string }) => f.key === key);
    return { screen, medicine, field };
  };

  // A null or absent movedRecord means the app has nothing to write back.
  it('semaglutide 250 mcg reads as 0.25 mg: the row, its dose and the form', () => {
    const file = withMeds(['glp1', 'semaglutide_injection', 250, 'mcg']);
    const { screen, medicine, field } = read(file);
    expect(medicine('glp1')).toMatchObject({ summary: 'Semaglutide injection 0.25 mg', dose: 0.25 });
    expect(field('glp1_dose')).toMatchObject({ value: '0.25' });
    expect(screen.movedRecord ?? null).toBeNull();
  });

  it('atorvastatin 20 mcg reads as no dose, and the row shows 20 mcg as saved', () => {
    const file = withMeds(['statin', 'atorvastatin', 20, 'mcg']);
    const { screen, medicine, field } = read(file);
    expect(medicine('statin')).toMatchObject({ status: 'taking', summary: 'Atorvastatin 20 mcg', dose: null });
    expect(field('statin_dose')).toMatchObject({ value: '' });
    expect(screen.movedRecord ?? null).toBeNull();
  });
});

describe('US-67 AC11: the iPhone chat reads a weekly dose with its saved words', () => {
  it.each([['mg weekly', { statin: '80 mg weekly' }], ["mg weekly with Zoe's tea", { statin: '80 (unit not listed)' }], ['mg', undefined]])('atorvastatin 80 "%s"', (doseUnit, words) => {
    const file: RoadmapFile = { ...nz(), medications: [{ id: 'm', medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 80, doseUnit, updatedAt: NOW, lamport: 1 }] };
    const context = JSON.parse(chatContextJson(JSON.stringify(file), NOW, 'phone'));
    expect(JSON.stringify(context)).not.toContain('Zoe');
    expect(JSON.parse(buildRecordChatContextJson(context)!).medications.dosesAsSaved).toEqual(words);
  });
});

describe('US-06 AC42: the plan in the iPhone chat for a statin not saved as every-day', () => {
  it.each(['mg weekly', 'mg every other day', 'mg with food'])('rosuvastatin 40 "%s"', (doseUnit) => {
    const med = (medicationKey: string, drugName: string, doseValue: number | null, unit: string | null) => ({ id: medicationKey, medicationKey, drugName, doseValue, doseUnit: unit, updatedAt: NOW, lamport: 1 });
    const file: RoadmapFile = { ...nz(), medications: [med('statin', 'rosuvastatin', 40, doseUnit), med('ezetimibe', 'yes', null, null)] };
    const context = { ...JSON.parse(chatContextJson(JSON.stringify(file), NOW, 'phone')), heightCm: 175, birthYear: 1970, birthMonth: 1, ldlC: 3 };
    const cards = JSON.parse(buildChatContextJson(context, undefined, { now: new Date(NOW) })!).currentSuggestions.filter((s: { id: string }) => s.id.startsWith('med-'));
    expect(cards.map((s: { id: string; title: string }) => [s.id, s.title])).toEqual([['med-statin-dose', 'Consider discussing your statin dose with your doctor']]);
  });
});
