// @vitest-environment jsdom
// US-02 AC28 in the waist-to-height block: the question waits for a pause of 800 ms or Enter, never for the box to be left.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { CHECK_HEIGHT_WEIGHT } from '@roadmap/health-core/height-weight-check';
import { LocalStorageAdapter } from '../storage/local-storage-adapter';
import { RoadmapStore } from '../storage/roadmap-store';
import * as data from '../lib/roadmap-data';
import { WaistToHeightWidget } from './WaistToHeight';

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../lib/server-api', async (original) => ({ ...await original<typeof import('../lib/server-api')>(), trackProductEvent: vi.fn() }));

beforeEach(async () => {
  vi.spyOn(RoadmapStore.prototype, 'startLiveRefresh').mockReturnValue(() => {});
  localStorage.clear();
  localStorage.setItem('health_roadmap_unit_system', 'si');
  await data.initRoadmapStore(new LocalStorageAdapter());
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});
afterEach(async () => { cleanup(); vi.useRealTimers(); await data.flushRoadmapStore(); vi.restoreAllMocks(); });

const box = (label: RegExp) => screen.getByLabelText(label, { selector: 'input' });
const type = (label: RegExp, value: string) => fireEvent.change(box(label), { target: { value } });
const pause = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const says = () => document.querySelector('.height-weight-check')!.textContent;

it('asks 800 ms after the last digit, not on leaving the box or at the height save, and goes as soon as a number is changed to fit', async () => {
  render(<WaistToHeightWidget />);
  type(/^Weight/, '80');
  type(/^Height/, '69');
  fireEvent.blur(box(/^Height/));
  await pause(799);
  expect(says()).toBe('');
  await pause(1);
  expect(says()).toBe(CHECK_HEIGHT_WEIGHT);
  expect(document.querySelector('.hr-widget-results')!.textContent).not.toBe('');
  type(/^Height/, '175');
  expect(says()).toBe('');
  await pause(2000);
  expect(says()).toBe('');
});

it('asks on Enter at once', () => {
  render(<WaistToHeightWidget />);
  type(/^Height/, '69');
  type(/^Weight/, '80');
  expect(says()).toBe('');
  fireEvent.keyDown(box(/^Weight/), { key: 'Enter' });
  expect(says()).toBe(CHECK_HEIGHT_WEIGHT);
});

it('in US units, and with a weight saved on another day', async () => {
  await data.addMeasurement('weight', 80, '2026-01-10T00:00:00.000Z', data.getShownErase());
  render(<WaistToHeightWidget />);
  fireEvent.click(screen.getByRole('radio', { name: 'US' }));
  type(/^Feet/, '3');
  await pause(800);
  expect(says()).toBe(CHECK_HEIGHT_WEIGHT);
  type(/^Feet/, '5');
  expect(says()).toBe('');
});
