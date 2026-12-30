// @vitest-environment jsdom
/** US-06 AC1b: the displayed supplement dose limits also apply to autosave.
 * Keep the real InputPanel -> HealthTool -> RoadmapStore -> localStorage path.
 */
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, waitFor } from '@testing-library/react';
import { CURRENT_SCHEMA_VERSION, type RoadmapFile } from '@roadmap/health-core/roadmap-file';
import { MemoryAdapter, MemoryCloud } from '@roadmap/health-core/memory-adapter';
import { migrateFile } from '@roadmap/health-core/migrate';
import { ROADMAP_FILE_NAME } from '@roadmap/health-core/adapter';
import { rowRootIds } from '@roadmap/health-core/merge';
import { upsertSupplement } from '@roadmap/health-core/state-edits';
import { addMeasurement, flushRoadmapStore, initRoadmapStore, saveChangedMeasurements, saveSupplement, getShownErase } from '../lib/roadmap-data';
import { ERASE_UNREACHABLE, RoadmapStore } from '../storage/roadmap-store';
import { BACKEND_KEY } from '../storage/web-record-host';
import { DRAFTS_CLEARED_EVENT } from '../lib/storage';
import { LocalStorageAdapter } from '../storage/local-storage-adapter';
import { seedGuest, useHealthToolLifecycle, wait } from '../testing/health-tool-harness';

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../lib/server-api', async importOriginal => ({
  ...(await importOriginal<typeof import('../lib/server-api')>()),
  trackProductEvent: vi.fn(),
}));
vi.mock('../lib/chat-api', () => ({ listConversations: () => Promise.resolve(null), getChatGate: () => null }));
vi.mock('./ChatEmbed', () => ({ ChatEmbed: () => null }));
vi.mock('./ChatSection', () => ({ ChatSection: () => null }));
vi.mock('./UploadModal', () => ({ UploadModal: () => null }));

import { HealthTool } from './HealthTool';
import { deleteButton } from '../testing/settings';

// Each describe registers the lifecycle itself: the supplement and erase tests
// run on fake timers that move with the clock (wait(400) jumps the save
// debounce at once, with the same 400 ms); the real-timer pin below does not.

async function page(initial: number | null = null, unit: string | null = null) {
  await seedGuest({ sex: 'male', heightCm: 178, birthYear: 1980, birthMonth: 1 }, [['weight', 80]]);
  await saveSupplement('custom_test_supplement', 'Test supplement', initial, unit, undefined, undefined, getShownErase());
  await flushRoadmapStore();
  const view = render(<HealthTool />);
  await waitFor(() => expect(view.container.querySelector('.supplement-dose')).not.toBeNull());
  return view;
}

function dose(container: HTMLElement): HTMLInputElement {
  return container.querySelector<HTMLInputElement>('.supplement-dose')!;
}

async function settle(): Promise<void> {
  await wait(400);
  await act(async () => { await flushRoadmapStore(); });
}

async function persisted(): Promise<RoadmapFile> {
  const read = await new LocalStorageAdapter().read(ROADMAP_FILE_NAME);
  expect(read.body).not.toBeNull();
  return read.body as RoadmapFile;
}

