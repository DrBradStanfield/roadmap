// @vitest-environment jsdom
/**
 * US-06 AC7 (adversarial review, 2026-09-28): changing one medication or its
 * dose never records a change to another, and a cascade step that holds a
 * recorded value always shows. Medication rows are permanent, so a reset that
 * wrote "not taking" for a drug the person still takes was a false record.
 *
 * US-06 AC5: a select shows what the record holds. A dose never recorded
 * reads "Add dose"; an answer the form has no option for reads
 * "Other (recorded)", not the first option.
 *
 * The whole widget renders over a real RoadmapStore on jsdom's localStorage.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, waitFor, fireEvent, act } from '@testing-library/react';
import type { ProposedEdit, ProposedMedicationEdit } from '@roadmap/health-core/chat-edits';
import { addMeasurement, saveMedication, deleteUserData, flushRoadmapStore, initRoadmapStore, loadLatestMeasurements, loadMedicationHistory, getShownErase } from '../lib/roadmap-data';
import { LocalStorageAdapter } from '../storage/local-storage-adapter';
import { seedGuest, useHealthToolLifecycle, wait } from '../testing/health-tool-harness';
import { REMOTE_CHANGED_EVENT } from '../storage/roadmap-store';

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../lib/server-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/server-api')>()),
  trackProductEvent: vi.fn(),
}));
vi.mock('../lib/chat-api', () => ({ listConversations: () => Promise.resolve(null), getChatGate: () => null }));
// The chat's edits reach the page through the embed's onProposeEdit.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const chat = vi.hoisted(() => ({ props: null as null | Record<string, any> }));
vi.mock('./ChatEmbed', () => ({ ChatEmbed: (props: Record<string, unknown>) => { chat.props = props; return null; } }));
/** A reply asked and answered at once (US-16 AC2a: asked under the erase shown now). */
const propose = (edits: ProposedEdit[]) => chat.props!.onProposeEdit.take(edits, chat.props!.onProposeEdit.ask(), true);
vi.mock('./ChatSection', () => ({ ChatSection: () => null }));
vi.mock('./UploadModal', () => ({ UploadModal: () => null }));

import { HealthTool } from './HealthTool';
import { deleteButton } from '../testing/settings';

// Fake timers that move with the clock: wait(400) jumps the save debounce at
// once, with the same 400 ms, so each save still lands before the check.
useHealthToolLifecycle({ fakeTimers: true });

type Med = [key: string, drug: string, dose?: number];
/** 178 cm, 101.4 kg: BMI 32, so the weight cascade is on. Born 1980: medicine
 *  cards need a known adult age (US-07 AC6). */
const BMI_32 = { sex: 'male' as const, heightCm: 178, birthYear: 1980, birthMonth: 1 };
const WEIGHT: Array<[string, number]> = [['weight', 101.4]];
/** LDL 3.0 mmol/L at BMI 25: the cholesterol cascade is on, the weight one off. */
const LDL_3: Array<[string, number]> = [['weight', 80], ['ldl', 3]];

/** The page for a guest whose record holds these values, once `selector` is on it. */
async function pageWith(measurements: Array<[string, number]>, meds: Med[], selector: string) {
  await seedGuest(BMI_32, measurements, meds);
  const view = render(<HealthTool />);
  await waitFor(() => expect(view.container.querySelector(selector)).not.toBeNull());
  return view;
}

/** What the record holds for each medication key now: `drug@dose`. */
async function recorded(): Promise<Record<string, string>> {
  const meds = (await loadLatestMeasurements())?.medications ?? [];
  return Object.fromEntries(meds.map((m) => [m.medicationKey, `${m.drugName}@${m.doseValue}`]));
}

/** How many start, stop, switch and dose-change rows each key holds. */
async function rowCounts(): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const row of await loadMedicationHistory()) counts[row.medicationKey] = (counts[row.medicationKey] ?? 0) + 1;
  return counts;
}

/** Let the form's 300 ms save debounce and the store finish. */
async function settle(): Promise<void> {
  await wait(400);
  await flushRoadmapStore();
}

/** Change a select, then let the saves land. */
async function choose(container: HTMLElement, selector: string, value: string): Promise<void> {
  fireEvent.change(container.querySelector(selector)!, { target: { value } });
  await settle();
}

/** The text of the option a select shows. */
const shown = (container: HTMLElement, selector: string) => {
  const select = container.querySelector<HTMLSelectElement>(selector)!;
  return select.options[select.selectedIndex]?.textContent;
};

