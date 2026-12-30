// US-06 AC42: a statin or oral semaglutide not saved as an every-day dose counts as taken, with its dose not known.
// Synthetic data only.
import { describe, expect, it } from 'vitest';
import { chatContextOf } from './chat-payload';
import { buildChatContextJson, buildRecordChatContextJson } from './chat-context';
import { callTool } from './mcp-tools';
import { computePlan } from './plan';
import { createCoreRow } from './blood-tests';
import { createEmptyFile, createMeasurement, type RoadmapFile } from './roadmap-file';
import { runRoadmap } from './run-roadmap';
import { GLP1_DRUGS, SGLT2I_DRUGS, STATIN_DRUGS } from './types';

const NOW = '2026-12-30T08:00:00.000Z';
type Med = [key: string, drug: string, dose: number | null, unit: string | null];
type Card = { id: string; title: string; description: string };
const EZETIMIBE: Med = ['ezetimibe', 'yes', null, null];
const fileWith = (ldl: number, ...meds: Med[]): RoadmapFile => ({
  ...createEmptyFile({ deviceId: 'web', now: NOW }),
  medications: meds.map(([medicationKey, drugName, doseValue, doseUnit]) => ({ id: `m-${medicationKey}`, medicationKey, drugName, doseValue, doseUnit, updatedAt: NOW, lamport: 1 })) as RoadmapFile['medications'],
  profile: { sex: 'male', heightCm: 175, birthYear: 1970, birthMonth: 1, updatedAt: NOW, lamport: 1 } as RoadmapFile['profile'],
  measurements: [createMeasurement({ id: 'w', metricType: 'weight', value: 110, recordedAt: NOW, createdAt: NOW })],
  labValues: [createCoreRow({ id: 'l', metric: 'ldl', value: ldl, recordedAt: NOW, createdAt: NOW })],
});
const sent = (ldlC: number, ...meds: Med[]) => chatContextOf({ heightCm: 175, sex: 'male', birthYear: 1970, birthMonth: 1, weightKg: 110, ldlC }, 'si', fileWith(ldlC, ...meds).medications, [], []);
const cardsOf = (all: Card[], prefix: string) => all.filter((s) => s.id.startsWith(prefix)).map(({ id, title, description }) => ({ id, title, description }));
/** The cards of get_plan, the own-key chat and the chat's plan tool. They must agree. */
const cards = (prefix: string, ldl: number, ...meds: Med[]): Card[] => {
  const plan = cardsOf(JSON.parse((callTool('get_plan', {}, { file: fileWith(ldl, ...meds), now: NOW }) as { text: string }).text).suggestions, prefix);
  const payload = sent(ldl, ...meds);
  for (const text of [buildChatContextJson(payload, undefined, { now: new Date(NOW) }), runRoadmap(payload, {}, new Date(NOW)).contextJson])
    expect(cardsOf(JSON.parse(text!).currentSuggestions, prefix)).toEqual(plan);
  return plan;
};

const NEXT = "isn't recorded as a daily dose, so this plan can't tell which step comes next. Consider discussing it with your doctor.";
const LDL = "Your LDL-c is 3.0 mmol/L. Guidelines set goals by heart risk. Dr Brad aims for below 1.4 mmol/L, the guideline goal for very high risk.";
const PREGNANCY = 'The FDA advises most people to stop a statin once they know they are pregnant, and NICE advises stopping 3 months before trying to conceive. Talk to your doctor.';
const STATIN_CARD = { id: 'med-statin-dose', title: 'Consider discussing your statin dose with your doctor', description: `${LDL} Your statin ${NEXT} ${PREGNANCY}` };
const ORAL_CARD = { id: 'weight-med-glp1-dose', title: 'Consider discussing your GLP-1 dose with your doctor', description: `Your oral semaglutide ${NEXT}` };
const NOT_DAILY = ['mg weekly', 'mg twice weekly', 'mg every other day', 'mg/wk', 'mcg weekly', 'mg with food', "mg weekly with Zoe's tea", `mg ${'w'.repeat(60)}`];
const STATIN_DOSES = Object.entries(STATIN_DRUGS).flatMap(([drug, { doses }]) => doses.map((dose) => [drug, dose] as const));

describe('US-06 AC42: a statin not saved as every-day', () => {
  it.each(STATIN_DOSES)('%s %s: one card, and the later steps wait', (drug, dose) => {
    for (const unit of NOT_DAILY) {
      const statin: Med = ['statin', drug, dose, unit];
      expect(cards('med-', 3, statin, EZETIMIBE)).toEqual([STATIN_CARD]);
      for (const answer of ['yes', 'not_yet', 'not_tolerated']) expect(cards('med-', 3, statin, EZETIMIBE, ['pcsk9i', answer, null, null])).toEqual([STATIN_CARD]);
      expect(cards('med-', 3, statin, EZETIMIBE, ['statin_escalation', 'not_tolerated', null, null])).toEqual([STATIN_CARD]);
      expect(cards('med-', 3, statin).map((c) => c.id)).toEqual(['med-ezetimibe']);
      expect(cards('med-', 1, statin, EZETIMIBE)).toEqual([]);
    }
  });
});

