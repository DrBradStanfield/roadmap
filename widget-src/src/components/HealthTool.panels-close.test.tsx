// @vitest-environment jsdom
/** US-21 AC30, US-04 AC5f: "Add a blood test" and the panel that moves a test close when an erase is shown, and only then.
 *  The real page and store over a shared in-memory cloud. Synthetic record. */
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { act, fireEvent, render, waitFor, within, type RenderResult } from '@testing-library/react';
import { ROADMAP_FILE_NAME } from '@roadmap/health-core/adapter';
import { MemoryAdapter, MemoryCloud } from '@roadmap/health-core/memory-adapter';
import { rowRootIds } from '@roadmap/health-core/merge';
import { createEmptyFile, createMeasurement, type RoadmapFile } from '@roadmap/health-core/roadmap-file';
import { stampProfile, upsertSupplement } from '@roadmap/health-core/state-edits';
import { BACKEND_KEY } from '../lib/browser-keys';
import { flushRoadmapStore, getEraseIdentity, getShownErase, initRoadmapStore } from '../lib/roadmap-data';
import { RoadmapStore } from '../storage/roadmap-store';
import { showTables, stopLiveRefresh, trackLiveRefresh, useHealthToolLifecycle, wait } from '../testing/health-tool-harness';
import { answerErase } from '../testing/erase-dialog';
import { deleteButton } from '../testing/settings';

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn(), captureMessage: vi.fn() } }));
vi.mock('../lib/server-api', async original => ({ ...await original<typeof import('../lib/server-api')>(), trackProductEvent: vi.fn() }));
vi.mock('../lib/chat-api', () => ({ getChatGate: () => null, listConversations: async () => null }));
vi.mock('./ChatEmbed', () => ({ ChatEmbed: () => null }));
vi.mock('./UploadModal', () => ({ UploadModal: () => null }));
import { HealthTool } from './HealthTool';

useHealthToolLifecycle({ fakeTimers: true });
beforeEach(() => {
  vi.setSystemTime(new Date('2026-10-21T02:00:00.000Z'));
  trackLiveRefresh();
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('Synthetic test: no network'); }));
  vi.stubGlobal('alert', vi.fn());
});
afterEach(stopLiveRefresh);

const T0 = '2026-09-20T00:00:00.000Z';
const [FROM, TO, DAY] = ['2026-09-01', '2026-08-01', '2026-10-20'];
const PROFILE = { sex: 'male', heightCm: 178, birthYear: 1960, birthMonth: 1, unitSystem: 'si' } as const;
type Change = (file: RoadmapFile) => RoadmapFile;

/** A weight, LDL on two days, and ferritin 50 on `DAY`. `ids` names the rows of one record apart from another's. */
function rows(file: RoadmapFile, ids: string, at: string, tests = true): RoadmapFile {
  const value = (metricType: string, v: number, recordedAt: string) => createMeasurement({ id: `${ids}-${metricType}-${recordedAt}`, metricType, value: v, recordedAt, createdAt: at });
  file.measurements.push(value('weight', 70, FROM));
  if (!tests) return file;
  file.measurements.push(value('ldl', 3, FROM), value('ldl', 3.4, TO));
  file.labValues.push({ id: `${ids}-ferritin`, metricName: 'ferritin', value: 50, unit: 'µg/L', referenceLow: null, referenceHigh: null,
    recordedAt: DAY, createdAt: at, source: 'manual', status: 'active', correctsId: null });
  return file;
}
const record = () => rows(stampProfile(createEmptyFile({ deviceId: 'other', now: T0 }), PROFILE, T0), 'first', T0);

let cloud: MemoryCloud;
const inCloud = () => JSON.parse(cloud.files.get(ROADMAP_FILE_NAME)!.json) as RoadmapFile;
async function otherDevice(change: Change = file => file) {
  await wait(6000); // past the five-second pause between reads
  cloud.files.set(ROADMAP_FILE_NAME, { json: JSON.stringify(change(inCloud())), version: cloud.files.get(ROADMAP_FILE_NAME)!.version + 1 });
  act(() => { window.dispatchEvent(new Event('focus')); });
  await wait(1500);
}
const erased = (then: (file: RoadmapFile, at: string) => RoadmapFile): Change => prior => {
  const at = new Date().toISOString();
  const next = createEmptyFile({ deviceId: 'other', now: at });
  const epoch = (prior.meta.eraseEpoch ?? 0) + 1;
  Object.assign(next.meta, { eraseEpoch: epoch, erasedAt: at });
  next.erasedRows = { fromEpoch: epoch, ids: [...new Set(rowRootIds(prior))].sort() };
  return then(next, new Date(Date.now() + 1).toISOString());
};
const again = (tests: boolean) => (file: RoadmapFile, at: string) => rows(stampProfile(file, PROFILE, at), 'second', at, tests);

