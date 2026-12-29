// @vitest-environment jsdom
import { changeDose, openRecordSheet } from '../testing/record-sheet';
// AC29 — explicit medicine saves and chat changes over a real RoadmapStore.
import { describe, it, expect, vi } from 'vitest';
import { render, waitFor, fireEvent, act } from '@testing-library/react';
import type { ProposedEdit, ProposedMedicationEdit } from '@roadmap/health-core/chat-edits';
import { addMeasurement, saveMedication, deleteUserData, flushRoadmapStore, initRoadmapStore, loadLatestMeasurements, recordFileSync, getShownErase } from '../lib/roadmap-data';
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
type ChatProps = Parameters<typeof import('./ChatEmbed').ChatEmbed>[0];
const chat = vi.hoisted(() => ({ props: null as ChatProps | null }));
vi.mock('./ChatEmbed', () => ({ ChatEmbed: (props: ChatProps) => { chat.props = props; return null; } }));
/** A reply asked and answered at once, under the erase shown now. */
const propose = (edits: ProposedEdit[]) => {
  const target = chat.props!.onProposeEdit!;
  return target.take(edits, target.ask(), true);
};
vi.mock('./ChatSection', () => ({ ChatSection: () => null }));
vi.mock('./UploadModal', () => ({ UploadModal: () => null }));

import { HealthTool } from './HealthTool';
import { deleteButton } from '../testing/settings';
import { answerErase } from '../testing/erase-dialog';

// Fake timers that move with the clock: wait(400) jumps the save debounce at
// once, with the same 400 ms, so each save still lands before the check.
useHealthToolLifecycle({ fakeTimers: true });

type Med = [key: string, drug: string, dose?: number];
/** 178 cm, 101.4 kg: BMI 32, so the weight cascade is on. Born 1980: medicine
 *  cards need a known adult age (US-07 AC6). */
const BMI_32 = { sex: 'male' as const, heightCm: 178, birthYear: 1980, birthMonth: 1 };
const WEIGHT: Array<[string, number]> = [['weight', 101.4]];
/** LDL 3.0 mmol/L at BMI 25. */
const LDL_3: Array<[string, number]> = [['weight', 80], ['ldl', 3]];

/** The page for a guest whose record holds these values, once its medicine rows are visible. */
async function pageWith(measurements: Array<[string, number]>, meds: Med[]) {
  await seedGuest(BMI_32, measurements, meds);
  const view = render(<HealthTool />);

  await waitFor(() => expect(view.container.querySelector('.mh-record-row')).not.toBeNull());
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
  for (const row of recordFileSync()!.medicationHistory) counts[row.medicationKey] = (counts[row.medicationKey] ?? 0) + 1;
  return counts;
}

/** Let the form's 300 ms save debounce and the store finish. */
async function settle(): Promise<void> {
  await wait(400);
  await flushRoadmapStore();
}


