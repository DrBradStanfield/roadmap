// @vitest-environment jsdom
/** US-34 AC3 on the page: another device's change makes a screening answer stop or start counting while a person types.
 *  The real page and store over a shared in-memory cloud, read by the 60-second poll. Synthetic record. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ROADMAP_FILE_NAME } from '@roadmap/health-core/adapter';
import { MemoryAdapter, MemoryCloud } from '@roadmap/health-core/memory-adapter';
import { saveRecordScreening } from '@roadmap/health-core/record-writes';
import { createEmptyFile, createMeasurement, type RoadmapFile } from '@roadmap/health-core/roadmap-file';
import { stampProfile, upsertSupplement } from '@roadmap/health-core/state-edits';
import { SyncManager } from '@roadmap/health-core/sync-manager';
import { flushRoadmapStore, initRoadmapStore } from '../lib/roadmap-data';
import { MIRROR_KEY } from '../lib/storage';
import { REMOTE_CHANGED_EVENT } from '../storage/roadmap-store';
import { openAboutYou, showTables, stopLiveRefresh, trackLiveRefresh, useHealthToolLifecycle, wait } from '../testing/health-tool-harness';

vi.mock('../lib/build-flags', () => ({ LOCAL_FIRST: true, SHOPIFY_SURFACE: true }));
vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn(), captureMessage: vi.fn() } }));
vi.mock('../lib/server-api', async original => ({ ...await original<typeof import('../lib/server-api')>(), trackProductEvent: vi.fn() }));
vi.mock('../lib/chat-api', () => ({ getChatGate: () => null, listConversations: async () => ({ conversations: [] }), loadConversation: async () => [], sendMessage: vi.fn(), deleteConversation: vi.fn() }));
vi.mock('./ChatEmbed', () => ({ ChatEmbed: () => null }));
vi.mock('./UploadModal', () => ({ UploadModal: () => null }));
import { HealthTool } from './HealthTool';

useHealthToolLifecycle({ fakeTimers: true });
beforeEach(() => {
  trackLiveRefresh();
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('Synthetic test: no network'); }));
});
afterEach(stopLiveRefresh);

const ASKS = 'Add what happened after your mammogram';
const POLL = 61_000;
const at = (minute: number) => new Date(Date.UTC(2026, 8, 20, 0, minute)).toISOString();
const say = (file: RoadmapFile, minute: number, key: string, value: string) => saveRecordScreening(file, key, value, at(minute));

function record(): RoadmapFile {
  const empty = createEmptyFile({ deviceId: 'other', now: at(0) });
  const person = stampProfile(empty, { sex: 'female', heightCm: 165, birthYear: 1960, birthMonth: 1, unitSystem: 'si' }, at(0));
  person.measurements.push(...([['weight', 70], ['ldl', 3]] as const).map(([metricType, value]) =>
    createMeasurement({ id: metricType, metricType, value, recordedAt: '2026-09-01', createdAt: at(0) })));
  const { file } = upsertSupplement(person, { supplementKey: 'custom_test', supplementName: 'Test supplement', doseValue: 25, doseUnit: 'mg', status: 'active' }, at(0));
  return [['breast_frequency', 'annual'], ['breast_last_date', '2026-01'], ['breast_result', 'abnormal'], ['breast_followup_status', 'scheduled']]
    .reduce((f, [key, value], i) => say(f, i + 1, key, value), file);
}
// Every stored answer ends as it was: only whether the follow-up counts changes.
const stops = (file: RoadmapFile) => say(say(file, 10, 'breast_last_date', '2026-08'), 11, 'breast_last_date', '2026-01');
const starts = (file: RoadmapFile) => say(say(file, 20, 'breast_followup_status', 'not_organized'), 21, 'breast_followup_status', 'scheduled');

let cloud: MemoryCloud;
const inCloud = () => JSON.parse(cloud.files.get(ROADMAP_FILE_NAME)!.json) as RoadmapFile;
function otherDevice(change: (file: RoadmapFile) => RoadmapFile) {
  const held = cloud.files.get(ROADMAP_FILE_NAME)!;
  cloud.files.set(ROADMAP_FILE_NAME, { json: JSON.stringify(change(inCloud())), version: held.version + 1 });
}

async function page() {
  cloud = new MemoryCloud();
  cloud.files.set(ROADMAP_FILE_NAME, { json: JSON.stringify(record()), version: 1 });
  await initRoadmapStore(new MemoryAdapter(cloud));
  const first = render(<HealthTool />); // the vitals show as a table from the second visit
  await waitFor(() => expect(first.container.querySelector('.mh-sections')).not.toBeNull());
  first.unmount();
  const view = render(<HealthTool />);
  await waitFor(() => expect(view.container.querySelector('.mh-sections')).not.toBeNull());
  await wait(3100);
  expect(view.container.textContent).not.toContain(ASKS);
  return view.container;
}

/** What each part of the app writes or announces from here on. */
function watch() {
  const write = vi.spyOn(MemoryAdapter.prototype, 'write'), save = vi.spyOn(SyncManager.prototype, 'save');
  const setItem = Storage.prototype.setItem, changed = new Set<string>();
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
    if (this.getItem(key) !== value) changed.add(key);
    setItem.call(this, key, value);
  });
  const read = vi.spyOn(MemoryAdapter.prototype, 'read');
  const told = vi.fn();
  window.addEventListener(REMOTE_CHANGED_EVENT, told);
  const seen = () => ({ cloud: write.mock.calls.length, saves: save.mock.calls.length, device: [...changed], told: told.mock.calls.length });
  return { seen, changed, reads: () => read.mock.calls.length, stop: () => window.removeEventListener(REMOTE_CHANGED_EVENT, told) };
}

