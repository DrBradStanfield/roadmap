/**
 * US-06 AC24: "On a PCSK9 inhibitor?" asks no dose, so "Yes" records none.
 * A new Yes saves drug name 'yes' with no dose; an old row ('pcsk9i', 140 mg)
 * is never rewritten and still reads "yes", and no card, chart pin or chat
 * context shows its 140 mg. A dose the person states in chat is kept and shows.
 */
import { describe, expect, it } from 'vitest';
import { medicationWrites } from './medication-form';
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

  const pins = (rows: Array<Record<string, unknown>>) => medicationAnnotations(medicationChanges(rows.map((r, i) => (
    { id: `h${i}`, updatedAt: `2026-10-0${i + 1}T09:00:00Z`, ...r })) as FileMedication[])).ldl.map(a => a.label);

  it('(d) a chart pin names "PCSK9 inhibitor" and no dose for the old form row or the new one', () => {
    expect(pins([{ ...OLD_ROW, changeType: 'started' }, { ...NEW_ROW, changeType: 'started' }]))
      .toEqual(['Recorded start: PCSK9 inhibitor', 'Recorded start: PCSK9 inhibitor']);
  });

  it('(d) a chat row with a stated dose shows it, on a start and on a dose change', () => {
    const stated = { medicationKey: 'pcsk9i', drugName: 'yes', doseUnit: 'mg' };
    expect(pins([{ ...stated, doseValue: 75, changeType: 'started' }, { ...stated, doseValue: 150, changeType: 'dose_changed' }]))
      .toEqual(['Recorded start: PCSK9 inhibitor 75mg', 'Recorded dose change: PCSK9 inhibitor 150mg']);
  });

  it('(d) a pcsk9i-named row with a dose other than the form\'s 140 mg shows its dose', () => {
    expect(pins([{ ...OLD_ROW, doseValue: 75, changeType: 'started' }])).toEqual(['Recorded start: PCSK9 inhibitor 75mg']);
  });

  it('(d) a stated 75 mg over the form\'s dose-less Yes is a dose change, and its pin shows the dose', () => {
    let file = createEmptyFile({ deviceId: 'd', now: '2026-11-01T09:00:00Z' });
    file = upsertMedication(file, NEW_ROW, '2026-11-01T09:00:00Z').file;
    const result = upsertMedication(file, { medicationKey: 'pcsk9i', drugName: 'yes', doseValue: 75, doseUnit: 'mg' }, '2026-11-02T09:00:00Z');
    expect(result.changeType).toBe('dose_changed');
    expect(medicationAnnotations(medicationChanges(result.file.medicationHistory)).ldl.map(a => a.label))
      .toEqual(['Recorded start: PCSK9 inhibitor', 'Recorded dose change: PCSK9 inhibitor 75mg']);
  });

  it('(d) a dose-change pin on the old form shape shows no dose; a free-text drug name stays as written', () => {
    expect(pins([{ ...OLD_ROW, changeType: 'dose_changed' }])).toEqual(['Recorded dose change: PCSK9 inhibitor']);
    expect(pins([{ medicationKey: 'pcsk9i', drugName: 'Repatha 140mg', doseValue: null, doseUnit: null, changeType: 'started' }]))
      .toEqual(['Recorded start: Repatha 140mg']);
  });

  it('(d) the chat prompt reads "yes" and shows no PCSK9 dose: old form row, new form row, or a stated 75 mg', () => {
    const chatRow = { medicationKey: 'pcsk9i', drugName: 'yes', doseValue: 75, doseUnit: 'mg' } as unknown as typeof OLD_ROW;
    for (const row of [OLD_ROW, NEW_ROW, chatRow]) {
      const json = buildChatContextJson(chatContextOf({ ...PROFILE, apoB: 1.0 }, 'si', [api(row)], [], []));
      expect(json).not.toBeNull();
      expect(JSON.parse(json!).medications).toEqual({ pcsk9i: 'yes' });
      expect(json).not.toMatch(/(140|75)\s*mg/i);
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

  it('a dose stated in chat is kept, and restating it over the same row writes no history', () => {
    const edit = parseProposedEdit(PROPOSE_MEDICATION_EDIT_TOOL.name, { medicationKey: 'pcsk9i', drugName: 'Praluent 75 mg' });
    const stated = { medicationKey: 'pcsk9i', drugName: 'yes', doseValue: 75, doseUnit: 'mg' };
    expect(edit).toEqual({ kind: 'medication', ...stated });
    const file = { ...createEmptyFile({ deviceId: 'd', now: '2026-11-01T09:00:00Z' }),
      medications: [{ id: 'm', ...stated, updatedAt: '2026-11-01T09:00:00Z' }] as FileMedication[] };
    const { kind: _kind, ...save } = edit as typeof stated & { kind: string };
    const result = upsertMedication(file, save, '2026-11-02T09:00:00Z');
    expect(result.changeType).toBeNull();
    expect(result.file.medicationHistory).toEqual([]);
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
