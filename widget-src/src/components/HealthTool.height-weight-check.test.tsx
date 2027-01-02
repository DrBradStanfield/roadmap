// @vitest-environment jsdom
/**
 * US-02 AC28: the first screens and About you ask to check a height and a weight that do not fit each other, over a
 * real record on this device. The line goes when a number is changed to fit, and both numbers save. Synthetic values.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, waitFor, type RenderResult } from '@testing-library/react';
import { CHECK_HEIGHT_WEIGHT } from '@roadmap/health-core/height-weight-check';
import { LocalStorageAdapter } from '../storage/local-storage-adapter';
import { initRoadmapStore } from '../lib/roadmap-data';
import { openAboutYou, recordOnDisk, seedGuest, stopLiveRefresh, trackLiveRefresh, useHealthToolLifecycle, wait } from '../testing/health-tool-harness';

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../lib/server-api', async original => ({ ...await original<typeof import('../lib/server-api')>(), trackProductEvent: vi.fn() }));
vi.mock('./ChatEmbed', () => ({ ChatEmbed: () => null }));
vi.mock('./ChatSection', () => ({ ChatSection: () => null }));
import { HealthTool } from './HealthTool';

useHealthToolLifecycle({ fakeTimers: true });
beforeEach(() => {
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: !q.includes('max-width'), media: q, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('Synthetic test: no network'); }));
  trackLiveRefresh();
});
afterEach(() => { stopLiveRefresh(); });

const box = (view: RenderResult, id: string) => view.container.querySelector<HTMLInputElement>(`#${id}`)!;
const type = (view: RenderResult, id: string, value: string) => { act(() => box(view, id).focus()); fireEvent.change(box(view, id), { target: { value } }); };
const line = (view: RenderResult) => view.container.querySelector('.height-weight-check')!;
const says = (view: RenderResult) => line(view).textContent;

async function firstScreens(unit: 'si' | 'conventional' = 'si') {
  localStorage.setItem('health_roadmap_unit_system', unit);
  await initRoadmapStore(new LocalStorageAdapter());
  const view = render(<HealthTool />);
  await waitFor(() => expect(box(view, 'weightKg')).toBeTruthy());
  await wait(0);
  return view;
}
const saved = async () => {
  const { profile, measurements } = await recordOnDisk();
  return [profile.heightCm, ...measurements.filter(m => m.metricType === 'weight' && m.status === 'active').map(m => m.value)];
};

describe('US-02 AC28, the first screens', () => {
  it('69 in the cm box and 80 kg: the line shows below both boxes, marks neither, blocks nothing and goes at 175', async () => {
    const view = await firstScreens();
    expect(says(view)).toBe('');
    type(view, 'heightCm', '69');
    type(view, 'weightKg', '80');
    expect(says(view)).toBe('');
    await wait(800);
    expect(says(view)).toBe(CHECK_HEIGHT_WEIGHT);
    expect(line(view).previousElementSibling!.contains(box(view, 'heightCm')) && line(view).previousElementSibling!.contains(box(view, 'weightKg'))).toBe(true);
    for (const id of ['heightCm', 'weightKg']) expect([id, box(view, id).getAttribute('aria-invalid')]).toEqual([id, null]);
    fireEvent.blur(box(view, 'weightKg'));
    await wait(1000);
    expect(await saved()).toEqual([69, 80]);
    type(view, 'heightCm', '175');
    expect(says(view)).toBe('');
  });

  it('says nothing at any digit on the way to 178 and 200', async () => {
    const view = await firstScreens();
    for (const [id, text] of [['heightCm', '178'], ['weightKg', '200']]) {
      for (let n = 1; n <= text.length; n++) {
        type(view, id, text.slice(0, n));
        expect([text.slice(0, n), says(view)]).toEqual([text.slice(0, n), '']);
        await wait(100);
      }
    }
  });

  it.each([
    ['a pause of 800 ms, also when the box is left', async (view: RenderResult) => { fireEvent.blur(box(view, 'weightKg')); await wait(700); }, async () => { await wait(100); }],
    ['Enter', async () => {}, async (view: RenderResult) => { fireEvent.keyDown(box(view, 'weightKg'), { key: 'Enter' }); }],
  ])('a 20 that could become 200 asks after %s, and not before', async (_, before, then) => {
    const view = await firstScreens();
    type(view, 'heightCm', '178');
    type(view, 'weightKg', '20');
    await before(view);
    expect(says(view)).toBe('');
    await then(view);
    expect(says(view)).toBe(CHECK_HEIGHT_WEIGHT);
  });

  it.each(['pointerUp', 'pointerCancel', 'contextMenu', 'dragEnd'] as const)('comes and goes only between presses, so nothing moves under the finger (%s)', async release => {
    const view = await firstScreens();
    type(view, 'heightCm', '178');
    type(view, 'weightKg', '25');
    fireEvent.pointerDown(document.body);
    await wait(2000);
    expect(says(view)).toBe('');
    fireEvent[release](document.body);
    await wait(60);
    expect(says(view)).toBe(''); // a finger's click is still to come
    await wait(200);
    expect(says(view)).toBe(CHECK_HEIGHT_WEIGHT);
    fireEvent.pointerDown(document.body);
    type(view, 'weightKg', '75');
    await wait(1000);
    expect(says(view)).toBe(CHECK_HEIGHT_WEIGHT);
    fireEvent[release](document.body);
    await wait(200);
    expect(says(view)).toBe('');
  });

  it('a letter in the cm box, then US units: the height typed there is asked about', async () => {
    const view = await firstScreens();
    type(view, 'heightCm', '69a');
    type(view, 'weightKg', '80');
    await wait(800);
    expect(says(view)).toBe('');
    fireEvent.click(view.container.querySelector('[data-unit-control="all"]')!);
    await wait(0);
    type(view, 'heightFeet', '2');
    type(view, 'heightInches', '3');
    await wait(800);
    expect(says(view)).toBe(CHECK_HEIGHT_WEIGHT);
  });

  it('in US units: 45 on the way to 450 lbs waits, 60 lbs at 5 ft 10 asks, and 160 lbs does not', async () => {
    const view = await firstScreens('conventional');
    type(view, 'heightFeet', '5');
    type(view, 'heightInches', '10');
    type(view, 'weightKg', '45');
    expect(says(view)).toBe('');
    type(view, 'weightKg', '60');
    await wait(800);
    expect(says(view)).toBe(CHECK_HEIGHT_WEIGHT);
    type(view, 'weightKg', '160');
    expect(says(view)).toBe('');
  });

  it('a range error that waits for the box to be left still waits, whatever the height and weight say', async () => {
    const view = await firstScreens();
    type(view, 'heightCm', '69');
    type(view, 'weightKg', '80');
    fireEvent.click(view.getByRole('radio', { name: 'Male' }));
    await wait(1000);
    fireEvent.change(view.container.querySelector('#birthMonth')!, { target: { value: '6' } });
    await wait(0);
    type(view, 'birthYear', '19');
    await wait(2000);
    expect(view.container.querySelector('#birthYear-error')).toBeNull();
    fireEvent.blur(box(view, 'birthYear'));
    expect(view.container.querySelector('#birthYear-error')).not.toBeNull();
  });

  it('a screen reader hears it once: the same line gets the words, and they are not written again', async () => {
    const view = await firstScreens();
    const region = line(view);
    expect(region.getAttribute('aria-live')).toBe('polite');
    const writes: string[] = [];
    const watch = new MutationObserver(all => { for (const _ of all) writes.push(region.textContent!); });
    watch.observe(region, { childList: true, characterData: true, subtree: true });
    type(view, 'heightCm', '69');
    type(view, 'weightKg', '80');
    fireEvent.blur(box(view, 'weightKg'));
    await wait(2000);
    expect(line(view)).toBe(region);
    expect(writes).toEqual([CHECK_HEIGHT_WEIGHT]);
    watch.disconnect();
  });
});

describe('US-02 AC28, a weight from another day', () => {
  it('the first screens: the saved weight in its box counts, and not once the box is cleared', async () => {
    await seedGuest({ heightCm: 69, unitSystem: 'si' }, [['weight', 80]], [], '2026-03-01');
    const view = render(<HealthTool />);
    await waitFor(() => expect(box(view, 'weightKg').value).toBe('80'));
    await wait(0);
    expect(says(view)).toBe(CHECK_HEIGHT_WEIGHT);
    type(view, 'weightKg', '');
    expect(says(view)).toBe('');
  });

  async function returning(heightCm: number, weight: number) {
    await seedGuest({ sex: 'male', heightCm, birthYear: 1968, birthMonth: 6, unitSystem: 'si' }, [['weight', weight]], [], '2026-03-01');
    const view = render(<HealthTool />);
    await waitFor(() => { openAboutYou(view.container); expect(box(view, 'heightCm')).toBeTruthy(); });
    await wait(0);
    return view;
  }

  it('About you: a height typed there is read with the saved weight', async () => {
    const view = await returning(178, 80);
    expect(says(view)).toBe('');
    type(view, 'heightCm', '69');
    fireEvent.blur(box(view, 'heightCm'));
    await wait(700); // its save at 500 ms does not show it
    expect(says(view)).toBe('');
    await wait(100);
    expect(says(view)).toBe(CHECK_HEIGHT_WEIGHT);
    type(view, 'heightCm', '180');
    expect(says(view)).toBe('');
  });

  it('About you: saved numbers that do not fit ask when the height is opened', async () => {
    const view = await returning(69, 80);
    expect(says(view)).toBe(CHECK_HEIGHT_WEIGHT);
  });
});
