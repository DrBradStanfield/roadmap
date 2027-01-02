/**
 * US-06 AC43: fluvastatin and lovastatin, which the chat saves and the form does
 * not offer, count as a statin being taken. Values are synthetic.
 */
import { describe, it, expect } from 'vitest';
import { calculateHealthResults } from './calculations';
import { buildChatContextJson, chatContextOf } from './chat-context';
import { parseProposedEdit, PROPOSE_MEDICATION_EDIT_TOOL } from './chat-edits';
import { planMedications, savedDoseMg } from './chat-edit-dose';
import { recordMedicationWrite } from './record-medication-form';
import type { HealthInputs } from './types';

const NOW = new Date('2027-02-15T12:00:00Z');
const PERSON: HealthInputs = { heightCm: 175, sex: 'male', birthYear: 1970, birthMonth: 1, weightKg: 75, waistCm: 80, lpa: 200 };
const ON_STATIN = 'The FDA advises most people to stop a statin once they know they are pregnant';

function savedByChat(drugName: string) {
  const edit = parseProposedEdit(PROPOSE_MEDICATION_EDIT_TOOL.name, { medicationKey: 'statin', drugName });
  if (edit?.kind !== 'medication') throw new Error(`"${drugName}" was not saved`);
  return { medicationKey: 'statin', drugName: edit.drugName, doseValue: edit.doseValue, doseUnit: edit.doseUnit };
}
const row = (medicationKey: string, drugName: string) => ({ medicationKey, drugName, doseValue: null, doseUnit: null });
const planOf = (inputs: HealthInputs, rows: ReturnType<typeof savedByChat>[]) =>
  calculateHealthResults(inputs, 'si', planMedications(rows, savedDoseMg), {}, undefined, NOW).suggestions;
const medicines = (cards: ReturnType<typeof planOf>) => cards.filter((c) => c.category === 'medication');

const TOLD = ['fluvastatin', 'fluvastatin 20mg', 'Fluvastatin 40mg', 'FLUVASTATIN 80 mg', 'lovastatin', 'Lovastatin 10mg', 'lovastatin 20mg', 'LOVASTATIN 40mg'];
const ABOVE_TARGET: Array<Partial<HealthInputs>> = [
  { apoB: 0.5 }, { apoB: 0.8 }, { apoB: 1.2 }, { apoB: 1.6 }, { ldlC: 1.4 }, { ldlC: 3 }, { ldlC: 4.2 }, { ldlC: 5.5 },
];

describe('US-06 AC43: fluvastatin and lovastatin count as a statin being taken', () => {
  it.each(TOLD)('%s told to the chat: the plan names Ezetimibe next, as for pravastatin', (told) => {
    for (const marker of ABOVE_TARGET) {
      const inputs = { ...PERSON, ...marker };
      const cards = medicines(planOf(inputs, [savedByChat(told)]));
      expect(cards.map((c) => c.id), JSON.stringify(marker)).toEqual(['med-ezetimibe']);
      expect(cards).toEqual(medicines(planOf(inputs, [savedByChat('pravastatin 40mg')])));
      expect(cards[0]!.description).toContain(ON_STATIN);
    }
  });

  it('at target, no medicine card shows', () => {
    for (const marker of [{ apoB: 0.49 }, { ldlC: 1.39 }]) expect(medicines(planOf({ ...PERSON, ...marker }, [savedByChat('lovastatin 20mg')]))).toEqual([]);
  });

  it.each(TOLD)('%s: the chat gets the card the plan shows, with its text, and the name', (told) => {
    const saved = savedByChat(told);
    const inputs = { ...PERSON, apoB: 1.2 };
    const context = JSON.parse(buildChatContextJson(chatContextOf(inputs, 'si', [{ ...saved, id: 'm', updatedAt: NOW.toISOString() }], [], []))!);
    expect(context.medications.statin.drug).toBe(saved.drugName.toLowerCase());
    const card = context.currentSuggestions.find((c: { id: string }) => c.id === 'med-ezetimibe');
    expect(card.description).toBe(medicines(planOf(inputs, [saved]))[0]!.description);
  });

  // What follows Ezetimibe is not decided for a statin with no listed doses.
  it.each(['yes', 'not_tolerated'])('with Ezetimibe answered %j, the statin card stays', (ezetimibe) => {
    for (const told of TOLD) {
      expect(medicines(planOf({ ...PERSON, apoB: 1.2 }, [savedByChat(told), row('ezetimibe', ezetimibe)])).map((c) => c.id)).toEqual(['med-statin']);
    }
  });

  it.each(['none', 'tier_1', 'cerivastatin', 'Atorvastatin', 'constructor'])('a stored %j stays on the statin step', (name) => {
    expect(medicines(planOf({ ...PERSON, apoB: 1.2 }, [row('statin', name)])).map((c) => c.id)).toEqual(['med-statin']);
  });

  it.each(['lovastatin', 'FLUVASTATIN', 'pravastatin'])('a %s saved as weekly prints no daily dose on the Lp(a) card (AC42)', (name) => {
    const lpa = (doseUnit: string) => planOf({ ...PERSON, apoB: 1.2 }, [{ medicationKey: 'statin', drugName: name, doseValue: 40, doseUnit }]).find((c) => c.id === 'lpa-elevated')!.description;
    const shown = name.charAt(0).toUpperCase() + name.slice(1).toLowerCase();
    expect(lpa('mg')).toContain(`Statin: ${shown} 40mg\n`);
    expect(lpa('mg weekly')).toContain(`Statin: ${shown}\n`);
  });

  it('the saved row keeps the form it had', () => {
    expect(savedByChat('Lovastatin 20mg')).toEqual({ medicationKey: 'statin', drugName: 'Lovastatin', doseValue: 20, doseUnit: 'mg' });
    expect(recordMedicationWrite({}, 'statin', 'lovastatin')).toEqual({ medicationKey: 'statin', drugName: 'lovastatin', doseValue: null, doseUnit: null });
  });
});