describe('US-06 AC7: changing one medication never records a change to another', () => {
  const onAll: Med[] = [['glp1', 'semaglutide_injection', 1], ['sglt2i', 'empagliflozin', 10], ['metformin', 'xr_1000']];

  it('semaglutide 1 mg to 1.7 mg with empagliflozin and metformin XR: no SGLT2 or metformin row, both still shown', async () => {
    const view = await pageWith(WEIGHT, onAll, '#glp1-dose');
    const before = await rowCounts();
    await choose(view.container, '#glp1-dose', '1.7');
    const after = await rowCounts();
    expect(after.glp1).toBe(before.glp1 + 1);
    expect(after.sglt2i).toBe(before.sglt2i);
    expect(after.metformin).toBe(before.metformin);
    expect(await recorded()).toMatchObject({ glp1: 'semaglutide_injection@1.7', sglt2i: 'empagliflozin@10', metformin: 'xr_1000@null' });
    expect((view.container.querySelector('#sglt2i-name') as HTMLSelectElement | null)?.value).toBe('empagliflozin');
    expect((view.container.querySelector('#metformin') as HTMLSelectElement | null)?.value).toBe('xr_1000');
  });

  it('switching the GLP-1 drug writes no SGLT2 or metformin row', async () => {
    const view = await pageWith(WEIGHT, onAll, '#glp1-name');
    const before = await rowCounts();
    await choose(view.container, '#glp1-name', 'tirzepatide');
    const after = await rowCounts();
    expect(after.sglt2i).toBe(before.sglt2i);
    expect(after.metformin).toBe(before.metformin);
    expect(await recorded()).toMatchObject({ sglt2i: 'empagliflozin@10', metformin: 'xr_1000@null' });
  });

  it('a GLP-1 dose change resets only its own escalation answer', async () => {
    const view = await pageWith(WEIGHT, [...onAll, ['glp1_escalation', 'not_tolerated']], '#glp1-dose');
    await choose(view.container, '#glp1-dose', '1.7');
    expect(await recorded()).toMatchObject({ glp1_escalation: 'not_yet@null', sglt2i: 'empagliflozin@10', metformin: 'xr_1000@null' });
  });

  it('an SGLT2 inhibitor dose change writes no metformin row', async () => {
    const view = await pageWith(WEIGHT, onAll, '#sglt2i-dose');
    const before = await rowCounts();
    await choose(view.container, '#sglt2i-dose', '25');
    expect((await rowCounts()).metformin).toBe(before.metformin);
    expect(await recorded()).toMatchObject({ sglt2i: 'empagliflozin@25', metformin: 'xr_1000@null' });
  });

  it('answering the GLP-1 escalation question writes no SGLT2 or metformin row', async () => {
    const view = await pageWith(WEIGHT, [['glp1', 'semaglutide_injection', 1], ['glp1_escalation', 'yes'], ['sglt2i', 'empagliflozin', 10], ['metformin', 'xr_1000']], '#glp1-escalation');
    const before = await rowCounts();
    await choose(view.container, '#glp1-escalation', 'not_tolerated');
    const after = await rowCounts();
    expect(after.sglt2i).toBe(before.sglt2i);
    expect(after.metformin).toBe(before.metformin);
    expect(await recorded()).toMatchObject({ glp1_escalation: 'not_tolerated@null', sglt2i: 'empagliflozin@10', metformin: 'xr_1000@null' });
  });

  const onStatinAndMore: Med[] = [['statin', 'atorvastatin', 20], ['ezetimibe', 'ezetimibe', 10], ['pcsk9i', 'not_tolerated']];

  it.each([
    ['dose', '#statin-dose', '40'],
    ['drug', '#statin-name', 'rosuvastatin'],
  ])('a statin %s change writes no ezetimibe or PCSK9 inhibitor row, and both stay shown', async (_what, selector, value) => {
    const view = await pageWith(LDL_3, onStatinAndMore, selector);
    const before = await rowCounts();
    await choose(view.container, selector, value);
    const after = await rowCounts();
    expect(after.statin).toBe(before.statin + 1);
    expect(after.ezetimibe).toBe(before.ezetimibe);
    expect(after.pcsk9i).toBe(before.pcsk9i);
    expect(await recorded()).toMatchObject({ ezetimibe: 'ezetimibe@10', pcsk9i: 'not_tolerated@null' });
    expect((view.container.querySelector('#ezetimibe') as HTMLSelectElement | null)?.value).toBe('yes');
    expect((view.container.querySelector('#pcsk9i') as HTMLSelectElement | null)?.value).toBe('not_tolerated');
  });
});

