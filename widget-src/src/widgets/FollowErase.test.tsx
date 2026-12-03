// @vitest-environment jsdom
/**
 * US-75 AC8, the widgets page and a newer erase: another device's erase reaches this page only by a re-read (the
 * live refresh, or the flush inside a save). The page then marks it shown and starts every widget over, so nothing
 * typed under the old erase stays on screen or lands in the erased record. Synthetic values only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryAdapter, MemoryCloud } from '@roadmap/health-core/memory-adapter';
import { ROADMAP_FILE_NAME } from '@roadmap/health-core/adapter';
import { migrateFile } from '@roadmap/health-core/migrate';
import { rowRootIds } from '@roadmap/health-core/merge';
import { CURRENT_SCHEMA_VERSION, type RoadmapFile } from '@roadmap/health-core/roadmap-file';
import { RoadmapStore } from '../storage/roadmap-store';
import * as data from '../lib/roadmap-data';
import { BloodPressureWidget } from './BloodPressure';
import { WaistToHeightWidget } from './WaistToHeight';
import { REMOTE_CHANGED_EVENT } from '../storage/roadmap-store';
import { useEffect } from 'react';
import { FollowErase, useTreeErase } from './FollowErase';

/** While `gate` is set, the widgets' wait for the store's flush is held: a save stays in flight, the next one queued. */
const flush = vi.hoisted(() => ({ gate: null as null | Promise<void> }));
vi.mock('../lib/roadmap-data', async (importOriginal) => {
  const real = await importOriginal<typeof import('../lib/roadmap-data')>();
  return { ...real, flushRoadmapStore: async () => { if (flush.gate) await flush.gate; return real.flushRoadmapStore(); } };
});
vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../lib/server-api', async (importOriginal) => ({
  ...await importOriginal<typeof import('../lib/server-api')>(),
  trackProductEvent: vi.fn(),
}));

let cloud: MemoryCloud;
let store: RoadmapStore;
const persisted = (): RoadmapFile => JSON.parse(cloud.files.get(ROADMAP_FILE_NAME)!.json);
const active = (metric: string) => persisted().measurements.filter((m) => m.metricType === metric && m.status === 'active').map((m) => m.value);
const reading = (n: 1 | 2) => within(screen.getByRole('group', { name: new RegExp(`^Reading ${n}`) }));
const bpBox = (n: 1 | 2, half: 'top' | 'bottom') => reading(n).getByLabelText(half === 'top' ? /^Systolic/ : /^Diastolic/) as HTMLInputElement;
const enterPair = (n: 1 | 2, sys: string, dia: string) => {
  fireEvent.change(bpBox(n, 'top'), { target: { value: sys } });
  fireEvent.change(bpBox(n, 'bottom'), { target: { value: dia } });
};
const pause = (ms: number) => act(() => new Promise((r) => setTimeout(r, ms)));
/** Leave the readings, as a tap elsewhere does (useSaveOnLeave), and let the save land. */
const leave = async () => {
  fireEvent.pointerDown(bpBox(1, 'top'));
  fireEvent.pointerDown(document.body);
  fireEvent.pointerUp(document.body);
  fireEvent.focusIn(document.body);
  await pause(20);
};

/** Another device erases the record in the cloud, as its deleteUserData writes it. This page has not heard yet. */
async function anotherDeviceErases() {
  await act(() => data.flushRoadmapStore());
  const adapter = new MemoryAdapter(cloud);
  const { body, version } = await adapter.read(ROADMAP_FILE_NAME);
  const now = new Date(Date.now() + 1000).toISOString();
  const prior = migrateFile(body, { deviceId: 'other-device', now });
  const erased = migrateFile(null, { deviceId: 'other-device', now });
  const epoch = (prior.meta.eraseEpoch ?? 0) + 1;
  erased.schemaVersion = CURRENT_SCHEMA_VERSION;
  erased.erasedRows = { fromEpoch: epoch, ids: [...new Set(rowRootIds(prior))].sort() };
  erased.meta.eraseEpoch = epoch;
  erased.meta.erasedAt = now;
  await adapter.write(ROADMAP_FILE_NAME, erased, version);
}
/** The page has not heard a re-read's news yet: the announcement reaches no widget (removed in afterEach). */
const stop = (event: Event) => event.stopImmediatePropagation();
const unheard = () => window.addEventListener(REMOTE_CHANGED_EVENT, stop, true);
/** The live refresh's re-read (RoadmapStore.startLiveRefresh's `reread`), as it runs on the page. */
const reread = async () => { await act(async () => { await store.refreshFromRemote(); }); await pause(0); };