async function page() {
  localStorage.setItem(BACKEND_KEY, 'memory'); // the page's own erase runs only on the chosen record
  cloud = new MemoryCloud();
  cloud.files.set(ROADMAP_FILE_NAME, { json: JSON.stringify(record()), version: 1 });
  await initRoadmapStore(new MemoryAdapter(cloud));
  const view = render(<HealthTool />);
  await waitFor(() => expect(view.container.querySelector('.mh-sections')).not.toBeNull());
  showTables(view.container);
  await wait(100);
  return view;
}

const table = (view: RenderResult) => within(view.container.querySelector<HTMLElement>('.md-table')!);
const form = (view: RenderResult) => view.container.querySelector<HTMLElement>('.alr-add-form');
const panel = (view: RenderResult) => view.container.querySelector<HTMLElement>('.bt-move-panel');
const press = async (el: HTMLElement) => { act(() => el.focus()); fireEvent.click(el); await wait(50); };

function openForm(view: RenderResult, day: string) {
  fireEvent.click(table(view).getByRole('button', { name: '+ Add a blood test' }));
  const box = within(form(view)!);
  fireEvent.change(box.getByLabelText('Blood test'), { target: { value: 'ferritin' } });
  fireEvent.change(box.getByLabelText('Day of the test'), { target: { value: day } });
  fireEvent.change(box.getByLabelText('Result'), { target: { value: '80' } });
  act(() => box.getByLabelText('Result').focus());
}
async function openMove(view: RenderResult) {
  const header = [...view.container.querySelectorAll('.bt-timeline .bt-cell-movable')].find(b => b.querySelector('input')!.value === FROM)!;
  fireEvent.change(header.querySelector('input')!, { target: { value: TO } });
  await wait(50);
  fireEvent.click(within(panel(view)!).getAllByRole('radio')[1]);
}
const moveButton = (view: RenderResult) => within(panel(view)!).getByRole('button', { name: 'Move' });

const PANELS: Record<string, { at: typeof form; open: (view: RenderResult) => Promise<void> }> = {
  'the add form, a value typed': { at: form, open: async view => openForm(view, '2026-10-19') },
  'the add form, its Replace question shown': {
    at: form,
    open: async view => {
      openForm(view, DAY);
      fireEvent.click(within(form(view)!).getByRole('button', { name: 'Save' }));
      await wait(50);
      expect(within(form(view)!).getByRole('button', { name: /^Replace 50/ })).toBeTruthy();
      expect(within(form(view)!).getByRole('alert')).toBeTruthy();
    },
  },
  'the move panel, answered, its error shown': {
    at: panel,
    open: async view => {
      await openMove(view);
      vi.spyOn(RoadmapStore.prototype, 'moveBloodTest').mockReturnValueOnce({ status: 'error' });
      await press(moveButton(view));
      expect(within(panel(view)!).getByRole('alert')).toBeTruthy();
    },
  },
};

const CONTROLS: Record<string, (view: RenderResult) => Promise<void>> = {
  'an ordinary re-read': () => otherDevice(),
  'another row changed on another device': () => otherDevice(file => upsertSupplement(file, { supplementKey: 'custom_x', supplementName: 'From the other device', doseValue: 1, doseUnit: 'mg', status: 'active' }, new Date().toISOString()).file),
  'the same test changed on another device': () => otherDevice(file => {
    for (const row of [...file.labValues, ...file.measurements]) {
      if (row.id === 'first-ferritin') row.value = 60;
      if (row.id.startsWith(`first-ldl-${FROM}`)) row.value = 3.1;
    }
    return file;
  }),
  'a units switch': async view => {
    const ldl = () => [...view.container.querySelectorAll('.bt-timeline .bt-row')].find(r => r.querySelector('.bt-name-label')?.textContent === 'LDL cholesterol')!;
    const before = ldl().textContent;
    fireEvent.click([...ldl().querySelectorAll('button')].find(b => b.textContent?.includes('mmol/L'))!);
    await wait(1500);
    expect(ldl().textContent).not.toBe(before);
  },
};