// US-06 AC8 (adversarial review, 2026-09-28): adding a missing dose resets the
// drug's escalation answer, as any dose change does (AC7), so the question is
// asked again. Keeping it was tried and reverted: a chat edit can switch the
// drug without a dose, so the answer on record may belong to another drug, and
// keeping it would skip that drug's step up. A re-ask costs one click.
describe('US-06 AC8: adding a missing dose asks the escalation question again', () => {
  it('a GLP-1 with no dose and "didn\'t tolerate a higher dose": choosing 1 mg resets the answer', async () => {
    const view = await pageWith(WEIGHT, [['glp1', 'semaglutide_injection'], ['glp1_escalation', 'not_tolerated']], '#glp1-dose');
    await choose(view.container, '#glp1-dose', '1');
    expect(await recorded()).toMatchObject({ glp1: 'semaglutide_injection@1', glp1_escalation: 'not_yet@null' });
  });

  it('a statin with no dose and "didn\'t tolerate a higher dose": choosing 20 mg resets the answer', async () => {
    const view = await pageWith(LDL_3, [['statin', 'atorvastatin'], ['ezetimibe', 'ezetimibe', 10], ['statin_escalation', 'not_tolerated']], '#statin-dose');
    await choose(view.container, '#statin-dose', '20');
    expect(await recorded()).toMatchObject({ statin: 'atorvastatin@20', statin_escalation: 'not_yet@null' });
  });
});

// US-06 AC7 (final review, 2026-09-28): flat mode shows no escalation field,
// so a drug or dose change there must not reset an answer the user cannot
// see; every change writes a permanent row. Only the drug's own row is written.
describe('US-06 AC7: in flat mode a change writes only the drug\'s own row', () => {
  /** LDL 1.0 mmol/L at BMI 25: both sections show flat, no cascade. */
  const FLAT: Array<[string, number]> = [['weight', 80], ['ldl', 1]];

  it.each([
    ['dose', '#statin-dose', '40'],
    ['drug', '#statin-name', 'rosuvastatin'],
  ])('a statin %s change writes one statin row and nothing else', async (_what, selector, value) => {
    const view = await pageWith(FLAT, [['statin', 'atorvastatin', 20], ['statin_escalation', 'not_tolerated'], ['ezetimibe', 'ezetimibe', 10], ['glp1_escalation', 'not_tolerated']], selector);
    expect(view.container.querySelector('#statin-escalation')).toBeNull();
    const before = await rowCounts();
    await choose(view.container, selector, value);
    expect(await rowCounts()).toEqual({ ...before, statin: before.statin + 1 });
    expect(await recorded()).toMatchObject({ statin_escalation: 'not_tolerated@null', ezetimibe: 'ezetimibe@10', glp1_escalation: 'not_tolerated@null' });
  });

  it.each([
    ['dose', '#glp1-dose', '1.7'],
    ['drug', '#glp1-name', 'tirzepatide'],
  ])('a GLP-1 %s change writes one GLP-1 row and nothing else', async (_what, selector, value) => {
    const view = await pageWith(FLAT, [['glp1', 'semaglutide_injection', 1], ['glp1_escalation', 'not_tolerated'], ['sglt2i', 'empagliflozin', 10], ['statin_escalation', 'not_tolerated']], selector);
    expect(view.container.querySelector('#glp1-escalation')).toBeNull();
    const before = await rowCounts();
    await choose(view.container, selector, value);
    expect(await rowCounts()).toEqual({ ...before, glp1: before.glp1 + 1 });
    expect(await recorded()).toMatchObject({ glp1_escalation: 'not_tolerated@null', sglt2i: 'empagliflozin@10', statin_escalation: 'not_tolerated@null' });
  });
});

describe('US-06 AC5: a select shows what the record holds', () => {
  it('tirzepatide with no dose recorded reads "Add dose", not 2.5 mg', async () => {
    const view = await pageWith(WEIGHT, [['glp1', 'tirzepatide']], '#glp1-dose');
    expect(shown(view.container, '#glp1-dose')).toBe('Add dose');
  });

  it('a raw "ezetimibe" row with no dose reads "Other (recorded)"', async () => {
    const view = await pageWith(LDL_3, [['statin', 'atorvastatin', 20], ['ezetimibe', 'ezetimibe']], '#ezetimibe');
    expect(shown(view.container, '#ezetimibe')).toBe('Other (recorded)');
  });

  it('an escalation answer of "yes" written by an agent reads "Other (recorded)"', async () => {
    const view = await pageWith(WEIGHT, [['glp1', 'semaglutide_injection', 1], ['glp1_escalation', 'yes']], '#glp1-escalation');
    expect(shown(view.container, '#glp1-escalation')).toBe('Other (recorded)');
  });

  // The plan reads an empty or non-string name as unanswered, so the form
  // must not say an answer is on record.
  it.each([
    ['an empty statin name', 'statin', '#statin-name', ''],
    ['an empty GLP-1 name', 'glp1', '#glp1-name', ''],
  ])('%s reads "Not recorded", not "Other (recorded)"', async (_what, key, selector, name) => {
    const measurements = key === 'glp1' ? WEIGHT : LDL_3;
    const view = await pageWith(measurements, [[key, name]], selector);
    expect(shown(view.container, selector)).toBe('Not recorded');
  });

  // A number or an object where a drug name belongs (a hand-edited file) is
  // unanswered, as if no row were recorded. A number once crashed the page
  // (statinDrug.charAt in suggestions.ts).
  it.each([
    ['a number', 42],
    ['an object', { nested: 'x' }],
  ])('%s for a statin name renders, and reads as no statin recorded', async (_what, name) => {
    const view = await pageWith(LDL_3, [['statin', name as unknown as string, 20]], '#statin-name');
    expect(shown(view.container, '#statin-name')).toBe("Haven't tried yet");
  });

  it('a legacy statin value reads "Other (recorded)"', async () => {
    const view = await pageWith(LDL_3, [['statin', 'tier_1']], '#statin-name');
    expect(shown(view.container, '#statin-name')).toBe('Other (recorded)');
  });
});