beforeEach(async () => {
  flush.gate = null;
  vi.spyOn(RoadmapStore.prototype, 'startLiveRefresh').mockImplementation(function (this: RoadmapStore) { store = this; return () => {}; });
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('no HTTP')));
  localStorage.clear();
  localStorage.setItem('health_roadmap_backend', 'memory');
  localStorage.setItem('health_roadmap_unit_system', 'si');
  cloud = new MemoryCloud();
  await data.initRoadmapStore(new MemoryAdapter(cloud));
  await data.addMeasurement('weight', 70, undefined, data.getShownErase()); // the record has something to erase
});
afterEach(async () => {
  window.removeEventListener(REMOTE_CHANGED_EVENT, stop, true);
  cleanup();
  vi.restoreAllMocks();
  await data.flushRoadmapStore();
  vi.unstubAllGlobals();
});

describe('US-75 AC8: the widgets page follows a newer erase by starting over', () => {
  it('a re-read brings an erase: the readings on screen go; one typed afterwards is kept and the next step follows', async () => {
    const navigate = vi.fn();
    render(<BloodPressureWidget nextUrl="/next" navigate={navigate} />);
    enterPair(1, '128', '82');
    const before = data.getEraseIdentity();
    await anotherDeviceErases();
    await reread();
    expect(data.getEraseIdentity()).not.toBe(before);
    expect(data.getShownErase()).toBe(data.getEraseIdentity());
    expect([bpBox(1, 'top').value, bpBox(1, 'bottom').value]).toEqual(['', '']);
    enterPair(1, '130', '84');
    fireEvent.click(screen.getByRole('link'));
    await pause(20);
    expect(active('systolic_bp')).toEqual([130]);
    expect(navigate).toHaveBeenCalledWith('/next');
  });

  it('a reading typed before an erase never lands in the erased record, a second reading typed after it included', async () => {
    render(<BloodPressureWidget />);
    enterPair(1, '128', '82');
    await anotherDeviceErases();
    await reread();
    enterPair(2, '140', '90');
    await leave();
    expect(active('systolic_bp')).toEqual([140]);
    expect(active('diastolic_bp')).toEqual([90]);
  });

  it('a save asked after the store took the erase in, before the page shows it, writes nothing', async () => {
    unheard(); // the store re-reads, and the page has not yet heard: the tree still shows the old erase
    render(<BloodPressureWidget />);
    enterPair(1, '128', '82');
    await anotherDeviceErases();
    await reread();
    expect(data.getShownErase()).not.toBe(data.getEraseIdentity());
    await leave();
    expect(active('systolic_bp')).toEqual([]);
  });

  it('the waist widget on the same page starts over too: its typed values go', async () => {
    render(<>
      <WaistToHeightWidget />
      <BloodPressureWidget />
    </>);
    const waist = screen.getByLabelText(/^Waist/, { selector: 'input' }) as HTMLInputElement;
    fireEvent.input(waist, { target: { value: '88' } });
    enterPair(1, '128', '82');
    await anotherDeviceErases();
    await reread();
    expect((screen.getByLabelText(/^Waist/, { selector: 'input' }) as HTMLInputElement).value).toBe('');
    expect(bpBox(1, 'top').value).toBe('');
  });

  it('a waist save asked under the old erase, still queued when the page follows a newer one, writes nothing', async () => {
    render(<WaistToHeightWidget />);
    const box = (label: RegExp) => screen.getByLabelText(label, { selector: 'input' }) as HTMLInputElement;
    const enter = () => fireEvent.keyDown(box(/^Waist/), { key: 'Enter' });
    fireEvent.input(box(/^Height/), { target: { value: '178' } });
    await anotherDeviceErases(); // in the cloud; this page has not heard
    let release!: () => void;
    flush.gate = new Promise<void>((r) => { release = r; });
    fireEvent.input(box(/^Waist/), { target: { value: '88' } });
    enter(); // the first save: in flight, waiting on its flush
    await pause(20);
    fireEvent.input(box(/^Waist/), { target: { value: '91' } });
    enter(); // the second: asked under the old erase, queued behind the first
    await pause(20);
    const before = data.getEraseIdentity();
    await pause(1500); // the store's own write of the first save merges with the cloud, bringing the erase in
    await reread();
    expect(data.getEraseIdentity()).not.toBe(before);
    expect(data.getShownErase()).toBe(data.getEraseIdentity()); // the page now follows the newer erase
    flush.gate = null;
    release();
    await pause(50);
    await act(() => data.flushRoadmapStore());
    expect(active('waist')).not.toContain(91);
  });

  it('a save\'s erase is read only under FollowErase: outside it, the tree throws rather than read the page\'s mark', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const Reads = () => <>{useTreeErase()}</>;
    expect(() => render(<Reads />)).toThrow('useTreeErase outside FollowErase');
  });
});

