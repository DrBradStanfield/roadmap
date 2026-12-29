// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, fireEvent, render, waitFor } from '@testing-library/react';
import { ROADMAP_FILE_NAME } from '@roadmap/health-core/adapter';
import type { RoadmapFile } from '@roadmap/health-core/roadmap-file';
import { upsertMedication } from '@roadmap/health-core/state-edits';
import { getShownErase, saveMedication } from '../lib/roadmap-data';
import { LocalStorageAdapter } from '../storage/local-storage-adapter';
import { recordOnDisk, seedGuest, settle, stopLiveRefresh, trackLiveRefresh, useHealthToolLifecycle } from '../testing/health-tool-harness';
import { openRecordSheet, recordButton } from '../testing/record-sheet';
import { HealthTool } from './HealthTool';

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../lib/server-api', async original => ({ ...await original<typeof import('../lib/server-api')>(), trackProductEvent: vi.fn() }));
vi.mock('../lib/chat-api', () => ({ listConversations: () => Promise.resolve(null), getChatGate: () => null }));
vi.mock('./ChatEmbed', () => ({ ChatEmbed: () => null }));
vi.mock('./ChatSection', () => ({ ChatSection: () => null }));
vi.mock('./UploadModal', () => ({ UploadModal: () => null }));
useHealthToolLifecycle();
beforeEach(() => trackLiveRefresh());
afterEach(stopLiveRefresh);

type Med = [drug: string, dose: number | null];
type Step = ['Status' | 'Medicine' | 'Dose' | 'typed', string];
const LABEL = { statin: /^Statin/, ezetimibe: /^Ezetimibe/, pcsk9i: /^PCSK9/ };
type Key = keyof typeof LABEL;

/** Another device's save, reaching this page the way a sync does. */
async function otherDevice(key: Key, [drugName, doseValue]: Med) {
  const adapter = new LocalStorageAdapter();
  const { body, version } = await adapter.read(ROADMAP_FILE_NAME);
  const { file } = upsertMedication(body as RoadmapFile, { medicationKey: key, drugName, doseValue, doseUnit: doseValue === null ? null : 'mg' }, new Date().toISOString());
  await adapter.write(ROADMAP_FILE_NAME, file, version);
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 10_000);
  try {
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await settle(300);
  } finally { clock.mockRestore(); }
}

const medicine = async (key: Key) => {
  const file = await recordOnDisk();
  return {
    held: file.medications.filter(m => m.medicationKey === key).map((m): Med => [m.drugName, m.doseValue ?? null]),
    history: file.medicationHistory.filter(m => m.medicationKey === key).sort((a, b) => a.updatedAt.localeCompare(b.updatedAt)).map((m): Med => [m.drugName, m.doseValue ?? null]),
  };
};

/** Opens the sheet over `held`, lets another device save `other`, takes the steps and presses Save. */
async function save(key: Key, held: Med | null, other: Med | null, steps: Step[]) {
  await seedGuest({ sex: 'male', heightCm: 178, birthYear: 1960, birthMonth: 1, unitSystem: 'si' }, [['weight', 92], ['ldl', 4.4]],
    held ? [[key, held[0], held[1] ?? undefined]] : []);
  const view = render(<HealthTool />);
  await waitFor(() => expect(recordButton(view, LABEL[key])).toBeTruthy());
  await settle(300);
  const sheet = openRecordSheet(view, LABEL[key]);
  if (other) await otherDevice(key, other);
  await settle(20);
  const before = await medicine(key);
  if (other) expect(before.held).toEqual([other]);
  for (const [label, value] of steps) {
    const box = label === 'typed' ? view.container.querySelector('dialog input')! : sheet.getByLabelText(label);
    fireEvent.change(box, { target: { value } });
  }
  fireEvent.click(sheet.getByText('Save'));
  expect(view.container.querySelector('dialog')).toBeNull();
  await settle(700);
  return { before, after: await medicine(key), row: recordButton(view, LABEL[key])!.textContent };
}