describe('US-06 AC1b: supplement dose autosave', () => {
  useHealthToolLifecycle({ fakeTimers: true });

  it.each([
    { initial: null, invalid: '0' },
    { initial: 25, invalid: '0' },
    { initial: null, invalid: '-5' },
    { initial: null, invalid: '100000' },
    { initial: 25, invalid: '-5' },
    { initial: 25, invalid: '100000' },
    { initial: 25, invalid: '1e1' },
  ])('refuses $invalid without changing the saved $initial dose or history', async ({ initial, invalid }) => {
    const view = await page(initial);
    const before = await persisted();
    fireEvent.change(dose(view.container), { target: { value: invalid } });
    fireEvent.blur(dose(view.container));
    await settle();
    const after = await persisted();
    expect(after.supplements).toEqual(before.supplements);
    expect(after.supplementHistory).toEqual(before.supplementHistory);
    expect(dose(view.container).value).toBe(invalid);
    expect(dose(view.container).getAttribute('aria-invalid')).toBe('true');
    expect(view.getByRole('alert').textContent).toContain('greater than 0 and no more than 99999');

    // A unit edit must use the accepted dose, never publish the invalid draft.
    fireEvent.change(view.container.querySelector('.supplement-unit')!, { target: { value: 'mg' } });
    await settle();
    expect((await persisted()).supplements[0]).toMatchObject({ doseValue: initial, doseUnit: 'mg' });
    expect(dose(view.container).value).toBe(invalid);
    view.unmount();
    await initRoadmapStore(new LocalStorageAdapter());
    const reloaded = render(<HealthTool />);
    await waitFor(() => expect(dose(reloaded.container)?.value).toBe(initial === null ? '' : String(initial)));
    expect((await persisted()).supplements[0]).toMatchObject({ doseValue: initial, doseUnit: 'mg' });
  });

  it.each([0.5, 99999])('saves the legitimate dose %s only after choosing a unit', async value => {
    const view = await page();
    fireEvent.change(dose(view.container), { target: { value: String(value) } });
    await settle();
    expect(view.queryByText('Choose a unit.')).toBeNull();
    fireEvent.blur(dose(view.container));
    await settle();
    expect(view.getByText('Choose a unit.')).toBeTruthy();
    expect((await persisted()).supplements[0].doseValue).toBeNull();
    const units = view.container.querySelector<HTMLSelectElement>('.supplement-unit')!;
    expect(Array.from(units.options, o => o.value)).toEqual(expect.arrayContaining(['tablets', 'drops', 'mL', 'billion CFU']));
    fireEvent.change(units, { target: { value: 'billion CFU' } });
    await settle();
    expect((await persisted()).supplements[0]).toMatchObject({ doseValue: value, doseUnit: 'billion CFU' });
    expect(dose(view.container).validity.valid).toBe(true);
    expect(dose(view.container).getAttribute('aria-invalid')).not.toBe('true');
    view.unmount();
    await initRoadmapStore(new LocalStorageAdapter());
    const reloaded = render(<HealthTool />);
    await waitFor(() => expect(dose(reloaded.container)?.value).toBe(String(value)));
  });

  it('keeps a saved unitless dose when stopped and asks before replacing the number', async () => {
    const view = await page(25);
    expect(dose(view.container).value).toBe('25');
    expect(view.queryByText('Choose a unit.')).toBeNull();
    fireEvent.change(dose(view.container), { target: { value: '26' } });
    fireEvent.blur(dose(view.container));
    await settle();
    expect(view.getByText('Choose a unit.')).toBeTruthy();
    fireEvent.click(view.container.querySelector('.supplement-row .supplement-tick')!);
    await settle();
    expect((await persisted()).supplements[0]).toMatchObject({ doseValue: 25, doseUnit: null, status: 'stopped' });
  });

  it('keeps a saved unitless dose when it is cleared and retyped, until a unit is chosen', async () => {
    const view = await page(25);
    for (const text of ['2', '', '3', '30']) {
      fireEvent.change(dose(view.container), { target: { value: text } });
      await settle();
    }
    fireEvent.blur(dose(view.container));
    await settle();
    expect(dose(view.container).value).toBe('30');
    expect(view.getByText('Choose a unit.')).toBeTruthy();
    expect((await persisted()).supplements[0]).toMatchObject({ doseValue: 25, doseUnit: null });
    fireEvent.change(view.container.querySelector('.supplement-unit')!, { target: { value: 'mg' } });
    await settle();
    expect((await persisted()).supplements[0]).toMatchObject({ doseValue: 30, doseUnit: 'mg' });
  });

  it('saves valid typing prefixes, refuses an excess digit and accepts a correction', async () => {
    const view = await page(25, 'mg');
    const beforeZero = await persisted();
    fireEvent.change(dose(view.container), { target: { value: '0' } });
    await settle();
    expect((await persisted()).supplements).toEqual(beforeZero.supplements);
    expect((await persisted()).supplementHistory).toEqual(beforeZero.supplementHistory);
    expect(dose(view.container).value).toBe('0');
    expect(dose(view.container).getAttribute('aria-invalid')).toBe('true');
    for (const raw of ['0.5', '1', '10', '100', '1000', '10000']) {
      fireEvent.change(dose(view.container), { target: { value: raw } });
      expect(dose(view.container).value).toBe(raw);
      await settle();
      expect((await persisted()).supplements[0].doseValue).toBe(Number(raw));
    }
    const beforeInvalid = await persisted();
    fireEvent.change(dose(view.container), { target: { value: '100000' } });
    await settle();
    expect((await persisted()).supplements).toEqual(beforeInvalid.supplements);
    expect((await persisted()).supplementHistory).toEqual(beforeInvalid.supplementHistory);
    fireEvent.change(dose(view.container), { target: { value: '99999' } });
    await settle();
    expect((await persisted()).supplements[0].doseValue).toBe(99999);
    expect(view.queryByRole('alert')).toBeNull();
  });

  it.each(['5 g', '400 mg', '400'])('US-06 AC1f: the page closed with "%s" still in the box keeps the old dose and no unit; left first, a unit typed with it is saved too', async text => {
    for (const leave of [false, true]) {
      const view = await page(25);
      const box = dose(view.container);
      act(() => box.focus());
      for (let i = 1; i <= text.length; i++) { fireEvent.change(box, { target: { value: text.slice(0, i) } }); await settle(); }
      if (leave) act(() => box.blur());
      fireEvent(window, new Event('pagehide'));
      await act(async () => { await flushRoadmapStore(); });
      view.unmount();
      await initRoadmapStore(new LocalStorageAdapter());
      expect((await persisted()).supplements[0]).toMatchObject(leave && text !== '400' ? { doseValue: parseInt(text), doseUnit: text.split(' ')[1] } : { doseValue: 25, doseUnit: null });
      localStorage.clear();
    }
  });

  it('clears a rejected draft deliberately without removing its supplement', async () => {
    const view = await page(25, 'mg');
    fireEvent.change(dose(view.container), { target: { value: '-5' } });
    fireEvent.change(dose(view.container), { target: { value: '' } });
    await settle();
    expect((await persisted()).supplements).toEqual([expect.objectContaining({ doseValue: null, doseUnit: 'mg', status: 'active' })]);
    expect(dose(view.container).value).toBe('');
    expect(view.queryByRole('alert')).toBeNull();
    view.unmount();
    await initRoadmapStore(new LocalStorageAdapter());
    const reloaded = render(<HealthTool />);
    await waitFor(() => expect(dose(reloaded.container)?.value).toBe(''));
  });

  it('keeps a pending dose under one over the limit; a sign brings back the dose from before the edit (US-02 AC4c)', async () => {
    const view = await page(25, 'mg');
    fireEvent.change(dose(view.container), { target: { value: '30' } });
    fireEvent.change(dose(view.container), { target: { value: '300000' } });
    await settle();
    expect((await persisted()).supplements[0]).toMatchObject({ doseValue: 30, doseUnit: 'mg' });
    fireEvent.blur(dose(view.container));
    fireEvent.change(dose(view.container), { target: { value: '5' } });
    fireEvent.change(dose(view.container), { target: { value: '-5' } });
    await settle();
    expect((await persisted()).supplements[0]).toMatchObject({ doseValue: 30, doseUnit: 'mg' });
    expect(dose(view.container).value).toBe('-5');
  });

  it('an incomplete number stays as typed and is never an explicit clear (a text box since US-06 AC32)', async () => {
    const view = await page(25, 'mg');
    fireEvent.change(dose(view.container), { target: { value: '2.' } });
    await settle();
    expect(dose(view.container).value).toBe('2.');
    expect((await persisted()).supplements[0].doseValue).toBe(2);
    expect(dose(view.container).getAttribute('aria-invalid')).not.toBe('true');
    fireEvent.change(dose(view.container), { target: { value: '0.5' } });
    await settle();
    expect((await persisted()).supplements[0].doseValue).toBe(0.5);
    expect(view.queryByRole('alert')).toBeNull();
  });

  it('removes a supplement with a rejected draft and restarts it without that draft', async () => {
    const view = await page(25, 'mg');
    fireEvent.change(dose(view.container), { target: { value: '100000' } });
    fireEvent.click(view.container.querySelector('.supplement-row .supplement-tick') /* US-80 AC13: its tick stops it */!);
    await settle();
    expect((await persisted()).supplements[0]).toMatchObject({ doseValue: 25, status: 'stopped' });
    expect(view.container.querySelector('.supplement-dose')).toBeNull();
    fireEvent.click(view.getByRole('button', { name: '+ Add a supplement' })); // its search (US-62 AC30c)
    fireEvent.change(view.container.querySelector('.supplement-add input')!, { target: { value: 'Test supplement' } });
    fireEvent.click(view.container.querySelector('.supplement-custom')!);
    expect(dose(view.container).value).toBe('');
    expect(view.queryByRole('alert')).toBeNull();
    fireEvent.change(view.container.querySelector('.supplement-unit')!, { target: { value: 'drops' } });
    fireEvent.change(dose(view.container), { target: { value: '2.5' } });
    await settle();
    expect((await persisted()).supplements).toEqual([expect.objectContaining({ doseValue: 2.5, status: 'active' })]);
  });
});

