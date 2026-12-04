// @vitest-environment jsdom
/**
 * US-30 AC16 (characterisation, written on main's code before the change): Bone density's questions as the web
 * draws them, through InputPanel with the forms HealthTool builds (health-core planForms), so the real month
 * pickers are in. The clock is frozen: the month lists depend on today. For a woman of 66 and a man of 72, every
 * state of a matrix (DEXA scan status blank, not yet started, had a scan, or an answer off the list; the scan's
 * date blank or set; each result, awaiting included; each treatment review status; its date blank or set), then
 * the ages where the section opens and closes, no sex and no age, it pins the section's whole HTML (labels, options, values, order,
 * ids, wrappers and where a suggestion sits), every select's value, and the writes each select sends: each option
 * of a choice, and a month picker's blank, first and last month. One file snapshot, by hash per state.
 */
import { createHash } from 'node:crypto';
import { useState } from 'react';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { screeningsToInputs, type ApiScreening } from '@roadmap/health-core/mappings';
import { planForms } from '@roadmap/health-core/plan-forms';
import type { FormSection } from '@roadmap/health-core/input-form';
import { BoneDensity } from './BoneDensity';
import { InputPanel } from './InputPanel';
import type { FormSlots, Placement } from './MyHealth';

vi.mock('../lib/server-api', async importOriginal => ({ ...await importOriginal<typeof import('../lib/server-api')>(), trackProductEvent: vi.fn() }));
vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.stubGlobal('matchMedia', (q: string) => ({ matches: !q.includes('max-width'), media: q, addEventListener() {}, removeEventListener() {} }));

beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-11-15T12:00:00Z')); });
afterAll(() => { vi.useRealTimers(); });
afterEach(cleanup);

type Answers = Record<string, string>;
const rows = (answers: Answers): ApiScreening[] =>
  Object.entries(answers).filter(([, value]) => value !== '').map(([screeningKey, value], i) => ({ id: `s${i}`, screeningKey, value, updatedAt: '' }));

/** A suggestion placed in the DEXA group, so its place in the section is pinned. */
const place: Placement = { on: () => null, in: (id: string) => <i data-in={id}/>, noteShown: () => true };

/** Bone density drawn through InputPanel's slot, as My health draws it, with HealthTool's forms. */
function BoneDensityCard({ age, sex, screenings, onScreeningChange }: {
  age: number | undefined; sex: 'male' | 'female' | undefined; screenings: ApiScreening[]; onScreeningChange: (key: string, value: string) => void;
}) {
  const forms = planForms({ hasLipidInput: false, hasWeightInput: false, medications: {}, screenings: screeningsToInputs(screenings),
    planBasis: age === undefined ? null : { screeningAge: age }, sex, unitFor: () => 'si' });
  const props = {
    children: (form: FormSlots) => <div data-card="bone-density">{form.boneDensity(place)}</div>,
    inputs: { sex }, onChange: vi.fn(), errors: {}, unitSystem: 'si',
    unitOverrides: {}, onToggleFieldUnit: vi.fn(), previousMeasurements: [], bloodTestHistory: [], vitalsHistory: [],
    labValues: [], onSaveBloodTestBatch: vi.fn(async () => new Map()),
    medications: [], onMedicationChange: vi.fn(), screenings, onScreeningChange,
    supplements: [], onSupplementChange: vi.fn(), onSupplementDelete: vi.fn(),
    scheduleLongitudinalSave: vi.fn(), flushLongitudinalSave: vi.fn(), isSavingLongitudinal: false,
    hasApiResponse: false, onboarding: { stage: 4 as const, reached: 4 as const, fullForm: true, aboutYouLow: true },
    planBasis: age === undefined ? null : { screeningAge: age }, forms, grading: {},
  };
  return <InputPanel {...(props as unknown as Parameters<typeof InputPanel>[0])}/>;
}