const UNCHANGED: Array<[what: string, key: Key, held: Med, other: Med, row: string, steps?: Step[]]> = [
  ['a listed dose', 'statin', ['atorvastatin', 10], ['atorvastatin', 40], 'StatinAtorvastatin 40 mg'],
  ['a typed dose', 'statin', ['atorvastatin', 15], ['atorvastatin', 40], 'StatinAtorvastatin 40 mg'],
  ['a typed dose typed again', 'statin', ['atorvastatin', 15], ['atorvastatin', 40], 'StatinAtorvastatin 40 mg', [['typed', '15,0']]],
  ['not sure', 'statin', ['atorvastatin', null], ['atorvastatin', 40], 'StatinAtorvastatin 40 mg'],
  ['a held dose', 'ezetimibe', ['ezetimibe', 5], ['ezetimibe', 10], 'Ezetimibe10 mg'],
  ['a medicine', 'statin', ['atorvastatin', 10], ['rosuvastatin', 5], 'StatinRosuvastatin 5 mg'],
  ['a medicine with no dose', 'pcsk9i', ['yes', null], ['not_tolerated', null], 'PCSK9 inhibitorNot tolerated'],
  ['Not taking', 'statin', ['none', null], ['atorvastatin', 40], 'StatinAtorvastatin 40 mg'],
  ['Not tolerated', 'statin', ['not_tolerated', null], ['atorvastatin', 40], 'StatinAtorvastatin 40 mg'],
  ['a dose changed and put back', 'statin', ['atorvastatin', 10], ['atorvastatin', 40], 'StatinAtorvastatin 40 mg', [['Dose', '20'], ['Dose', '10']]],
  ['a status changed and put back', 'statin', ['atorvastatin', 10], ['atorvastatin', 40], 'StatinAtorvastatin 40 mg', [['Status', 'notTaking'], ['Status', 'taking']]],
  ['Not taking, after a look at Taking', 'statin', ['none', null], ['atorvastatin', 40], 'StatinAtorvastatin 40 mg', [['Status', 'taking'], ['Medicine', 'rosuvastatin'], ['Status', 'notTaking']]],
];

it.each(UNCHANGED)('US-79 AC29a Save with %s unchanged keeps what another device saved', async (_, key, held, other, row, steps = []) => {
  const { before, after, row: shown } = await save(key, held, other, steps);
  expect(after).toEqual(before);
  expect(shown).toBe(row);
});

it.each<[string, Key, Med | null, Med | null, Step[], Med]>([
  ['a new dose', 'statin', ['atorvastatin', 10], ['atorvastatin', 40], [['Dose', '20']], ['atorvastatin', 20]],
  ['only the status', 'statin', ['atorvastatin', 10], ['atorvastatin', 40], [['Status', 'notTaking']], ['none', null]],
  ['another medicine, with the dose the sheet shows', 'statin', ['atorvastatin', 10], ['atorvastatin', 40], [['Medicine', 'rosuvastatin']], ['rosuvastatin', 10]],
  ['a first answer left as it opens', 'pcsk9i', null, null, [], ['yes', null]],
])('US-79 AC29a Save with %s writes it, with one history row', async (_, key, held, other, steps, saved) => {
  const { before, after } = await save(key, held, other, steps);
  expect(after).toEqual({ held: [saved], history: [...before.history, saved] });
});

it.each<[string, number, string, string, number | null]>([
  ['10 mL', 10, 'mL', '10', 10],
  ['5 mcg', 5, 'mcg', 'unknown', null],
])('US-79 AC29a a stored %s opens with no dose, and a dose picked is written', async (_, value, unit, pick, saved) => {
  await seedGuest({ sex: 'male', heightCm: 178, birthYear: 1960, birthMonth: 1, unitSystem: 'si' }, [['weight', 92], ['ldl', 4.4]]);
  await saveMedication('statin', 'atorvastatin', value, unit, getShownErase());
  const view = render(<HealthTool />);
  await waitFor(() => expect(recordButton(view, LABEL.statin)?.textContent).toBe(`StatinAtorvastatin ${value} ${unit}`));
  const sheet = openRecordSheet(view, LABEL.statin);
  const dose = sheet.getByLabelText<HTMLSelectElement>('Dose');
  expect([dose.value, sheet.getByText<HTMLButtonElement>('Save').disabled]).toEqual(['empty', true]);
  fireEvent.change(dose, { target: { value: pick } });
  fireEvent.click(sheet.getByText('Save'));
  await settle(700);
  const [held] = (await recordOnDisk()).medications.filter(m => m.medicationKey === 'statin');
  expect([held.doseValue, held.doseUnit]).toEqual([saved, saved === null ? null : 'mg']);
});
