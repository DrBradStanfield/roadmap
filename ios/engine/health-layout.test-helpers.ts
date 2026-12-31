import { healthLayout } from '../../packages/health-core/src/health-layout';
import { buildRecordScreen } from '../../packages/health-core/src/record-screen';
import type { PlanCard } from '../../packages/health-core/src/plan-sections';
import { applyEdit, idOf, readRecord, type Edit } from './my-data';
import { DEVICE, NOW, RECORDS } from './screen-golden.test-helpers';

const sample = readRecord(JSON.stringify(RECORDS.typical), NOW, DEVICE);
const day = '2026-10-18';
const supplement = { kind: 'supplement', supplementKey: 'omega3', supplementName: 'Omega-3' } as const;
const test = { kind: 'screeningTest', screening: 'colorectal', method: 'fit_annual' } as const;
const edits: Edit[] = [
  { kind: 'profile', sex: 'male', birthYear: 1964, birthMonth: 1, height: 175 },
  { kind: 'add', metric: 'waist', value: 89, day },
  { kind: 'add', metric: 'creatinine', value: 80, day },
  { kind: 'add', metric: 'psa', value: 2, day },
  { kind: 'add', metric: 'total_cholesterol', value: 6, day },
  { ...test, date: '2025-05', result: 'normal' },
  { ...test, date: '2026-05', result: 'abnormal' },
  { kind: 'screening', key: 'colorectal_followup_status', value: 'completed' },
  { kind: 'screening', key: 'colorectal_followup_date', value: '2026-06' },
  { kind: 'screening', key: 'prostate_discussion', value: 'will_screen' },
  { kind: 'add', metric: 'hdl', value: 1.3, day },
  { kind: 'supplement', supplementKey: 'other', supplementName: 'Example', status: 'active', startedAt: day },
  { ...supplement, status: 'active' },
  { ...supplement, status: 'stopped' },
];
const full = edits.reduce((file, edit, i) => {
  const result = applyEdit(file, edit, new Date(Date.parse(NOW) - (edits.length - i) * 1000).toISOString());
  if (!result.ok) throw new Error(edit.kind + ' ' + result.message);
  return result.file;
}, sample);
export const cases = {
  empty: RECORDS.empty,
  noHeight: { ...full, profile: { ...full.profile, heightCm: undefined } },
  typical: RECORDS.typical,
  full,
  minor: { ...full, profile: { ...full.profile, birthYear: 2011 } },
};

export function splitCards() {
  const screen = buildRecordScreen(sample, NOW, {}, { idOf, documentShelf: () => null });
  const { plan } = screen;
  if (!('sections' in plan) || !plan.topics || !plan.questions?.topics.weight) throw new Error('Expected topic cards');
  const weight = plan.topics.sections.find(s => s.topic === 'weight')!;
  const card = (priority: PlanCard['priority'], ...ids: string[]): PlanCard => ({
    priority, category: 'nutrition', suggestions: ids.map(id => ({ ...weight.cards[0].suggestions[0], priority, id })),
  });
  weight.cards = [card('attention', 'a', 'b'), card('attention', 'c'), card('attention', 'd'),
    card('attention', 'e'), card('urgent', 'f', 'g')];
  plan.questions.topics.weight.cardsAbove = 2;
  plan.questions.cards = plan.questions.cards.map(c => ({ ...c, suggestionId: undefined }));
  return { ...screen, ...healthLayout(screen, sample, NOW, idOf) };
}