/** The card's HTML and select values, then the picks: each choice's options, a month picker's blank, first and last. */
function drawn(age: number | undefined, sex: 'male' | 'female' | undefined, answers: Answers): string {
  const writes: string[] = [];
  const { container } = render(<BoneDensityCard age={age} sex={sex} screenings={rows(answers)} onScreeningChange={(k, v) => writes.push(`${k}=${v}`)}/>);
  const card = container.querySelector('[data-card="bone-density"]')!;
  const html = [card.innerHTML, ...[...card.querySelectorAll('select')].map(s => `${s.id}=${s.value}`)].join('\n');
  for (const select of card.querySelectorAll('select')) {
    const options = [...select.options];
    const picked = select.classList.contains('month-select') ? [options[0], options[1], options[options.length - 1]] : options;
    for (const option of picked) {
      writes.push(`pick ${select.id} ${option.value}`);
      fireEvent.change(select, { target: { value: option.value } });
    }
  }
  cleanup();
  return createHash('sha256').update(`${html}\n${writes.join('\n')}`).digest('hex').slice(0, 16);
}

const MATRIX = {
  dexa_screening: ['', 'not_yet_started', 'dexa_scan', 'tier_1'],
  dexa_last_date: ['', '2024-06'],
  dexa_result: ['', 'normal', 'osteopenia', 'osteoporosis', 'awaiting'],
  dexa_followup_status: ['', 'not_organized', 'scheduled', 'completed'],
  dexa_followup_date: ['', '2027-03'],
};
const product = (lists: Record<string, string[]>): Answers[] =>
  Object.entries(lists).reduce<Answers[]>((acc, [key, values]) => acc.flatMap(a => values.map(v => ({ ...a, [key]: v }))), [{}]);
const name = (answers: Answers) => Object.entries(answers).filter(([, v]) => v !== '').map(([k, v]) => `${k}=${v}`).join(' ') || 'nothing';

/** A full chain, and a past follow-up date, read at the ages and sexes the matrix does not cover. */
const FULL: Answers = { dexa_screening: 'dexa_scan', dexa_last_date: '2024-06', dexa_result: 'osteoporosis', dexa_followup_status: 'completed', dexa_followup_date: '2025-02' };
const EDGES: Array<[string, number | undefined, 'male' | 'female' | undefined]> = [
  ['woman 49', 49, 'female'], ['woman 50', 50, 'female'], ['man 59', 59, 'male'], ['man 60', 60, 'male'],
  ['no sex 66', 66, undefined], ['no age woman', undefined, 'female'], ['no age man', undefined, 'male'],
];

it('US-30 AC16: every Bone density field drawn, and every write it sends, is as on main', async () => {
  const table: Record<string, string> = {};
  for (const [who, age, sex] of [['woman 66', 66, 'female'], ['man 72', 72, 'male']] as const) {
    for (const answers of product(MATRIX)) table[`${who}: ${name(answers)}`] = drawn(age, sex, answers);
  }
  for (const [who, age, sex] of EDGES) {
    for (const answers of [{}, { dexa_screening: 'dexa_scan' }, FULL]) table[`${who}: ${name(answers)}`] = drawn(age, sex, answers);
  }
  // Off-list answers further down the chain, and a past follow-up date while scheduled.
  for (const extra of [{ dexa_result: 'abnormal' }, { dexa_followup_status: 'tier_2' }, { dexa_followup_status: 'scheduled' }, { dexa_last_date: '2027-01' }] as Answers[]) {
    const answers = { ...FULL, ...extra };
    table[`woman 66 extra: ${name(answers)}`] = drawn(66, 'female', answers);
  }
  expect(Object.keys(table)).toHaveLength(2 * 4 * 2 * 5 * 4 * 2 + EDGES.length * 3 + 4);
  await expect(JSON.stringify(table, null, 1)).toMatchFileSnapshot('./__snapshots__/bone-density-fields.json');
});