// US-06 AC5/AC7 (round-2 review): an escalation answer on record always shows,
// but when the plan asks no step-up question (no higher dose, no stronger
// drug, or an earlier step still open) it shows under a neutral label, never
// an increase or switch pitch.
describe('US-06 AC5, AC7: an escalation question the plan is not asking stays neutral', () => {
  /** The escalation field's label, hint and shown answer. */
  const field = (container: HTMLElement, id: string) => {
    const wrap = container.querySelector(`#${id}`)!.closest('.health-field')!;
    return {
      label: wrap.querySelector('label')?.textContent,
      hint: wrap.querySelector('.med-step-hint')?.textContent ?? null,
      shown: shown(container, `#${id}`),
    };
  };

  it('tirzepatide 12.5 mg to 15 mg after "didn\'t tolerate a higher dose": no switch to tirzepatide', async () => {
    const view = await pageWith(WEIGHT, [['glp1', 'tirzepatide', 12.5], ['glp1_escalation', 'not_tolerated']], '#glp1-escalation');
    expect(field(view.container, 'glp1-escalation').label).toBe('Tried increasing GLP-1 dose?');
    await choose(view.container, '#glp1-dose', '15');
    await waitFor(() => expect(field(view.container, 'glp1-escalation')).toEqual({ label: 'Higher dose or switch (recorded answer)', hint: null, shown: 'Not tried' }));
  });

  it.each([
    ['rosuvastatin 40 mg', [['statin', 'rosuvastatin', 40]]],
    ['a statin not tolerated', [['statin', 'not_tolerated']]],
    ['a statin with no dose', [['statin', 'atorvastatin']]],
  ] as Array<[string, Med[]]>)('%s with a recorded answer: no increase or switch pitch', async (_name, statin) => {
    const view = await pageWith(LDL_3, [...statin, ['ezetimibe', 'ezetimibe', 10], ['statin_escalation', 'not_tolerated']], '#statin-escalation');
    expect(field(view.container, 'statin-escalation')).toEqual({ label: 'Higher dose or switch (recorded answer)', hint: null, shown: "Didn't tolerate" });
  });

  it('a question the plan is asking keeps its pitch', async () => {
    const view = await pageWith(LDL_3, [['statin', 'atorvastatin', 20], ['ezetimibe', 'ezetimibe', 10], ['statin_escalation', 'not_tolerated']], '#statin-escalation');
    expect(field(view.container, 'statin-escalation')).toMatchObject({ label: 'Tried increasing statin dose?', shown: "Didn't tolerate a higher dose" });
  });
});

