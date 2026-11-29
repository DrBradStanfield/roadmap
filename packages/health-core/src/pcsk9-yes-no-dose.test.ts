/**
 * US-06 AC24: "On a PCSK9 inhibitor?" asks no dose, so "Yes" records none.
 * A new Yes saves drug name 'yes' with no dose; an old row ('pcsk9i', 140 mg)
 * is never rewritten and still reads "yes", and no card, chart pin, chat
 * context or chat banner shows a PCSK9 dose from either row.
 */
import { describe, expect, it } from 'vitest';
import { medicationWrites } from './input-form';
import { medicationsToInputs, type ApiMedication } from './mappings';
import { medicationAnnotations, medicationChanges } from './medication-annotations';
import { buildChatContextJson, chatContextOf } from './chat-context';
import { parseProposedEdit, PROPOSE_MEDICATION_EDIT_TOOL } from './chat-edits';
import { upsertMedication } from './state-edits';
import { createEmptyFile, type FileMedication } from './roadmap-file';
import { calculateHealthResults } from './calculations';

const OLD_ROW = { medicationKey: 'pcsk9i', drugName: 'pcsk9i', doseValue: 140, doseUnit: 'mg' };
const NEW_ROW = { medicationKey: 'pcsk9i', drugName: 'yes', doseValue: null, doseUnit: null };
const api = (row: typeof OLD_ROW | typeof NEW_ROW): ApiMedication => ({ id: 'p', updatedAt: '2026-11-01T00:00:00Z', ...row });
const PROFILE = { sex: 'male' as const, heightCm: 180, birthYear: 1970 };

describe('US-06 AC24: a PCSK9 inhibitor "Yes" records no dose', () => {
  it('(a) the form\'s Yes writes drug "yes" and no dose', () => {
    expect(medicationWrites({}, true, 'pcsk9i', 'yes')).toEqual([NEW_ROW]);
    expect(medicationWrites({}, false, 'pcsk9i', 'yes')).toEqual([NEW_ROW]);
  });

  it('(b) the new row reads "yes"; (c) an old pcsk9i/140 mg row still reads "yes"', () => {
    expect(medicationsToInputs([api(NEW_ROW)]).pcsk9i).toBe('yes');
    expect(medicationsToInputs([api(OLD_ROW)]).pcsk9i).toBe('yes');
  });

  it('(d) no chart pin shows a PCSK9 dose, from an old row or a new one', () => {
    const history = [
      { id: 'h1', ...OLD_ROW, changeType: 'started', updatedAt: '2026-10-01T09:00:00Z' },
      { id: 'h2', ...OLD_ROW, changeType: 'dose_changed', updatedAt: '2026-10-02T09:00:00Z' },
      { id: 'h3', ...NEW_ROW, changeType: 'started', updatedAt: '2026-10-03T09:00:00Z' },
    ] as FileMedication[];
    const labels = medicationAnnotations(medicationChanges(history)).ldl.map(a => a.label);
    expect(labels).toEqual(['Recorded start: Pcsk9i', 'Recorded dose change: Pcsk9i', 'Recorded start: Pcsk9i']);
    for (const label of labels) expect(label).not.toMatch(/\d+\s*mg/i);
  });

  it('(d) the chat context reads "yes" and carries no PCSK9 dose, from either row', () => {
    for (const row of [OLD_ROW, NEW_ROW]) {
      const json = buildChatContextJson(chatContextOf({ ...PROFILE, apoB: 1.0 }, 'si', [api(row)], [], []));
      expect(json).not.toBeNull();
      expect(JSON.parse(json!).medications).toEqual({ pcsk9i: 'yes' });
      expect(json).not.toMatch(/140\s*mg/i);
    }
  });

  it('(d) no plan card names a PCSK9 dose, from either row', () => {
    for (const row of [OLD_ROW, NEW_ROW]) {
      const results = calculateHealthResults({ ...PROFILE, apoB: 1.0, lpa: 200 }, 'si', medicationsToInputs([api(row)]));
      const text = JSON.stringify(results.suggestions);
      expect(text).toContain('PCSK9 inhibitor: taking');
      expect(text).not.toMatch(/140\s*mg/i);
    }
  });

  it('(d) a chat "Repatha 140mg" or a stated dose saves "yes" with no dose', () => {
    for (const input of [
      { medicationKey: 'pcsk9i', drugName: 'Repatha 140mg' },
      { medicationKey: 'pcsk9i', drugName: 'evolocumab', doseValue: 140, doseUnit: 'mg' },
      { medicationKey: 'pcsk9i', drugName: 'pcsk9i', doseValue: 420 },
    ]) {
      expect(parseProposedEdit(PROPOSE_MEDICATION_EDIT_TOOL.name, input)).toEqual({ kind: 'medication', ...NEW_ROW });
    }
  });

  it('(e) Yes, No, then Yes again appends a history row each time and leaves the old row untouched', () => {
    const now = (d: number) => `2026-11-0${d}T09:00:00Z`;
    let file = createEmptyFile({ deviceId: 'd', now: now(1) });
    file = { ...file, medications: [{ id: 'old', ...OLD_ROW, updatedAt: now(1) }] as FileMedication[],
      medicationHistory: [{ id: 'h0', ...OLD_ROW, changeType: 'started', updatedAt: now(1) }] as FileMedication[] };
    const oldHistory = structuredClone(file.medicationHistory);
    for (const [value, d] of [['no', 2], ['yes', 3]] as const) {
      for (const save of medicationWrites(medicationsToInputs(file.medications), true, 'pcsk9i', value)) file = upsertMedication(file, save, now(d)).file;
    }
    expect(file.medicationHistory.slice(0, 1)).toEqual(oldHistory);
    expect(file.medicationHistory.slice(1).map(h => [h.changeType, h.drugName, h.doseValue])).toEqual([['stopped', 'no', null], ['started', 'yes', null]]);
    expect(file.medications).toHaveLength(1);
    expect(medicationsToInputs(file.medications).pcsk9i).toBe('yes');
  });
});