// US-11 AC1/AC6: off-file drafts follow an erase, not an ordinary re-read.
// Only the cloud bytes are synthetic; the mounted panel, erase action, store,
// merge, draft-clear notification and remote-change reload all remain real.
describe('US-11: supplement dose draft erase lifecycle', () => {
  async function cloudPage() {
    // Drive refresh explicitly so background polling cannot consume its throttle.
    vi.spyOn(RoadmapStore.prototype, 'startLiveRefresh').mockImplementation(() => () => {});
    const created = vi.spyOn(RoadmapStore, 'create');
    const cloud = new MemoryCloud();
    const adapter = new MemoryAdapter(cloud);
    localStorage.setItem(BACKEND_KEY, 'memory'); // a cloud page runs with its backend remembered (US-11 AC6)
    await initRoadmapStore(adapter);
    const store = await created.mock.results[0].value;
    await saveChangedMeasurements({ sex: 'male', heightCm: 178, birthYear: 1980, birthMonth: 1 }, {}, getShownErase());
    await addMeasurement('weight', 80, '2026-09-01', getShownErase());
    await saveSupplement('custom_test_supplement', 'Test supplement', 25, null, undefined, undefined, getShownErase());
    await flushRoadmapStore();
    const view = render(<HealthTool />);
    await waitFor(() => expect(dose(view.container)?.value).toBe('25'));
    const panel = view.container.querySelector('.health-input-panel');
    fireEvent.change(dose(view.container), { target: { value: '-5' } });
    expect(dose(view.container).getAttribute('aria-invalid')).toBe('true');
    return { adapter, store, view, panel };
  }

  async function remoteDose(adapter: MemoryAdapter, value: number) {
    const { body, version } = await adapter.read(ROADMAP_FILE_NAME);
    const now = new Date().toISOString();
    const file = migrateFile(body, { deviceId: 'other-device', now });
    const changed = upsertSupplement(file, {
      supplementKey: 'custom_test_supplement', supplementName: 'Test supplement',
      doseValue: value, doseUnit: 'mg', status: 'active',
    }, now).file;
    // A new saved blood test reopens the whole form after erase (US-62 AC13);
    // without it the onboarding correctly hides every supplement, including the new row.
    if (changed.measurements.length === 0) changed.measurements.push({
      id: 'post-erase-ldl', metricType: 'ldl', value: 3, recordedAt: '2026-09-02',
      createdAt: now, source: 'manual', status: 'active', correctsId: null, externalId: null,
    });
    await adapter.write(ROADMAP_FILE_NAME, changed, version);
    expect((await adapter.read(ROADMAP_FILE_NAME)).body).toEqual(changed);
  }

  async function remoteErase(adapter: MemoryAdapter) {
    const { body, version } = await adapter.read(ROADMAP_FILE_NAME);
    const ctx = { deviceId: 'other-device', now: new Date().toISOString() };
    const prior = migrateFile(body, ctx);
    const erased = migrateFile(null, ctx);
    const epoch = (prior.meta.eraseEpoch ?? 0) + 1;
    erased.schemaVersion = CURRENT_SCHEMA_VERSION;
    erased.meta.eraseEpoch = epoch;
    erased.meta.erasedAt = ctx.now;
    erased.erasedRows = {
      fromEpoch: prior.erasedRows?.fromEpoch ?? epoch,
      ids: [...new Set([...rowRootIds(prior), ...(prior.erasedRows?.ids ?? [])])].sort(),
    };
    await adapter.write(ROADMAP_FILE_NAME, erased, version);
    expect((await adapter.read(ROADMAP_FILE_NAME)).body).toEqual(erased);
  }

  describe('real timers', () => {
    useHealthToolLifecycle();

    for (const origin of ['this page', 'another device']) {
      // Real-timer pin (test audit W01): keep this test off fake timers; it is the one place the store's 5 s re-read throttle must run out on its own (the 5100 ms sleep below).
      it(`drops the rejected draft after ${origin} erases, before a remote same-key row arrives`, async () => {
        const { adapter, store, view, panel } = await cloudPage();
        if (origin === 'this page') {
          vi.stubGlobal('confirm', () => true);
          const alert = vi.fn();
          vi.stubGlobal('alert', alert);
          fireEvent.click(deleteButton());
          await waitFor(() => expect(alert).toHaveBeenCalled());
        } else {
          await remoteErase(adapter);
          await act(async () => { expect(await store.refreshFromRemote()).toBe(true); });
        }
        await waitFor(() => expect(view.container.querySelector('.supplement-dose')).toBeNull());
        expect(((await adapter.read(ROADMAP_FILE_NAME)).body as RoadmapFile).supplements).toEqual([]);
        expect(view.container.querySelector('.health-input-panel')).toBe(panel);
        // Past the real store's re-read throttle; no remount or local add masks
        // a draft retained under this key.
        await act(async () => { await new Promise(resolve => setTimeout(resolve, 5100)); });
        await remoteDose(adapter, 40);
        await act(async () => { expect(await store.refreshFromRemote()).toBe(true); });
        await waitFor(() => expect(dose(view.container)).toBeTruthy());
        expect(store.loadLatestMeasurements().supplements).toEqual([
          expect.objectContaining({ supplementKey: 'custom_test_supplement', doseValue: 40, doseUnit: 'mg' }),
        ]);
        expect(view.container.querySelector('.health-input-panel')).toBe(panel);
        expect(dose(view.container).value).toBe('40');
        expect(dose(view.container).getAttribute('aria-invalid')).not.toBe('true');
        expect(view.queryByRole('alert')).toBeNull();
      }, 20000);
    }
  });

  describe('fake timers', () => {
    useHealthToolLifecycle({ fakeTimers: true });

    it('keeps the rejected draft through an ordinary remote re-read, including a changed accepted dose', async () => {
      const { adapter, store, view, panel } = await cloudPage();
      await remoteDose(adapter, 40);
      await act(async () => { expect(await store.refreshFromRemote()).toBe(true); });
      expect(store.loadLatestMeasurements().supplements?.[0].doseValue).toBe(40);
      expect(view.container.querySelector('.health-input-panel')).toBe(panel);
      expect(dose(view.container).value).toBe('-5');
      expect(dose(view.container).getAttribute('aria-invalid')).toBe('true');
      expect(view.getByRole('alert').textContent).toContain('This dose was not saved.');
    });

    it('stops asking for a unit once another device has saved a dose with one', async () => {
      const { adapter, store, view } = await cloudPage();
      fireEvent.change(dose(view.container), { target: { value: '30' } });
      fireEvent.blur(dose(view.container));
      await wait(100);
      expect(view.getByText('Choose a unit.')).toBeTruthy();
      await remoteDose(adapter, 40);
      await act(async () => { expect(await store.refreshFromRemote()).toBe(true); });
      expect(view.queryByText('Choose a unit.')).toBeNull();
      expect(dose(view.container).value).toBe('40');
    });

    it('keeps the rejected draft when the real erase refuses an unreachable cloud read', async () => {
      const { adapter, store, view, panel } = await cloudPage();
      const before = await adapter.read(ROADMAP_FILE_NAME);
      const identity = store.eraseIdentity;
      const cleared = vi.fn();
      window.addEventListener(DRAFTS_CLEARED_EVENT, cleared);
      try {
        const failure = vi.spyOn(adapter, 'read').mockRejectedValueOnce(new Error('synthetic cloud unavailable'));
        const alert = vi.fn();
        vi.stubGlobal('confirm', () => true);
        vi.stubGlobal('alert', alert);
        fireEvent.click(deleteButton());
        await waitFor(() => expect(alert).toHaveBeenCalledWith(ERASE_UNREACHABLE));
        failure.mockRestore();
        expect(cleared).not.toHaveBeenCalled();
        expect(store.eraseIdentity).toBe(identity);
        expect(await adapter.read(ROADMAP_FILE_NAME)).toEqual(before);
        expect(view.container.querySelector('.health-input-panel')).toBe(panel);
        expect(dose(view.container).value).toBe('-5');
        expect(dose(view.container).getAttribute('aria-invalid')).toBe('true');
        expect(view.getByRole('alert').textContent).toContain('This dose was not saved.');
      } finally {
        window.removeEventListener(DRAFTS_CLEARED_EVENT, cleared);
      }
    });
  });
});