describe('US-79 AC29 record medicine saves', () => {
  it('US-06 AC38: chat adds Metformin below SGLT2 and Not taking restores six medicine rows without a Metformin card', async () => {
    const view = await pageWith(WEIGHT, []);
    const medicines = () => view.getAllByText('Medications', { selector: 'h4' })
      .flatMap(h => [...h.parentElement!.querySelectorAll('.mh-record-row')].map(r => r.textContent));
    const initial = medicines();
    expect(initial).toHaveLength(6);
    expect(initial.join()).not.toMatch(/metformin/i);
    act(() => propose([{ kind: 'medication', medicationKey: 'metformin', drugName: 'xr_1000', doseValue: null, doseUnit: null }]));
    await settle();
    const index = medicines().indexOf('SGLT2 inhibitorAdd');
    expect(index).toBeGreaterThanOrEqual(0);
    expect(medicines()[index + 1]).toBe('MetforminXR 1000mg/day');
    const sheet = openRecordSheet(view, /^Metformin/);
    expect((sheet.getByLabelText('Medicine') as HTMLSelectElement).value).toBe('xr_1000');
    fireEvent.change(sheet.getByLabelText('Status'), { target: { value: 'notTaking' } });
    fireEvent.click(sheet.getByText('Save'));
    await settle();
    expect(await recorded()).toMatchObject({ metformin: 'no@null' });
    expect(medicines()).toEqual(initial);
    const cards = [...view.container.querySelectorAll('.suggestion-card')];
    expect(cards.length).toBeGreaterThan(0);
    expect(cards.map(card => card.textContent).join()).not.toMatch(/metformin/i);
  });

  it('saves a typed dose or an explicit unknown dose and refuses incomplete text', async () => {
    const view = await pageWith(WEIGHT, [['glp1', 'semaglutide_injection', 1]]);
    const sheet = openRecordSheet(view, /^GLP-1/);
    fireEvent.change(sheet.getByLabelText('Dose'), { target: { value: 'typed' } });
    const save = sheet.getByText('Save') as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(sheet.getByRole('textbox', { name: 'Dose mg' }), { target: { value: '1,3' } });
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    expect(await recorded()).toMatchObject({ glp1: 'semaglutide_injection@1' });
    await settle();
    expect(await recorded()).toMatchObject({ glp1: 'semaglutide_injection@1.3' });
    changeDose(view, /^GLP-1/, 'unknown');
    await settle();
    expect(await recorded()).toMatchObject({ glp1: 'semaglutide_injection@null' });
  });

  it.each([
    ['statin', /Statin/i, 'atorvastatin', 20, 40],
    ['glp1', /GLP-1/i, 'semaglutide_injection', 1, 1.7],
  ] as const)('keeps a held %s answer for an unchanged dose and resets only that answer on a new dose', async (key, label, drug, dose, next) => {
    const held = key + '_escalation';
    const view = await pageWith(WEIGHT, [[key, drug, dose], [held, 'not_tolerated'], ['metformin', 'xr_1000']]);
    const rows = [...view.container.querySelectorAll('.mh-record-row')];
    expect(rows.some(row => row.textContent?.includes('Statin'))).toBe(true);
    expect(rows.some(row => row.textContent === 'MetforminXR 1000mg/day')).toBe(true);
    const before = await rowCounts();
    expect(view.getByRole('button', { name: label }).textContent).toContain(dose + ' mg');
    expect(view.container.querySelector('[id*=escalation]')).toBeNull();
    changeDose(view, label, String(dose));
    await settle();
    expect(await recorded()).toMatchObject({ [held]: 'not_tolerated@null' });
    expect(await rowCounts()).toEqual(before);
    changeDose(view, label, String(next));
    await settle();
    expect(view.getByRole('button', { name: label }).textContent).toContain(next + ' mg');
    expect(await recorded()).toMatchObject({ [key]: drug + '@' + next, [held]: 'not_yet@null', metformin: 'xr_1000@null' });
    expect(await rowCounts()).toEqual({ ...before, [key]: before[key] + 1 });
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
    await pageWith(LDL_3, [['statin', 'rosuvastatin', 20], ['statin_escalation', 'not_tolerated']]);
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
    const view = await pageWith(LDL_3, [['statin', 'atorvastatin', 10]]);
    await chatProposes('statin', 'atorvastatin', 20);
    await saveMedication('statin', 'atorvastatin', 40, 'mg', getShownErase());
    const before = await rowCounts();
    expect(view.getByRole('button', { name: /Statin/i }).textContent).toContain('20 mg');
    expect(await recorded()).toMatchObject({ statin: 'atorvastatin@40' });

    fireEvent.click(document.querySelector('.chat-med-undo-btn')!);
    await settle();
    expect(document.querySelector('.chat-banners')?.textContent).toContain('Not saved: your record changed since you asked.');
    expect(await recorded()).toMatchObject({ statin: 'atorvastatin@40' });
    expect(await rowCounts()).toEqual(before);
  });

  it('US-67 AC8: Undo restores while the chat dose still waits to save', async () => {
    const view = await pageWith(LDL_3, [['statin', 'atorvastatin', 10]]);
    const dose = view.getByRole('button', { name: /Statin/i });
    act(() => propose([{ kind: 'medication', medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 20, doseUnit: 'mg' }]));
    expect(dose.textContent).toContain('20 mg');
    expect(await recorded()).toMatchObject({ statin: 'atorvastatin@10' });
    fireEvent.click(document.querySelector('.chat-med-undo-btn')!);
    expect(dose.textContent).toContain('10 mg');
    await settle();
    expect(await recorded()).toMatchObject({ statin: 'atorvastatin@10' });
    expect(document.querySelector('.chat-banners')).toBeNull();
  });

  it.each(['waiting', 'saved'])('US-67 AC8: Undo refuses a dose changed by hand (%s)', async state => {
    const view = await pageWith(LDL_3, [['statin', 'atorvastatin', 10]]);
    await chatProposes('statin', 'atorvastatin', 20);
    changeDose(view, /Statin/i, '40');
    if (state === 'saved') await settle();
    expect(await recorded()).toMatchObject({ statin: state === 'saved' ? 'atorvastatin@40' : 'atorvastatin@20' });

    fireEvent.click(document.querySelector('.chat-med-undo-btn')!);
    await settle();
    expect(await recorded()).toMatchObject({ statin: 'atorvastatin@40' });
    expect(document.querySelector('.chat-med-undo-btn')).toBeNull();
    expect(document.querySelector('.chat-banners')?.textContent).toContain('Not saved: your record changed since you asked.');
  });

  it('US-67 AC8: a change to another medicine after the chat\'s change keeps the Undo', async () => {
    const view = await pageWith(LDL_3, [['statin', 'atorvastatin', 10], ['ezetimibe', 'not_yet']]);
    await chatProposes('statin', 'atorvastatin', 20);
    changeDose(view, /^Ezetimibe/, '10');
    fireEvent.click(document.querySelector('.chat-med-undo-btn')!);
    await settle();
    expect(await recorded()).toMatchObject({ statin: 'atorvastatin@10', ezetimibe: 'ezetimibe@10' });
    expect(document.querySelector('.chat-banners')).toBeNull();
  });

  it.each([
    ['a dose change 20 to 40', 20, 40],
    ['a dose added where none was recorded', undefined, 20],
  ])('%s resets the answer', async (_what, fromDose, toDose) => {
    await pageWith(LDL_3, [['statin', 'atorvastatin', fromDose], ['statin_escalation', 'not_tolerated']]);
    await chatProposes('statin', 'atorvastatin', toDose);
    expect(await recorded()).toMatchObject({ statin: `atorvastatin@${toDose}`, statin_escalation: 'not_yet@null' });
  });

  it('an agent\'s "yes" resets to "not yet" and writes no escalation history row', async () => {
    await pageWith(LDL_3, [['statin', 'atorvastatin', 20], ['statin_escalation', 'yes']]);
    const before = await rowCounts();
    await chatProposes('statin', 'rosuvastatin', 10);
    expect(await recorded()).toMatchObject({ statin: 'rosuvastatin@10', statin_escalation: 'not_yet@null' });
    expect(await rowCounts()).toEqual({ ...before, statin: before.statin + 1 });
    expect(before.statin_escalation).toBeUndefined();
  });

  it('the same drug and dose re-proposed resets nothing', async () => {
    await pageWith(LDL_3, [['statin', 'atorvastatin', 20], ['statin_escalation', 'not_tolerated']]);
    const before = await rowCounts();
    await chatProposes('statin', 'atorvastatin', 20);
    expect(await recorded()).toMatchObject({ statin: 'atorvastatin@20', statin_escalation: 'not_tolerated@null' });
    expect(await rowCounts()).toEqual(before);
  });

  it('an ezetimibe edit resets nothing', async () => {
    await pageWith(LDL_3, [['statin', 'atorvastatin', 20], ['statin_escalation', 'not_tolerated'], ['ezetimibe', 'not_yet']]);
    await chatProposes('ezetimibe', 'ezetimibe', 10);
    expect(await recorded()).toMatchObject({ ezetimibe: 'ezetimibe@10', statin_escalation: 'not_tolerated@null' });
  });

  it('with the weight cascade off (flat), a GLP-1 switch still resets the answer, and Undo restores both', async () => {
    const view = await pageWith(FLAT, [['glp1', 'semaglutide_injection', 1], ['glp1_escalation', 'not_tolerated']]);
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
    await pageWith(LDL_3, [['statin', 'rosuvastatin', 20], ['ezetimibe', 'ezetimibe', 10]]);
    act(() => propose(reply('switch first')));
    await settle();
    expect(await recorded()).toMatchObject({ statin: 'atorvastatin@40', statin_escalation: 'not_tolerated@null' });
    fireEvent.click(document.querySelector('.chat-med-undo-btn')!);
    await settle();
    expect(await recorded()).toMatchObject({ statin: 'rosuvastatin@20', statin_escalation: 'not_yet@null' });
  });

  it('Undo of an ezetimibe added where none was recorded restores "not yet", not "none"', async () => {
    await pageWith(LDL_3, [['statin', 'atorvastatin', 20]]);
    await chatProposes('ezetimibe', 'ezetimibe', 10);
    expect(await recorded()).toMatchObject({ ezetimibe: 'ezetimibe@10' });
    fireEvent.click(document.querySelector('.chat-med-undo-btn')!);
    await settle();
    expect(await recorded()).toMatchObject({ ezetimibe: 'not_yet@null' });
  });

  it.each(['answer first', 'switch first'] as const)('a reply that also states the answer keeps it (%s), and Undo restores both edits', async (order) => {
    // An agent's "yes" on record: a reset would change it, so the test sees the rule.
    await pageWith(LDL_3, [['statin', 'rosuvastatin', 20], ['statin_escalation', 'yes']]);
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
    await waitFor(() => expect(view.container.querySelector('.mh-record-row')).not.toBeNull());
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
    await pageWith(LDL_3, [['statin', 'rosuvastatin', 20]]);
    act(() => propose([{ kind: 'medication', medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 20, doseUnit: 'mg' }]));
    await settle();
    expect(document.body.textContent).toContain('Medication updated from chat.');
    expect(document.querySelector('.chat-med-undo-btn')).not.toBeNull();

    vi.stubGlobal('alert', () => {});
    answerErase(await waitFor(() => {
      const link = deleteButton();
      expect(link).toBeTruthy();
      return link!;
    }), 'Delete');
    await waitFor(() => expect(document.querySelector('.chat-med-undo')).toBeNull());
    expect(document.body.textContent).not.toContain('Medication updated from chat.');
    await settle();
    expect(await recorded()).toEqual({});
  });

  // Another device erases the record; this tab re-reads it (US-34).
  it('a remote re-read of a record with no medications clears the banner, so Undo cannot write the old one back', async () => {
    await pageWith(LDL_3, [['statin', 'rosuvastatin', 20]]);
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

describe('US-79 AC35 held doses', () => {
  it.each([
    ['pcsk9i', /^PCSK9/, 'yes', 140],
    ['ezetimibe', /^Ezetimibe/, 'ezetimibe', 5],
    ['bempedoic_acid', /^Bempedoic/, 'bempedoic_acid', 90],
  ] as const)('shows %s as text and closes without writing', async (key, label, drug, dose) => {
    const view = await pageWith(LDL_3, [[key, drug, dose]]);
    const before = structuredClone(recordFileSync()!.medications);
    const history = await rowCounts();
    const sheet = openRecordSheet(view, label);
    expect(sheet.getByText(`${dose} mg`).tagName).toBe('SPAN');
    expect(sheet.queryByRole('textbox')).toBeNull();
    fireEvent.click(sheet.getByText('Save'));
    expect(view.container.querySelector('dialog')).toBeNull();
    await settle();
    expect(recordFileSync()!.medications).toEqual(before);
    expect(await rowCounts()).toEqual(history);
  });

  it.each([
    ['ezetimibe', /^Ezetimibe/, 'ezetimibe', 5, '10', 'ezetimibe@10'],
    ['ezetimibe', /^Ezetimibe/, 'ezetimibe', 5, 'unknown', 'ezetimibe@null'],
    ['pcsk9i', /^PCSK9/, 'yes', 140, 'unknown', 'yes@null'],
    ['bempedoic_acid', /^Bempedoic/, 'bempedoic_acid', 90, '180', 'bempedoic_acid_ezetimibe@180'],
  ] as const)('replaces %s with %s %s %i → %s', async (key, label, drug, dose, value, expected) => {
    const view = await pageWith(LDL_3, [[key, drug, dose]]);
    const sheet = openRecordSheet(view, label);
    expect(sheet.getByText(`${dose} mg`).tagName).toBe('SPAN');
    if (key === 'bempedoic_acid') {
      fireEvent.change(sheet.getByLabelText('Medicine'), { target: { value: 'bempedoic_acid_ezetimibe' } });
      expect((sheet.getByText('Save') as HTMLButtonElement).disabled).toBe(true);
    }
    fireEvent.change(sheet.getByLabelText('Dose'), { target: { value } });
    fireEvent.click(sheet.getByText('Save'));
    await settle();
    expect((await recorded())[key]).toBe(expected);
  });
});

it('US-79 AC35 shows the recorded unit and saves only the status on leaving Taking', async () => {
  await seedGuest(BMI_32, LDL_3);
  await saveMedication('pcsk9i', 'yes', 1, 'mL', getShownErase());
  await flushRoadmapStore();
  const view = render(<HealthTool />);
  await view.findByText('PCSK9 inhibitor');
  const sheet = openRecordSheet(view, /^PCSK9/);
  expect(sheet.getByText('1 mL')).toBeTruthy();
  fireEvent.change(sheet.getByLabelText('Status'), { target: { value: 'notTaking' } });
  expect(sheet.queryByText('1 mL')).toBeNull();
  fireEvent.click(sheet.getByText('Save'));
  await settle();
  expect((await recorded()).pcsk9i).toBe('no@null');
});