// US-75 AC9 (lead H423): the page follows a newer erase once, and every block moves with it. Each block is its own
// React root (standalone/widgets.tsx); here each render is a root of its own too.
describe('US-75 AC9: one erase follow for the whole page', () => {
  it('two roots: when the second follows an erase as it mounts, the first starts over with it, each once', async () => {
    unheard(); // the first root never hears the re-read's news itself
    const mounts = vi.fn();
    const Counted = () => { const erase = useTreeErase(); useEffect(() => { mounts(erase); }, [erase]); return null; };
    render(<FollowErase><Counted /></FollowErase>);
    render(<WaistToHeightWidget />);
    const height = () => screen.getByLabelText(/^Height/, { selector: 'input' }) as HTMLInputElement;
    fireEvent.input(height(), { target: { value: '178' } });
    await anotherDeviceErases();
    await reread();
    render(<BloodPressureWidget />); // a third root: it follows the erase as it mounts
    await pause(0);
    expect(data.getShownErase()).toBe(data.getEraseIdentity());
    expect(height().value).toBe(''); // the waist block started over too
    expect(mounts.mock.calls.map(([erase]) => erase === data.getEraseIdentity())).toEqual([false, true]); // once
    await pause(600); // the height's 500 ms timer, armed before the erase, went with its tree
    await act(() => data.flushRoadmapStore());
    expect(persisted().profile.heightCm).toBeUndefined();
  });

  it('three roots share one listener, added with the first and removed with the last, and the page starts fresh after', () => {
    const added = vi.spyOn(window, 'addEventListener');
    const removed = vi.spyOn(window, 'removeEventListener');
    const ours = (spy: typeof added) => spy.mock.calls.filter(([type]) => type === REMOTE_CHANGED_EVENT).length;
    render(<WaistToHeightWidget />);
    render(<BloodPressureWidget />);
    render(<BloodPressureWidget />);
    cleanup();
    expect([ours(added), ours(removed)]).toEqual([1, 1]);
    // Cleared with the last block: the next block starts from the store's mark, not the page's last erase.
    data.markEraseShown('an-older-erase');
    const seen = vi.fn();
    const Counted = () => { seen(useTreeErase()); return null; };
    render(<FollowErase><Counted /></FollowErase>);
    expect(seen.mock.calls[0][0]).toBe('an-older-erase');
    expect(seen.mock.calls.at(-1)?.[0]).toBe(data.getEraseIdentity());
  });

  it('two roots: the waist root shows the erased record with the page, and its next step comes back once retyped', async () => {
    unheard();
    await data.saveChangedMeasurements({ heightCm: 178 }, {}, data.getShownErase()); // shown from the record
    const navigate = vi.fn();
    render(<WaistToHeightWidget nextUrl="/next" navigate={navigate} />);
    const box = (label: RegExp) => screen.getByLabelText(label, { selector: 'input' }) as HTMLInputElement;
    await anotherDeviceErases();
    await reread();
    render(<BloodPressureWidget />); // a second root: it follows the erase as it mounts
    await pause(0);
    expect(box(/^Height/).value).toBe(''); // the erased record has no height: no result, so no next step
    fireEvent.input(box(/^Waist/), { target: { value: '88' } });
    expect(screen.queryByRole('link')).toBeNull();
    fireEvent.input(box(/^Height/), { target: { value: '178' } });
    fireEvent.click(screen.getByRole('link'));
    await pause(50);
    await act(() => data.flushRoadmapStore());
    expect(active('waist')).toEqual([88]);
    expect(navigate).toHaveBeenCalledWith('/next');
  });

  it('two roots: a reading typed in the first root, after the second followed, is kept under the newer erase', async () => {
    unheard();
    render(<BloodPressureWidget />);
    await anotherDeviceErases();
    await reread();
    render(<WaistToHeightWidget />); // a second root: it follows the erase as it mounts, and the first with it
    await pause(0);
    enterPair(1, '128', '82');
    await leave();
    expect(active('systolic_bp')).toEqual([128]);
  });
});
