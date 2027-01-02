// @vitest-environment jsdom
// US-02 AC28 in the waist-to-height block: the question waits until the typed box is left, or its height has saved (US-74 AC4).
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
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
});
afterEach(async () => { cleanup(); await data.flushRoadmapStore(); vi.restoreAllMocks(); });

const box = (label: RegExp) => screen.getByLabelText(label, { selector: 'input' });
const type = (label: RegExp, value: string) => fireEvent.change(box(label), { target: { value } });
const says = () => document.querySelector('.height-weight-check')!.textContent;

it('asks once both are typed and left, keeps the results, and goes as soon as a number is changed', () => {
  render(<WaistToHeightWidget />);
  type(/^Height/, '69');
  fireEvent.blur(box(/^Height/));
  type(/^Weight/, '80');
  expect(says()).toBe('');
  fireEvent.blur(box(/^Weight/));
  expect(says()).toBe(CHECK_HEIGHT_WEIGHT);
  expect(document.querySelector('.hr-widget-results')!.textContent).not.toBe('');
  type(/^Height/, '175');
  expect(says()).toBe('');
  fireEvent.blur(box(/^Height/));
  expect(says()).toBe('');
});

it('in US units, and with a weight saved on another day', async () => {
  await data.addMeasurement('weight', 80, '2026-01-10T00:00:00.000Z', data.getShownErase());
  render(<WaistToHeightWidget />);
  fireEvent.click(screen.getByRole('radio', { name: 'US' }));
  type(/^Feet/, '3');
  fireEvent.blur(box(/^Feet/));
  expect(says()).toBe(CHECK_HEIGHT_WEIGHT);
  type(/^Feet/, '5');
  fireEvent.blur(box(/^Feet/));
  expect(says()).toBe('');
});
