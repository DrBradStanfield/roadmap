// @vitest-environment jsdom
/** US-34 AC3b: another device's change arrives while a box of the form is typed in. The box keeps its text and focus, and what was
 *  typed is saved as the box saves it. The real page and store over a shared in-memory cloud. Synthetic record. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, fireEvent, render, waitFor, within, type RenderResult } from '@testing-library/react';
import { ROADMAP_FILE_NAME } from '@roadmap/health-core/adapter';
import { toOldShape } from '@roadmap/health-core/blood-tests';
import { MemoryAdapter, MemoryCloud } from '@roadmap/health-core/memory-adapter';
import { localDay } from '@roadmap/health-core/merge';
import { saveRecordScreening } from '@roadmap/health-core/record-writes';
import { createEmptyFile, createMeasurement, type RoadmapFile, type RoadmapProfile } from '@roadmap/health-core/roadmap-file';
import { stampProfile, upsertMedication, upsertSupplement } from '@roadmap/health-core/state-edits';
import { flushRoadmapStore, initRoadmapStore } from '../lib/roadmap-data';
import { openAboutYou, showTables, stopLiveRefresh, trackLiveRefresh, useHealthToolLifecycle, wait } from '../testing/health-tool-harness';
import { openRecordSheet } from '../testing/record-sheet';

vi.mock('../lib/build-flags', () => ({ LOCAL_FIRST: true, SHOPIFY_SURFACE: true }));
vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn(), captureMessage: vi.fn() } }));
vi.mock('../lib/server-api', async original => ({ ...await original<typeof import('../lib/server-api')>(), trackProductEvent: vi.fn() }));
vi.mock('../lib/chat-api', () => ({ getChatGate: () => null, listConversations: async () => ({ conversations: [] }), loadConversation: async () => [], sendMessage: vi.fn(), deleteConversation: vi.fn() }));
vi.mock('./ChatEmbed', () => ({ ChatEmbed: () => null }));
vi.mock('./UploadModal', () => ({ UploadModal: () => null }));
import { HealthTool } from './HealthTool';

useHealthToolLifecycle({ fakeTimers: true });
beforeEach(() => {
  vi.setSystemTime(new Date('2026-10-21T02:00:00.000Z'));
  trackLiveRefresh();
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('Synthetic test: no network'); }));
});
afterEach(stopLiveRefresh);

const T0 = '2026-09-20T00:00:00.000Z';
const OTHER = 'From the other device';
const PROFILE = { sex: 'male', heightCm: 178, birthYear: 1960, birthMonth: 1, unitSystem: 'si' } as const;

function record({ weight = true, ...profile }: Partial<RoadmapProfile> & { weight?: boolean } = {}): RoadmapFile {
  const person = stampProfile(createEmptyFile({ deviceId: 'other', now: T0 }), { ...PROFILE, ...profile }, T0);
  if (!weight) return person;
  person.measurements.push(...([['weight', 70], ['ldl', 3]] as const).map(([metricType, value]) =>
    createMeasurement({ id: metricType, metricType, value, recordedAt: '2026-09-01', createdAt: T0 })));
  const supplement = upsertSupplement(person, { supplementKey: 'custom_test', supplementName: 'Test supplement', doseValue: 25, doseUnit: 'mg', status: 'active' }, T0).file;
  const medicine = upsertMedication(supplement, { medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 10, doseUnit: 'mg' }, T0).file;
  return [['prostate_discussion', 'will_screen'], ['lung_smoking_history', 'former_smoker'], ['lung_pack_years', '30']]
    .reduce((file, [key, value]) => saveRecordScreening(file, key, value, T0), medicine);
}

let cloud: MemoryCloud;
const inCloud = () => JSON.parse(cloud.files.get(ROADMAP_FILE_NAME)!.json) as RoadmapFile;
async function otherDevice(change = (file: RoadmapFile) => file) {
  const { file } = upsertSupplement(change(inCloud()), { supplementKey: 'custom_other', supplementName: OTHER, doseValue: 1, doseUnit: 'mg', status: 'active' }, new Date().toISOString());
  cloud.files.set(ROADMAP_FILE_NAME, { json: JSON.stringify(file), version: cloud.files.get(ROADMAP_FILE_NAME)!.version + 1 });
  act(() => { window.dispatchEvent(new Event('focus')); }); // the window's focus asks for a read
  await wait(50);
}

async function page(file: RoadmapFile) {
  cloud = new MemoryCloud();
  cloud.files.set(ROADMAP_FILE_NAME, { json: JSON.stringify(file), version: 1 });
  await initRoadmapStore(new MemoryAdapter(cloud));
  const view = render(<HealthTool />);
  await waitFor(() => expect(view.container.querySelector('.mh-sections, #weightKg')).not.toBeNull());
  await wait(6000); // past the five-second pause between reads
  return view;
}

const active = (metric: string) => () => toOldShape(inCloud()).measurements.filter(m => m.metricType === metric && m.status === 'active').map(m => [m.value, m.recordedAt.slice(0, 10)]);
const profile = (field: keyof RoadmapProfile) => () => inCloud().profile[field];
const today = () => localDay(new Date());

type Box = HTMLInputElement | HTMLSelectElement;
const q = (view: RenderResult, selector: string) => view.container.querySelector<HTMLInputElement>(selector)!;
const about = (id: string) => async (view: RenderResult) => { openAboutYou(view.container); await wait(500); return q(view, id); };
const sheet = (label: RegExp, id: string) => (view: RenderResult) => { openRecordSheet(view, label); return q(view, id); };
const cell = (label: string, name = 'input') => (view: RenderResult) => {
  showTables(view.container);
  return [...view.container.querySelectorAll('.bt-row')].find(r => r.querySelector('.bt-name-label')?.textContent === label)!.querySelector<HTMLInputElement>(`.bt-cell-draft ${name}`)!;
};
const type = (box: Box, value: string) => fireEvent.change(box, { target: { value } });
const button = (view: RenderResult, text: string) => [...view.container.querySelectorAll('button')].find(b => b.textContent === text)!;
const addTest = (name: string) => (view: RenderResult) => {
  fireEvent.click(button(view, '+ Add a blood test'));
  const form = within(view.container.querySelector<HTMLElement>('.alr-add-form')!);
  type(form.getByLabelText<HTMLSelectElement>('Blood test'), 'custom');
  return form.getByLabelText<HTMLInputElement>(name);
};
const valuePage = (row: string, index: number) => async (view: RenderResult) => {
  fireEvent.click([...view.container.querySelectorAll('.md-row')].find(b => b.querySelector('.md-row-label')?.textContent === row)!);
  await wait(100);
  return view.container.querySelectorAll<HTMLInputElement>('.md-add input')[index];
};

interface Row { open: (view: RenderResult) => Box | Promise<Box>; text: string; file?: () => RoadmapFile; saved?: () => unknown; expected?: unknown }
const BOXES: Record<string, Row> = {
  // The boxes whose value the page itself holds until it is saved.
  // No sex yet: a weight that is the last answer moves the page on to My health.
  weight: { file: () => record({ weight: false, sex: undefined }), open: view => q(view, '#weightKg'), text: '82', saved: active('weight'), expected: () => [[82, today()]] },
  PSA: { open: sheet(/prostate/i, '#psa-input'), text: '4.2', saved: active('psa'), expected: () => [[4.2, today()]] },
  'PSA date, after its value': {
    open: view => { type(sheet(/prostate/i, '#psa-input')(view), '4.2'); return q(view, '.psa-inline-row input[type="date"]'); },
    text: '2026-03-20', saved: active('psa'), expected: [[4.2, '2026-03-20']],
  },
  'height in cm': { open: about('#heightCm'), text: '171', saved: profile('heightCm'), expected: 171 },
  'height, feet': { file: () => record({ unitSystem: 'conventional' }), open: about('#heightFeet'), text: '6', saved: profile('heightCm'), expected: expect.closeTo(208.28, 1) },
  'height, inches': { file: () => record({ unitSystem: 'conventional' }), open: about('#heightInches'), text: '8', saved: profile('heightCm'), expected: expect.closeTo(172.72, 1) },
  'birth month': { open: about('#birthMonth'), text: '7', saved: profile('birthMonth'), expected: 7 },
  'birth year': { open: about('#birthYear'), text: '1961', saved: profile('birthYear'), expected: 1961 },
  // The boxes that hold their own text.
  'pack-years': { open: sheet(/lung/i, '#lung-pack-years'), text: '25', saved: () => inCloud().screenings.lungPackYears, expected: 25 },
  'supplement dose': { open: view => q(view, '.supplement-dose'), text: '30', saved: () => inCloud().supplements.find(s => s.supplementKey === 'custom_test')!.doseValue, expected: 30 },
  'supplement search': { open: view => { fireEvent.click(view.container.querySelector('.supplement-add button')!); return q(view, '.supplement-add input'); }, text: 'magn' },
  'blood test cell': { open: cell('LDL cholesterol'), text: '3.4' },
  'weight cell': { open: cell('Weight'), text: '71' },
  'systolic cell': { open: cell('Blood pressure'), text: '121' },
  'diastolic cell': { open: cell('Blood pressure', 'input[placeholder="dia"]'), text: '79' },
  'added test, name': { open: addTest('Test name'), text: 'Test A' },
  'added test, result': { open: addTest('Result'), text: '3.4' },
  'added test, unit': { open: addTest('Unit'), text: 'mmol/L' },
  'added test, day': { open: addTest('Day of the test'), text: '2026-03-20' },
  'value page, day': { open: valuePage('LDL cholesterol', 0), text: '2026-03-20' },
  'value page, value': { open: valuePage('LDL cholesterol', 1), text: '3.4' },
};

it.each(Object.entries(BOXES))('US-34 AC3b: %s', async (_name, { file = record, open, text, saved, expected }) => {
  const view = await page(file());
  const box = await open(view);
  act(() => box.focus());
  type(box, text);
  act(() => box.focus()); // feet and systolic move on by themselves; the person goes back
  const now = () => ({ same: document.activeElement === box && box.isConnected, text: box.value });
  expect(now()).toEqual({ same: true, text });

  await otherDevice();
  await wait(1500); // an answer still to save holds the change until its save lands
  expect(view.container.textContent).toContain(OTHER);
  expect(now()).toEqual({ same: true, text });

  act(() => box.blur());
  await wait(1500);
  await act(async () => { await flushRoadmapStore(); });
  if (saved) expect(saved()).toEqual(typeof expected === 'function' ? expected() : expected);
  expect(inCloud().supplements.map(s => s.supplementName)).toContain(OTHER);
});

const leave = async (box: Box) => { act(() => box.blur()); await wait(1500); await act(async () => { await flushRoadmapStore(); }); };

it('US-34 AC3b, US-06 AC15: the other device saved a PSA for the same day: the row says what the typed one replaces, and leaving it corrects that row', async () => {
  const view = await page(record());
  const box = await BOXES.PSA.open(view);
  act(() => box.focus());
  type(box, '4.2');
  const other = createMeasurement({ id: 'psa-other', metricType: 'psa', value: 3.8, recordedAt: today(), createdAt: new Date().toISOString() });
  await otherDevice(file => ({ ...file, measurements: [...file.measurements, other] }));
  await wait(500);
  expect(view.container.querySelector('dialog')!.textContent).toContain('Replaces 3.8 ng/mL');
  await leave(box);
  expect(active('psa')()).toEqual([[4.2, today()]]);
  expect(toOldShape(inCloud()).measurements.find(m => m.id === 'psa-other')!.status).toBe('entered-in-error');
});

it('US-34 AC3b, US-11 AC6: control, an erase on the other device clears what is being typed', async () => {
  const view = await page(record({ weight: false, sex: undefined }));
  const box = q(view, '#weightKg');
  act(() => box.focus());
  type(box, '82');
  const erasedAt = new Date().toISOString();
  await otherDevice(file => {
    const empty = stampProfile(createEmptyFile({ deviceId: 'other', now: erasedAt }), { heightCm: 178, unitSystem: 'si' }, erasedAt);
    return { ...empty, meta: { ...empty.meta, eraseEpoch: (file.meta.eraseEpoch ?? 0) + 1, erasedAt } };
  });
  await wait(500);
  await leave(q(view, '#weightKg'));
  expect(active('weight')()).toEqual([]);
});

it('US-34 AC3b, US-11 AC6: control, an erase on the other device clears the PSA being typed', async () => {
  const view = await page(record());
  const box = await BOXES.PSA.open(view);
  act(() => box.focus());
  type(box, '4.2');
  await otherDevice(file => ({ ...record(), meta: { ...file.meta, eraseEpoch: (file.meta.eraseEpoch ?? 0) + 1, erasedAt: new Date().toISOString() } }));
  await wait(500);
  const again = q(view, '#psa-input') ?? await BOXES.PSA.open(view);
  expect(again.value).toBe('');
  act(() => again.focus());
  await leave(again);
  expect(active('psa')()).toEqual([]);
});