// US-06 AC12 (adversarial review, 2026-09-28): a chat edit that changes the
// statin or the GLP-1, the drug or its dose, resets that drug's escalation
// answer to "not yet", as the form's changes do (AC7). It applies in flat
// mode too: the chat changes the drug on purpose, and the answer was about the
// old one. Since AC11 no reset writes a history row.
describe('US-06 AC12: a chat edit resets the drug\'s escalation answer', () => {
  /** LDL 1.0 mmol/L at BMI 25: both sections show flat, no cascade. */
  const FLAT: Array<[string, number]> = [['weight', 80], ['ldl', 1]];

  /** Apply one medication edit the chat proposed, then let the saves land. */
  async function chatProposes(medicationKey: ProposedMedicationEdit['medicationKey'], drugName: string, doseValue: number | null) {
    act(() => propose([{ kind: 'medication', medicationKey, drugName, doseValue, doseUnit: doseValue === null ? null : 'mg' }]));
    await settle();
  }

  it('rosuvastatin 20 with "didn\'t tolerate", switched to atorvastatin 20: the answer resets, and Undo restores both', async () => {
    await pageWith(LDL_3, [['statin', 'rosuvastatin', 20], ['statin_escalation', 'not_tolerated']], '#statin-name');
    const before = await rowCounts();
    await chatProposes('statin', 'atorvastatin', 20);
    expect(await recorded()).toMatchObject({ statin: 'atorvastatin@20', statin_escalation: 'not_yet@null' });
    expect(await rowCounts()).toEqual({ ...before, statin: before.statin + 1 });

    fireEvent.click(document.querySelector('.chat-med-undo-btn')!);
    await settle();
    expect(await recorded()).toMatchObject({ statin: 'rosuvastatin@20', statin_escalation: 'not_tolerated@null' });
    expect(document.querySelector('.chat-med-undo')).toBeNull();
  });

  it('US-67 AC8: Undo refuses a newer stored dose while the form still shows the chat dose', async () => {
    const view = await pageWith(LDL_3, [['statin', 'atorvastatin', 10]], '#statin-dose');
    await chatProposes('statin', 'atorvastatin', 20);
    await saveMedication('statin', 'atorvastatin', 40, 'mg', getShownErase());
    const before = await rowCounts();
    expect(view.container.querySelector<HTMLSelectElement>('#statin-dose')!.value).toBe('20');
    expect(await recorded()).toMatchObject({ statin: 'atorvastatin@40' });

    fireEvent.click(document.querySelector('.chat-med-undo-btn')!);
    await settle();
    expect(document.querySelector('.chat-banners')?.textContent).toContain('Not saved: your record changed since you asked.');
    expect(await recorded()).toMatchObject({ statin: 'atorvastatin@40' });
    expect(await rowCounts()).toEqual(before);
  });

  it('US-67 AC8: Undo restores while the chat dose still waits to save', async () => {
    const view = await pageWith(LDL_3, [['statin', 'atorvastatin', 10]], '#statin-dose');
    const dose = view.container.querySelector<HTMLSelectElement>('#statin-dose')!;
    act(() => propose([{ kind: 'medication', medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 20, doseUnit: 'mg' }]));
    expect(dose.value).toBe('20');
    expect(await recorded()).toMatchObject({ statin: 'atorvastatin@10' });
    fireEvent.click(document.querySelector('.chat-med-undo-btn')!);
    expect(dose.value).toBe('10');
    await settle();
    expect(await recorded()).toMatchObject({ statin: 'atorvastatin@10' });
    expect(document.querySelector('.chat-banners')).toBeNull();
  });

  it.each(['waiting', 'saved'])('US-67 AC8: Undo refuses a dose changed by hand (%s)', async state => {
    const view = await pageWith(LDL_3, [['statin', 'atorvastatin', 10]], '#statin-dose');
    await chatProposes('statin', 'atorvastatin', 20);
    fireEvent.change(view.container.querySelector('#statin-dose')!, { target: { value: '40' } });
    if (state === 'saved') await settle();
    expect(await recorded()).toMatchObject({ statin: state === 'saved' ? 'atorvastatin@40' : 'atorvastatin@20' });

    fireEvent.click(document.querySelector('.chat-med-undo-btn')!);
    await settle();
    expect(await recorded()).toMatchObject({ statin: 'atorvastatin@40' });
    expect(document.querySelector('.chat-med-undo-btn')).toBeNull();
    expect(document.querySelector('.chat-banners')?.textContent).toContain('Not saved: your record changed since you asked.');
  });

  it('US-67 AC8: a change to another medicine after the chat\'s change keeps the Undo', async () => {
    const view = await pageWith(LDL_3, [['statin', 'atorvastatin', 10], ['ezetimibe', 'not_yet']], '#statin-dose');
    await chatProposes('statin', 'atorvastatin', 20);
    await choose(view.container, '#ezetimibe', 'yes');
    fireEvent.click(document.querySelector('.chat-med-undo-btn')!);
    await settle();
    expect(await recorded()).toMatchObject({ statin: 'atorvastatin@10', ezetimibe: 'ezetimibe@10' });
    expect(document.querySelector('.chat-banners')).toBeNull();
  });

  it.each([
    ['a dose change 20 to 40', 20, 40],
    ['a dose added where none was recorded', undefined, 20],
  ])('%s resets the answer', async (_what, fromDose, toDose) => {
    await pageWith(LDL_3, [['statin', 'atorvastatin', fromDose], ['statin_escalation', 'not_tolerated']], '#statin-name');
    await chatProposes('statin', 'atorvastatin', toDose);
    expect(await recorded()).toMatchObject({ statin: `atorvastatin@${toDose}`, statin_escalation: 'not_yet@null' });
  });

  it('an agent\'s "yes" resets to "not yet" and writes no escalation history row', async () => {
    await pageWith(LDL_3, [['statin', 'atorvastatin', 20], ['statin_escalation', 'yes']], '#statin-name');
    const before = await rowCounts();
    await chatProposes('statin', 'rosuvastatin', 10);
    expect(await recorded()).toMatchObject({ statin: 'rosuvastatin@10', statin_escalation: 'not_yet@null' });
    expect(await rowCounts()).toEqual({ ...before, statin: before.statin + 1 });
    expect(before.statin_escalation).toBeUndefined();
  });

  it('the same drug and dose re-proposed resets nothing', async () => {
    await pageWith(LDL_3, [['statin', 'atorvastatin', 20], ['statin_escalation', 'not_tolerated']], '#statin-name');
    const before = await rowCounts();
    await chatProposes('statin', 'atorvastatin', 20);
    expect(await recorded()).toMatchObject({ statin: 'atorvastatin@20', statin_escalation: 'not_tolerated@null' });
    expect(await rowCounts()).toEqual(before);
  });

  it('an ezetimibe edit resets nothing', async () => {
    await pageWith(LDL_3, [['statin', 'atorvastatin', 20], ['statin_escalation', 'not_tolerated'], ['ezetimibe', 'not_yet']], '#statin-name');
    await chatProposes('ezetimibe', 'ezetimibe', 10);
    expect(await recorded()).toMatchObject({ ezetimibe: 'ezetimibe@10', statin_escalation: 'not_tolerated@null' });
  });

  it('with the weight cascade off (flat), a GLP-1 switch still resets the answer, and Undo restores both', async () => {
    const view = await pageWith(FLAT, [['glp1', 'semaglutide_injection', 1], ['glp1_escalation', 'not_tolerated']], '#glp1-name');
    expect(view.container.querySelector('#glp1-escalation')).toBeNull();
    await chatProposes('glp1', 'tirzepatide', 5);
    expect(await recorded()).toMatchObject({ glp1: 'tirzepatide@5', glp1_escalation: 'not_yet@null' });

    fireEvent.click(document.querySelector('.chat-med-undo-btn')!);
    await settle();
    expect(await recorded()).toMatchObject({ glp1: 'semaglutide_injection@1', glp1_escalation: 'not_tolerated@null' });
  });

  // One reply that switches the statin and states the answer: the stated
  // answer wins in either order, and Undo restores the whole reply.
  const reply = (order: 'answer first' | 'switch first'): ProposedMedicationEdit[] => {
    const statin: ProposedMedicationEdit = { kind: 'medication', medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 40, doseUnit: 'mg' };
    const answer: ProposedMedicationEdit = { kind: 'medication', medicationKey: 'statin_escalation', drugName: 'not_tolerated', doseValue: null, doseUnit: null };
    return order === 'answer first' ? [answer, statin] : [statin, answer];
  };
  // Codex and adversarial review, 2026-09-28: a key that had no row went back
  // as 'none', which reads as an answer for ezetimibe or an escalation, so the
  // plan skipped that step. Undo now writes the key's unanswered value.
  it('Undo of a reply that added an escalation answer where none was recorded restores "not yet"', async () => {
    await pageWith(LDL_3, [['statin', 'rosuvastatin', 20], ['ezetimibe', 'ezetimibe', 10]], '#statin-name');
    act(() => propose(reply('switch first')));
    await settle();
    expect(await recorded()).toMatchObject({ statin: 'atorvastatin@40', statin_escalation: 'not_tolerated@null' });
    fireEvent.click(document.querySelector('.chat-med-undo-btn')!);
    await settle();
    expect(await recorded()).toMatchObject({ statin: 'rosuvastatin@20', statin_escalation: 'not_yet@null' });
  });

  it('Undo of an ezetimibe added where none was recorded restores "not yet", not "none"', async () => {
    await pageWith(LDL_3, [['statin', 'atorvastatin', 20]], '#statin-name');
    await chatProposes('ezetimibe', 'ezetimibe', 10);
    expect(await recorded()).toMatchObject({ ezetimibe: 'ezetimibe@10' });
    fireEvent.click(document.querySelector('.chat-med-undo-btn')!);
    await settle();
    expect(await recorded()).toMatchObject({ ezetimibe: 'not_yet@null' });
  });

  it.each(['answer first', 'switch first'] as const)('a reply that also states the answer keeps it (%s), and Undo restores both edits', async (order) => {
    // An agent's "yes" on record: a reset would change it, so the test sees the rule.
    await pageWith(LDL_3, [['statin', 'rosuvastatin', 20], ['statin_escalation', 'yes']], '#statin-name');
    act(() => propose(reply(order)));
    await settle();
    expect(await recorded()).toMatchObject({ statin: 'atorvastatin@40', statin_escalation: 'not_tolerated@null' });

    fireEvent.click(document.querySelector('.chat-med-undo-btn')!);
    await settle();
    expect(await recorded()).toMatchObject({ statin: 'rosuvastatin@20', statin_escalation: 'yes@null' });
  });
});