type Box = HTMLInputElement | HTMLTextAreaElement;
const rowOf = (root: Element, label: string) => [...root.querySelectorAll('.bt-row')].find(r => r.querySelector('.bt-name-label')?.textContent === label)!;
const draftCell = (root: HTMLElement, label: string) => { showTables(root); return rowOf(root, label).querySelector<HTMLInputElement>('.bt-cell-draft input')!; };
// A height out of range leaves the page without a plan, so its row is read with the height finished.
const BOXES: Array<[name: string, open: (root: HTMLElement) => Box | Promise<Box>, text: string, finished?: string]> = [
  ['a new blood test value', root => draftCell(root, 'LDL cholesterol'), '3.'],
  ['a correction of a saved blood test value', root => {
    showTables(root);
    fireEvent.click(rowOf(root, 'LDL cholesterol').querySelector('.bt-cell-clickable')!);
    return rowOf(root, 'LDL cholesterol').querySelector<HTMLInputElement>('.bt-cell-correcting input')!;
  }, '4.'],
  ['a new weight', root => draftCell(root, 'Weight'), '7'],
  ['a height', async root => {
    openAboutYou(root);
    await wait(500); // each row takes the focus as it opens
    return root.querySelector<HTMLInputElement>('#heightCm')!;
  }, '16', '165'],
  ['a supplement dose', root => root.querySelector<HTMLInputElement>('.supplement-dose')!, '10'],
  ['a supplement dose not yet a number', root => root.querySelector<HTMLInputElement>('.supplement-dose')!, '2.5.'],
  ['the chat box', async () => {
    await act(async () => { fireEvent.click(document.querySelector('button.chat-fab')!); });
    return screen.getByPlaceholderText<HTMLTextAreaElement>('Ask a question');
  }, 'What does my LD'],
];

describe('US-34 AC3: an answer stops and starts counting on another device', () => {
  it.each(BOXES)('while %s is being typed: the page shows it, the box keeps its text, focus and cursor, and the record is not written', async (name, open, text, finished) => {
    // The floating chat is the chat on a desktop under 1200px.
    if (name === 'the chat box') vi.stubGlobal('matchMedia', (q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} }));
    const root = await page();
    const box = await open(root);
    act(() => box.focus());
    fireEvent.change(box, { target: { value: text } });
    await wait(2000); // the person's own save, where the box has one
    await act(async () => { await flushRoadmapStore(); });
    const caret = box.type === 'number' ? null : text.length - 1;
    if (caret !== null) box.setSelectionRange(caret, caret);
    const now = () => ({ same: document.activeElement === box && box.isConnected, text: box.value, caret: box.selectionStart });
    expect(now()).toEqual({ same: true, text, caret });
    const type = (value: string) => { fireEvent.change(box, { target: { value } }); if (caret !== null) box.setSelectionRange(caret, caret); };
    const asks = () => {
      if (finished) type(finished);
      const shown = root.textContent!.includes(ASKS);
      if (finished) type(text);
      return shown;
    };
    expect(asks()).toBe(false);
    const { seen, stop } = watch();

    otherDevice(stops);
    await wait(POLL);
    expect(now()).toEqual({ same: true, text, caret });
    expect(asks()).toBe(true);
    otherDevice(starts);
    await wait(POLL);
    expect(now()).toEqual({ same: true, text, caret });
    expect(asks()).toBe(false);
    expect(seen()).toMatchObject({ cloud: 0, saves: 0, told: 2 });
    expect(seen().device.filter(key => key !== MIRROR_KEY)).toEqual([]);
    stop();
  });

  it('one change redraws the page once: ten minutes of polls after it announce, save and write nothing', async () => {
    const root = await page();
    const { seen, changed, reads, stop } = watch();
    otherDevice(stops);
    await wait(POLL);
    expect(root.textContent).toContain(ASKS);
    const after = cloud.files.get(ROADMAP_FILE_NAME);
    changed.clear();
    const before = reads();
    await wait(600_000);
    expect(seen()).toEqual({ cloud: 0, saves: 0, device: [], told: 1 });
    expect(reads() - before).toBeLessThanOrEqual(10);
    expect(cloud.files.get(ROADMAP_FILE_NAME)).toBe(after);
    stop();
  });
});