describe.each(Object.entries(PANELS))('%s', (_panel, { at, open }) => {
  it.each(Object.entries(CONTROLS))('control: %s leaves it open, with what was typed, chosen and said, and the focus', async (_name, happens) => {
    const view = await page();
    await open(view);
    const [shown, focus] = [at(view)!, document.activeElement];
    const now = () => ({
      boxes: [...shown.querySelectorAll<HTMLInputElement>('input, select')].map(b => (b.type === 'radio' ? b.checked : b.value)),
      said: [...shown.querySelectorAll('[role="alert"], button')].map(el => el.textContent),
    });
    const before = now();
    await happens(view);
    expect([at(view) === shown, document.activeElement === focus, now()]).toEqual([true, true, before]);
  });

  const ERASES: Record<string, (view: RenderResult) => Promise<void>> = {
    'here, then a new record': async view => {
      answerErase(deleteButton(view.container), 'Delete');
      await wait(1500);
      await otherDevice(file => again(true)(file, new Date().toISOString()));
      showTables(view.container);
    },
    'elsewhere, then a new record': async view => {
      await otherDevice(erased(file => file));
      await otherDevice(file => again(true)(file, new Date().toISOString()));
      showTables(view.container);
    },
    'elsewhere, with new rows in the same read': () => otherDevice(erased(again(false))),
    'elsewhere, with the same tests on the same days': () => otherDevice(erased(again(true))),
  };
  it.each(Object.entries(ERASES))('an erase %s closes it, and nothing typed is left or saved', async (_name, happens) => {
    const view = await page();
    await open(view);
    const before = getShownErase();
    await happens(view);
    expect([getShownErase() !== before, getShownErase() === getEraseIdentity()]).toEqual([true, true]);
    expect(view.container.querySelector('.mh-sections')).not.toBeNull();
    expect(at(view)).toBeNull();
    await act(async () => { await flushRoadmapStore(); });
    expect(inCloud().labValues.filter(r => r.value === 80)).toEqual([]);
    fireEvent.click(table(view).getByRole('button', { name: '+ Add a blood test' }));
    expect(within(form(view)!).getByLabelText<HTMLInputElement>('Result').value).toBe('');
  });
});

it('an erase after a move that is done leaves the focus on the page', async () => {
  const view = await page();
  await openMove(view);
  await press(moveButton(view));
  await wait(1500);
  expect(panel(view)).toBeNull();
  act(() => (document.activeElement as HTMLElement).blur());
  expect(document.activeElement).toBe(document.body);
  await otherDevice(erased(again(true)));
  expect([...view.container.querySelectorAll<HTMLInputElement>('.bt-timeline .bt-cell-movable input')].map(i => i.value)).toContain(FROM);
  expect(document.activeElement).toBe(document.body);
});

describe('a save under way as another device\'s erase is shown', () => {
  /** The store's own write, held until the erase is on screen, then asked for real. */
  function hold(name: 'addLabValue' | 'correctValue' | 'moveBloodTest') {
    const real = RoadmapStore.prototype[name] as (...args: unknown[]) => unknown;
    const answers: unknown[] = [];
    let go!: () => void;
    const gate = new Promise<void>(done => { go = done; });
    (vi.spyOn(RoadmapStore.prototype, name) as unknown as Mock).mockImplementationOnce(function (this: RoadmapStore, ...args: unknown[]) {
      return gate.then(() => { const answer = real.apply(this, args); answers.push(answer); return answer; });
    });
    return { answers, release: async () => { await act(async () => { go(); await gate; }); await wait(1500); } };
  }
  it.each([
    ['addLabValue', 'the add form, a value typed', (view: RenderResult) => within(form(view)!).getByRole('button', { name: 'Save' }), null],
    ['correctValue', 'the add form, its Replace question shown', (view: RenderResult) => within(form(view)!).getByRole('button', { name: /^Replace/ }), 'erased'],
    ['moveBloodTest', 'the move panel, answered, its error shown', moveButton, { status: 'error' }],
  ] as const)('%s: the panel closes at once, and the late write is refused', async (write, name, button, refusal) => {
    const view = await page();
    const { at, open } = PANELS[name];
    await open(view);
    const held = hold(write);
    await press(button(view));
    await otherDevice(erased(again(true)));
    const atErase = at(view);
    await held.release();
    await act(async () => { await flushRoadmapStore(); });
    expect(held.answers).toEqual([refusal]);
    const active = [...inCloud().labValues, ...inCloud().measurements].filter(r => r.status === 'active' && r.id.startsWith('second-'));
    expect(active.map(r => r.value).sort()).toEqual([3, 3.4, 50, 70]);
    expect(inCloud().labValues.length + inCloud().measurements.length).toBe(4);
    expect([atErase, at(view)]).toEqual([null, null]);
  });
});