// US-67 N3 (Brad 2026-11-02), as on the iPhone: Undo built from the readable
// view would write "none" over a statin row this build cannot read (US-65),
// which looks like a restore it never made. The change saves; the reply offers
// no Undo, and the banner says why. Synthetic values only.
describe('US-67 N3: no Undo after the chat replaces a medicine entry this build cannot read', () => {
  const NO_UNDO = "Undo isn't available: an earlier entry couldn't be read.";
  const atorvastatin20: ProposedMedicationEdit = { kind: 'medication', medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 20, doseUnit: 'mg' };

  /** The page over a record whose `key` row a newer build wrote: a drug name this build cannot read. */
  async function pageWithUnreadable(meds: Med[], key: string) {
    await seedGuest(BMI_32, LDL_3, meds);
    const stored = JSON.parse(localStorage.getItem('health_roadmap_file_v2')!);
    for (const row of stored.medications) if (row.medicationKey === key) row.drugName = 42;
    localStorage.setItem('health_roadmap_file_v2', JSON.stringify(stored));
    localStorage.setItem('health_roadmap_file_v2_rev', String(Number(localStorage.getItem('health_roadmap_file_v2_rev') ?? 0) + 1));
    await initRoadmapStore(new LocalStorageAdapter());
    const view = render(<HealthTool />);
    await waitFor(() => expect(view.container.querySelector('#statin-name')).not.toBeNull());
    return view;
  }

  it('an unreadable statin row changed by the chat saves, with no Undo and the fixed line', async () => {
    await pageWithUnreadable([['statin', 'rosuvastatin', 20]], 'statin');
    act(() => propose([atorvastatin20]));
    await settle();
    expect(await recorded()).toMatchObject({ statin: 'atorvastatin@20' });
    expect(document.querySelector('.chat-med-undo')).not.toBeNull();
    expect(document.querySelector('.chat-med-undo-btn')).toBeNull();
    expect(document.querySelector('.chat-med-undo')!.textContent).toContain(NO_UNDO);
  });

  it('one Undo covers the whole reply: a readable ezetimibe edit beside it gets no Undo either', async () => {
    await pageWithUnreadable([['statin', 'rosuvastatin', 20]], 'statin');
    act(() => propose([
      { kind: 'medication', medicationKey: 'ezetimibe', drugName: 'ezetimibe', doseValue: 10, doseUnit: 'mg' }, atorvastatin20,
    ]));
    await settle();
    expect(await recorded()).toMatchObject({ statin: 'atorvastatin@20', ezetimibe: 'ezetimibe@10' });
    expect(document.querySelector('.chat-med-undo-btn')).toBeNull();
    expect(document.body.textContent).toContain(NO_UNDO);
  });

  // Control: an unreadable row the reply leaves alone keeps today's Undo.
  it('an unreadable row the reply leaves alone keeps Undo, and Undo restores', async () => {
    await pageWithUnreadable([['statin', 'rosuvastatin', 20], ['glp1', 'tirzepatide', 5]], 'glp1');
    act(() => propose([atorvastatin20]));
    await settle();
    expect(await recorded()).toMatchObject({ statin: 'atorvastatin@20' });
    expect(document.body.textContent).not.toContain(NO_UNDO);
    fireEvent.click(document.querySelector('.chat-med-undo-btn')!);
    await settle();
    expect(await recorded()).toMatchObject({ statin: 'rosuvastatin@20' });
    expect(document.querySelector('.chat-med-undo')).toBeNull();
  });

  // The escalation answer the chat resets is the unreadable row, and the form
  // holds a save for it that is still inside the 300 ms debounce: the reset
  // still replaces it, so Undo could not put it back.
  it('an unreadable escalation answer the form is saving, reset by a chat dose change: no Undo, the fixed line', async () => {
    const view = await pageWithUnreadable([['statin', 'rosuvastatin', 20], ['ezetimibe', 'ezetimibe', 10], ['statin_escalation', 'not_tolerated']], 'statin_escalation');
    fireEvent.change(view.container.querySelector('#statin-escalation')!, { target: { value: 'not_tolerated' } });
    act(() => propose([{ ...atorvastatin20, doseValue: 40 }]));
    await settle();
    expect(await recorded()).toMatchObject({ statin: 'atorvastatin@40' });
    expect(document.querySelector('.chat-med-undo-btn')).toBeNull();
    expect(document.querySelector('.chat-med-undo')!.textContent).toContain(NO_UNDO);
  });

  // US-06 AC12, US-67 N3 (Brad 2026-11-03): one reply saves the same record on both
  // clients. The answer is about the old dose, so it is stale whether or not this
  // build can read it; the web resets it as the iPhone engine does (ios/engine
  // chat-edits.test.ts, "the same record as the web"), and offers no Undo.
  it('an unreadable escalation answer, reset by a chat statin dose change: not yet, the statin saves, no Undo, the fixed line', async () => {
    await pageWithUnreadable([['statin', 'rosuvastatin', 20], ['statin_escalation', 'not_tolerated']], 'statin_escalation');
    act(() => propose([{ ...atorvastatin20, drugName: 'rosuvastatin', doseValue: 40 }]));
    await settle();
    expect(await recorded()).toMatchObject({ statin: 'rosuvastatin@40', statin_escalation: 'not_yet@null' });
    await flushRoadmapStore();
    const raw = JSON.parse(localStorage.getItem('health_roadmap_file_v2')!).medications;
    expect(raw.filter((m: { medicationKey: string }) => m.medicationKey === 'statin_escalation'))
      .toEqual([expect.objectContaining({ drugName: 'not_yet', doseValue: null, doseUnit: null })]);
    expect(document.querySelector('.chat-med-undo-btn')).toBeNull();
    expect(document.querySelector('.chat-med-undo')!.textContent).toContain(NO_UNDO);
  });

  // One banner at a time: the newest reply decides whether Undo shows.
  it('reply 1 readable then reply 2 replaces an unreadable row: the old Undo goes, the fixed line shows', async () => {
    await pageWithUnreadable([['statin', 'rosuvastatin', 20], ['glp1', 'tirzepatide', 5]], 'glp1');
    act(() => propose([atorvastatin20]));
    await settle();
    expect(document.querySelector('.chat-med-undo-btn')).not.toBeNull();
    act(() => propose([{ kind: 'medication', medicationKey: 'glp1', drugName: 'semaglutide_injection', doseValue: 1, doseUnit: 'mg' }]));
    await settle();
    expect(await recorded()).toMatchObject({ glp1: 'semaglutide_injection@1' });
    expect(document.querySelector('.chat-med-undo-btn')).toBeNull();
    expect(document.querySelector('.chat-med-undo')!.textContent).toContain(NO_UNDO);
  });

  it('an unavailable banner then a readable reply: Undo is back, and restores the prior value', async () => {
    await pageWithUnreadable([['statin', 'rosuvastatin', 20], ['glp1', 'tirzepatide', 5]], 'glp1');
    act(() => propose([{ kind: 'medication', medicationKey: 'glp1', drugName: 'semaglutide_injection', doseValue: 1, doseUnit: 'mg' }]));
    await settle();
    expect(document.querySelector('.chat-med-undo-btn')).toBeNull();
    expect(document.body.textContent).toContain(NO_UNDO);
    act(() => propose([atorvastatin20]));
    await settle();
    expect(document.body.textContent).not.toContain(NO_UNDO);
    expect(document.querySelector('.chat-med-undo-btn')).not.toBeNull();
    fireEvent.click(document.querySelector('.chat-med-undo-btn')!);
    await settle();
    expect(await recorded()).toMatchObject({ statin: 'rosuvastatin@20', glp1: 'semaglutide_injection@1' });
  });
});

