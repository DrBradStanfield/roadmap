// @vitest-environment jsdom
/** US-06 AC25: the web form uses health-core's one dose limit, and a dose stored
 * above it (an older iPhone saved up to 99999.99) loads, shows and survives a unit
 * change. The real InputPanel -> HealthTool -> RoadmapStore -> localStorage path.
 */
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, waitFor } from '@testing-library/react';
import type { RoadmapFile } from '@roadmap/health-core/roadmap-file';
import { ROADMAP_FILE_NAME } from '@roadmap/health-core/adapter';
import { SUPPLEMENT_DOSE_MAX } from '@roadmap/health-core/supplement-dose';
import { flushRoadmapStore, saveSupplement, getShownErase } from '../lib/roadmap-data';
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

async function page(initial: number | null) {
  await seedGuest({ sex: 'male', heightCm: 178, birthYear: 1980, birthMonth: 1 }, [['weight', 80]]);
  await saveSupplement('custom_test_supplement', 'Test supplement', initial, null, undefined, undefined, getShownErase());
  await flushRoadmapStore();
  const view = render(<HealthTool />);
  await waitFor(() => expect(view.container.querySelector('.supplement-dose')).not.toBeNull());
  return view;
}

const REFUSED = 'Enter a dose greater than 0 and no more than 99999, with up to two decimal places. This dose was not saved.';
const dose = (container: HTMLElement) => container.querySelector<HTMLInputElement>('.supplement-dose')!;

async function settle(): Promise<void> {
  await wait(400);
  await act(async () => { await flushRoadmapStore(); });
}

async function persisted(): Promise<RoadmapFile> {
  return (await new LocalStorageAdapter().read(ROADMAP_FILE_NAME)).body as RoadmapFile;
}

describe('US-06 AC25: the web dose box uses the shared limit', () => {
  useHealthToolLifecycle({ fakeTimers: true });

  it('a dose over SUPPLEMENT_DOSE_MAX is not saved and gets the refusal sentence', async () => {
    const view = await page(25);
    fireEvent.change(dose(view.container), { target: { value: `${SUPPLEMENT_DOSE_MAX}.01` } });
    await settle();
    expect((await persisted()).supplements[0]).toMatchObject({ doseValue: 25 });
    expect(view.getByRole('alert').textContent).toBe(REFUSED);
  });

  it.each([99999.99, 100000])('a stored %s shows as stored and is kept by a unit change', async stored => {
    const view = await page(stored);
    expect(dose(view.container).value).toBe(String(stored));
    expect(dose(view.container).getAttribute('aria-invalid')).not.toBe('true');
    fireEvent.change(view.container.querySelector('.supplement-unit')!, { target: { value: 'IU' } });
    await settle();
    expect((await persisted()).supplements[0]).toMatchObject({ doseValue: stored, doseUnit: 'IU' });
    expect(dose(view.container).value).toBe(String(stored));
  });

  it('US-06 AC26: a third decimal is refused like a dose over the limit; two are saved', async () => {
    const view = await page(25);
    fireEvent.change(dose(view.container), { target: { value: '2.555' } });
    await settle();
    expect((await persisted()).supplements[0]).toMatchObject({ doseValue: 25 });
    expect(view.getByRole('alert').textContent).toBe(REFUSED);
    expect(dose(view.container).getAttribute('aria-invalid')).toBe('true');

    fireEvent.change(dose(view.container), { target: { value: '2.55' } });
    await settle();
    expect((await persisted()).supplements[0]).toMatchObject({ doseValue: 2.55 });
    expect(view.queryByRole('alert')).toBeNull();
  });

  it('US-06 AC26: a stored dose with more decimals shows as stored and is never rewritten', async () => {
    const view = await page(0.125);
    expect(dose(view.container).value).toBe('0.125');
    expect(dose(view.container).getAttribute('aria-invalid')).not.toBe('true');
    fireEvent.change(view.container.querySelector('.supplement-unit')!, { target: { value: 'mg' } });
    await settle();
    expect((await persisted()).supplements[0]).toMatchObject({ doseValue: 0.125, doseUnit: 'mg' });
    expect(dose(view.container).value).toBe('0.125');
  });

  it.each([['2,5', 2.5], ['0,25', 0.25], ['2,50', 2.5]])(
    'US-06 AC32: a decimal comma reads as a decimal point: %s saves %s, never the digits joined', async (typed, saved) => {
      const view = await page(25);
      // Key by key, as a person types: each prefix stays in the box as typed ("2," under a saved 2).
      for (let n = 1; n <= typed.length; n++) {
        fireEvent.change(dose(view.container), { target: { value: typed.slice(0, n) } });
        expect(dose(view.container).value).toBe(typed.slice(0, n));
      }
      await settle();
      expect((await persisted()).supplements[0]).toMatchObject({ doseValue: saved });
      expect(dose(view.container).value).toBe(typed);
      expect(view.queryByRole('alert')).toBeNull();
    });

  /** Types `text` key by key, as a person does; `pause` lets each partial save land before the next key. */
  async function typeKeys(container: HTMLElement, text: string, pause = false): Promise<void> {
    for (let n = 1; n <= text.length; n++) {
      fireEvent.change(dose(container), { target: { value: text.slice(0, n) } });
      if (pause) await settle();
    }
  }

  it.each([
    ['5,000', false], ['1,000', false], ['50,000', false], ['2,5,1', false], ['5,000', true], ['2,5,1', true],
  ])('US-06 AC32: %s (partial saves landing: %s) is refused and leaves the dose from before the edit stored', async (typed, pause) => {
    const view = await page(25);
    await typeKeys(view.container, typed, pause);
    await settle();
    expect((await persisted()).supplements[0]).toMatchObject({ doseValue: 25 });
    expect(view.getByRole('alert').textContent).toBe(REFUSED);
    expect(dose(view.container).value).toBe(typed);
  });

  it('US-06 AC32: "5000" typed key by key saves 5000', async () => {
    const view = await page(25);
    await typeKeys(view.container, '5000');
    await settle();
    expect((await persisted()).supplements[0]).toMatchObject({ doseValue: 5000 });
    expect(view.queryByRole('alert')).toBeNull();
  });
});