/** One state in full, readable, so a reviewer sees what the hashes stand for. */
it('US-30 AC16: the full chain drawn in full, as on main', async () => {
  const { container } = render(<BoneDensityCard age={66} sex="female" screenings={rows({ ...FULL, dexa_followup_status: 'scheduled', dexa_followup_date: '2027-03' })} onScreeningChange={vi.fn()}/>);
  const card = container.querySelector('[data-card="bone-density"]')!;
  const html = [card.innerHTML, ...[...card.querySelectorAll('select')].map(s => `<!-- ${s.id}=${s.value} -->`)].join('\n');
  await expect(html.replace(/></g, '>\n<')).toMatchFileSnapshot('./__snapshots__/bone-density-fields-full.html');
});

/** The card over a record that takes each pick's writes, as HealthTool's store does. */
function Record({ start }: { start: Answers }) {
  const [answers, setAnswers] = useState(start);
  return <BoneDensityCard age={66} sex="female" screenings={rows(answers)} onScreeningChange={(k, v) => setAnswers(prev => ({ ...prev, [k]: v }))}/>;
}

it('US-30 AC16: a pick keeps the focus on its select while the questions after it change', () => {
  const { container } = render(<Record start={{ dexa_screening: 'dexa_scan', dexa_last_date: '2024-06', dexa_result: 'normal' }}/>);
  const result = container.querySelector<HTMLSelectElement>('#dexa-result')!;
  result.focus();
  const before = [...container.querySelectorAll('select')].map(s => s.id);
  fireEvent.change(result, { target: { value: 'osteoporosis' } });
  const after = [...container.querySelectorAll('select')].map(s => s.id);
  expect(after).toEqual([...before, 'dexa-followup-status']);
  expect(document.activeElement).toBe(result);
  expect(container.querySelector('#dexa-result')).toBe(result);
  expect(result.value).toBe('osteoporosis');
  // The status opens its date, and the status select stays the one focused.
  const status = container.querySelector<HTMLSelectElement>('#dexa-followup-status')!;
  status.focus();
  fireEvent.change(status, { target: { value: 'scheduled' } });
  expect([...container.querySelectorAll('select')].map(s => s.id)).toEqual([...after, 'dexa_followup_date']);
  expect(document.activeElement).toBe(status);
  expect(container.querySelector('#dexa-followup-status')).toBe(status);
});

// The read: a section unlike any the plan builds draws exactly as it is described, so the words, options, order
// and which questions show come from the descriptor, not from the component.
it('US-30 AC16: draws the questions, words, options and order the section holds', () => {
  const section: FormSection = { id: 'bone-density', title: 'Section title', intro: 'Section intro', groups: [{ id: 'dexa', title: '', notes: [], fields: [
    { kind: 'month', key: 'dexa_followup_date', label: 'Month label', value: '', when: 'future', min: '2027-01' },
    { kind: 'choice', key: 'dexa_result', label: 'Choice label', options: [{ value: 'b', label: 'B' }, { value: 'a', label: 'A', disabled: true }], value: 'a' },
  ] }] };
  const write = vi.fn(), dates = vi.fn((_scr: unknown, key: string, label: string) => <p data-month={key}>{label}</p>);
  const { container } = render(<BoneDensity place={place} screenings={[]} section={section} writeScreening={write} renderScreeningDateInput={dates}/>);
  expect(container.querySelector('h4')!.textContent).toBe('Section title');
  expect(container.querySelector('.health-section-desc')!.textContent).toBe('Section intro');
  expect(dates.mock.calls.map(c => c.slice(1))).toEqual([['dexa_followup_date', 'Month label', { futureOnly: true, min: '2027-01' }]]);
  expect([...container.querySelectorAll('.screening-group > *')].map(e => e.getAttribute('data-month') ?? e.querySelector('label')!.textContent))
    .toEqual(['dexa_followup_date', 'Choice label']);
  const select = container.querySelector<HTMLSelectElement>('#dexa-result')!;
  expect([select.value, [...select.options].map(o => [o.textContent, o.disabled])]).toEqual(['a', [['B', false], ['A', true]]]);
  fireEvent.change(select, { target: { value: 'b' } });
  expect(write.mock.calls.map(c => c.slice(1))).toEqual([['dexa_result', 'b']]);
  // A suggestion sits in the group's first question only; here that is the month picker, which places none.
  expect(container.querySelector('[data-in]')).toBeNull();
});