describe('US-06 AC42: oral semaglutide not saved as every-day', () => {
  it.each(GLP1_DRUGS.semaglutide_oral.doses)('%s: one card, and the SGLT2 inhibitor waits', (dose) => {
    for (const unit of NOT_DAILY) for (const more of [[], [['glp1_escalation', 'not_tolerated', null, null]]] as Med[][])
      expect(cards('weight-med-', 1, ['glp1', 'semaglutide_oral', dose, unit], ...more)).toEqual([ORAL_CARD]);
  });
});

describe('US-06 AC42: the dose is not known to any reader of the plan', () => {
  it.each([['statin', 'atorvastatin', 80], ['glp1', 'semaglutide_oral', 14], ['sglt2i', 'empagliflozin', 25]] as const)('%s %s: no dose, and the saved words beside it', (key, drug, dose) => {
    const med: Med = [key, drug, dose, 'mg weekly'];
    const expected = { [key]: { drug, dose: null }, dosesAsSaved: { [key]: `${dose} mg weekly` } };
    expect(computePlan(fileWith(3, med), new Date(NOW)).medications).toEqual(expected);
    for (const build of [buildRecordChatContextJson, buildChatContextJson]) expect(JSON.parse(build(sent(3, med))!).medications).toEqual(expected);
  });
});

describe('US-06 AC42: what stays', () => {
  it('a missing dose keeps its own words', () => {
    for (const unit of [null, 'mg', 'mg weekly']) {
      expect(cards('med-', 3, ['statin', 'atorvastatin', null, unit], EZETIMIBE)).toEqual([{ id: 'med-statin-dose', title: 'Add your statin dose',
        description: `${LDL} Your statin dose isn't recorded. The next option to discuss with your doctor, a higher dose or a more potent statin, depends on it. Add your dose to see which. ${PREGNANCY}` }]);
      expect(cards('weight-med-', 1, ['glp1', 'semaglutide_oral', null, unit])).toEqual([{ id: 'weight-med-glp1-dose', title: 'Add your GLP-1 dose',
        description: "Your GLP-1 dose isn't recorded. The next option to discuss with your doctor, a higher dose or Tirzepatide, depends on it. Add your dose to see which." }]);
    }
  });

  const plan = (...meds: Med[]) => { const { medications: _, ...rest } = computePlan(fileWith(3, ...meds), new Date(NOW)); return rest; };
  const all = ([['statin', STATIN_DRUGS], ['glp1', GLP1_DRUGS], ['sglt2i', SGLT2I_DRUGS]] as const)
    .flatMap(([key, drugs]) => Object.entries(drugs).flatMap(([drug, { doses }]) => doses.map((dose) => [key, drug, dose] as const)));
  it('every listed dose, in every every-day wording: the plan of the same dose in mg, and its medicines without words', () => {
    for (const [key, drug, dose] of all) for (const unit of ['mg daily', 'mg/day', 'mg nightly', 'mg once daily', 'mg every  day', 'MG', '', null]) {
      expect(plan([key, drug, dose, unit], EZETIMIBE)).toEqual(plan([key, drug, dose, 'mg'], EZETIMIBE));
      expect(computePlan(fileWith(3, [key, drug, dose, unit]), new Date(NOW)).medications).toEqual({ [key]: { drug, dose } });
    }
  });
  it('the cards of every listed daily dose', () => {
    expect(Object.fromEntries(all.map(([key, drug, dose]) => [`${drug} ${dose}`, [...cards('med-', 3, [key, drug, dose, 'mg'], EZETIMIBE), ...cards('weight-med-', 3, [key, drug, dose, 'mg'], EZETIMIBE)].map((c) => c.id).join(' ')]))).toMatchSnapshot();
  });
  it('an injection given weekly keeps its dose and its cards', () => {
    for (const drug of ['tirzepatide', 'semaglutide_injection', 'dulaglutide']) for (const dose of GLP1_DRUGS[drug].doses) for (const unit of ['mg weekly', 'mg once a week', 'mg every 2 weeks']) {
      expect(cards('weight-med-', 3, ['glp1', drug, dose, unit])).toEqual(cards('weight-med-', 3, ['glp1', drug, dose, 'mg']));
      expect(computePlan(fileWith(3, ['glp1', drug, dose, unit]), new Date(NOW)).medications.glp1).toEqual({ drug, dose });
    }
  });
});