describe('US-16 AC2 / US-09: erasing the data clears the pending chat Undo', () => {
  it('the "Medication updated from chat." banner goes on erase, so Undo cannot write the old medication back', async () => {
    await pageWith(LDL_3, [['statin', 'rosuvastatin', 20]], '#statin-name');
    act(() => propose([{ kind: 'medication', medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 20, doseUnit: 'mg' }]));
    await settle();
    expect(document.body.textContent).toContain('Medication updated from chat.');
    expect(document.querySelector('.chat-med-undo-btn')).not.toBeNull();

    vi.stubGlobal('confirm', () => true);
    vi.stubGlobal('alert', () => {});
    fireEvent.click(await waitFor(() => {
      const link = deleteButton();
      expect(link).toBeTruthy();
      return link!;
    }));
    await waitFor(() => expect(document.querySelector('.chat-med-undo')).toBeNull());
    expect(document.body.textContent).not.toContain('Medication updated from chat.');
    await settle();
    expect(await recorded()).toEqual({});
  });

  // Another device erases the record; this tab re-reads it (US-34).
  it('a remote re-read of a record with no medications clears the banner, so Undo cannot write the old one back', async () => {
    await pageWith(LDL_3, [['statin', 'rosuvastatin', 20]], '#statin-name');
    act(() => propose([{ kind: 'medication', medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 20, doseUnit: 'mg' }]));
    await settle();
    // A re-read of a record that still holds the medication keeps the banner.
    await act(async () => { await addMeasurement('weight', 81, '2026-09-02', getShownErase()); });
    act(() => { window.dispatchEvent(new Event(REMOTE_CHANGED_EVENT)); });
    await settle();
    expect(document.querySelector('.chat-med-undo-btn')).not.toBeNull();
    await act(async () => { await deleteUserData(); });
    act(() => { window.dispatchEvent(new Event(REMOTE_CHANGED_EVENT)); });
    await waitFor(() => expect(document.querySelector('.chat-med-undo')).toBeNull());
    await settle();
    expect(await recorded()).toEqual({});
  });
});
