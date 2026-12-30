// @vitest-environment jsdom
/**
 * US-25 AC39 (lead M21): the single-topic widgets' text number boxes take as typed what the
 * iPhone's take, by health-core's one rule (acceptsTyped): blood pressure 3 whole digits, weight
 * and waist 5 whole digits and 3 decimals with one decimal mark. A keystroke past it is not
 * inserted (React's beforeinput, a keypress here, where jsdom has no TextEvent).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, createEvent, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryAdapter, MemoryCloud } from '@roadmap/health-core/memory-adapter';
import { RoadmapStore } from '../storage/roadmap-store';
import * as data from '../lib/roadmap-data';
import { BloodPressureWidget } from './BloodPressure';
import { WaistToHeightWidget } from './WaistToHeight';

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../lib/server-api', async (importOriginal) => ({
  ...await importOriginal<typeof import('../lib/server-api')>(),
  trackProductEvent: vi.fn(),
}));

/** Types `text` key by key at the end, as a browser does: a key refused at keypress never goes in. */
function typeText(input: HTMLInputElement, text: string) {
  for (const key of text) {
    const event = createEvent.keyPress(input, { key, charCode: key.charCodeAt(0), which: key.charCodeAt(0) });
    fireEvent(input, event);
    if (!event.defaultPrevented) fireEvent.input(input, { target: { value: input.value + key } });
  }
  return input.value;
}

beforeEach(async () => {
  vi.spyOn(RoadmapStore.prototype, 'startLiveRefresh').mockReturnValue(() => {});
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('no HTTP')));
  localStorage.clear();
  localStorage.setItem('health_roadmap_backend', 'memory');
  localStorage.setItem('health_roadmap_unit_system', 'si');
  await data.initRoadmapStore(new MemoryAdapter(new MemoryCloud()));
});
afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  await data.flushRoadmapStore();
  vi.unstubAllGlobals();
});

describe('US-25 AC39: the widgets\' number boxes', () => {
  it('blood pressure: each half takes three digits', () => {
    render(<BloodPressureWidget />);
    const reading = within(screen.getByRole('group', { name: /^Reading 1/ }));
    expect(typeText(reading.getByLabelText(/^Diastolic/) as HTMLInputElement, '8012')).toBe('801');
    expect(typeText(reading.getByLabelText(/^Systolic/) as HTMLInputElement, '1234')).toBe('123');
  });

  it('weight and waist take a measurement\'s widths; a second decimal mark stays, to be refused', () => {
    render(<WaistToHeightWidget />);
    const box = (label: RegExp) => screen.getByLabelText(label, { selector: 'input' }) as HTMLInputElement;
    expect(typeText(box(/^Weight/), '123456')).toBe('12345');
    expect(typeText(box(/^Waist/), '9.1234')).toBe('9.123');
    expect(typeText(box(/^Height/), '9.1.2')).toBe('9.1.2'); // US-02 AC4c: never 9.12
  });
});
