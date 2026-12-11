// @vitest-environment jsdom
/**
 * US-75 AC3, AC4, AC5: the blood pressure widget's entry as the visitor moves through it: the
 * record's reading shown, the first edit in either reading, a half edited, readings typed on
 * either side of midnight, and the saves that follow. Pins written before the entry's phases
 * (prefilled, typed, the day each reading was typed) and the rows its saves expect became one
 * named state; they hold today's behaviour. Over a real RoadmapStore, synthetic values.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryAdapter, MemoryCloud } from '@roadmap/health-core/memory-adapter';
import { ROADMAP_FILE_NAME } from '@roadmap/health-core/adapter';
import type { RoadmapFile } from '@roadmap/health-core/roadmap-file';
import { localDay } from '@roadmap/health-core/merge';
import { ensureIsoDatetime } from '../lib/recordedAt';
import { RoadmapStore } from '../storage/roadmap-store';
import * as data from '../lib/roadmap-data';

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../lib/server-api', async (importOriginal) => ({
  ...await importOriginal<typeof import('../lib/server-api')>(),
  trackProductEvent: vi.fn(),
}));

import { BloodPressureWidget } from './BloodPressure';

const OLD = '2026-01-10T00:00:00.000Z';
let cloud: MemoryCloud;
const addPressure = async (systolic: number, diastolic: number, at = ensureIsoDatetime(localDay(new Date()))) => {
  const half = (metricType: string, value: number) => ({ metricType, value, recordedAt: at, source: 'manual' as const });
  expect((await data.bulkSaveMeasurements([half('systolic_bp', systolic), half('diastolic_bp', diastolic)], data.getShownErase())).saved).toHaveLength(2);
};
const persisted = (): RoadmapFile => {
  const written = cloud.files.get(ROADMAP_FILE_NAME);
  return written ? JSON.parse(written.json) : { ...data.recordFileSync()!, measurements: [] };
};
const rows = (metric: string) => persisted().measurements.filter((m) => m.metricType === metric);
const active = (metric: string) => rows(metric).filter((m) => m.status === 'active').map((m) => [m.value, m.recordedAt.slice(0, 10)]);
const reading = (n: 1 | 2) => within(screen.getByRole('group', { name: new RegExp(`^Reading ${n}`) }));
const box = (n: 1 | 2, half: 'top' | 'bottom') => reading(n).getByLabelText(half === 'top' ? /^Systolic/ : /^Diastolic/) as HTMLInputElement;
const boxes = () => [box(1, 'top').value, box(1, 'bottom').value, box(2, 'top').value, box(2, 'bottom').value];
const type = (n: 1 | 2, half: 'top' | 'bottom', value: string) => fireEvent.change(box(n, half), { target: { value } });
const enterPair = (n: 1 | 2, sys: string, dia: string) => { type(n, 'top', sys); type(n, 'bottom', dia); };
const leave = async () => {
  fireEvent.pointerDown(box(1, 'top'));
  fireEvent.pointerDown(document.body);
  fireEvent.pointerUp(document.body);
  fireEvent.focusIn(document.body);
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
};
const average = () => document.querySelector('.hr-widget-v')?.textContent?.replace(/⁠/g, '').replace(/\s+/g, ' ').trim() ?? null;
const note = () => screen.queryByText(/^from /)?.textContent ?? null;

beforeEach(async () => {
  vi.spyOn(RoadmapStore.prototype, 'startLiveRefresh').mockImplementation(() => () => {});
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('no HTTP')));
  localStorage.clear();
  localStorage.setItem('health_roadmap_backend', 'memory');
  cloud = new MemoryCloud();
  await data.initRoadmapStore(new MemoryAdapter(cloud));
});
afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  await data.flushRoadmapStore();
  vi.unstubAllGlobals();
});

describe('US-75 AC3: the record\'s reading, then the first edit', () => {
  it('with no record nothing is shown: no prefill, no note, no result', () => {
    render(<BloodPressureWidget />);
    expect(boxes()).toEqual(['', '', '', '']);
    expect([note(), average()]).toEqual([null, null]);
  });

  it('the first edit in Reading 1\'s bottom number clears its top one; the note goes', async () => {
    await addPressure(128, 82, OLD);
    await data.flushRoadmapStore();
    render(<BloodPressureWidget />);
    expect(note()).not.toBeNull();
    type(1, 'bottom', '80');
    expect(boxes()).toEqual(['', '80', '', '']);
    expect([note(), average()]).toEqual([null, null]);
  });

  it('after the first edit, Reading 2 typed keeps Reading 1, and both are averaged and saved', async () => {
    await addPressure(128, 82, OLD);
    await data.flushRoadmapStore();
    render(<BloodPressureWidget />);
    type(1, 'top', '130');
    type(1, 'bottom', '80');
    enterPair(2, '140', '90');
    expect(boxes()).toEqual(['130', '80', '140', '90']);
    expect(average()).toBe('135/85 mmHg');
    await leave();
    expect(active('systolic_bp').map(([v]) => v).sort()).toEqual([128, 135]);
  });

  it('the record\'s reading still counts after midnight while untouched', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 10, 16, 23, 0));
    await addPressure(150, 95, OLD);
    await data.flushRoadmapStore();
    render(<BloodPressureWidget />);
    vi.setSystemTime(new Date(2026, 10, 17, 8, 0));
    enterPair(2, '120', '80');
    // Reading 2 typed: the record's reading has gone, so only the new day's reading counts.
    expect(average()).toBe('120/80 mmHg');
  });
});

describe('US-75 AC5: each reading counts only on the day it was typed', () => {
  it('Reading 1 typed again after midnight counts again beside Reading 2', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 10, 16, 23, 0));
    render(<BloodPressureWidget />);
    enterPair(1, '130', '80');
    vi.setSystemTime(new Date(2026, 10, 17, 8, 0));
    enterPair(2, '140', '90');
    expect(average()).toBe('140/90 mmHg');
    type(1, 'top', '132');
    expect(average()).toBe('136/85 mmHg');
    await leave();
    expect(active('systolic_bp')).toEqual([[136, '2026-11-17']]);
  });

  it('a reading cleared back to empty is no reading', () => {
    render(<BloodPressureWidget />);
    enterPair(1, '130', '80');
    enterPair(2, '140', '90');
    enterPair(2, '', '');
    expect(average()).toBe('130/80 mmHg');
  });
});

describe('US-75 AC5: the rows each save expects', () => {
  it('a kept save\'s rows are the next save\'s: a second entry corrects them, one active pair', async () => {
    render(<BloodPressureWidget />);
    enterPair(1, '130', '80');
    await leave();
    enterPair(1, '135', '85');
    await leave();
    enterPair(1, '140', '90');
    await leave();
    const day = localDay(new Date());
    expect([active('systolic_bp'), active('diastolic_bp')]).toEqual([[[140, day]], [[90, day]]]);
    expect(rows('systolic_bp')).toHaveLength(3);
  });

  it('after a refused save, typing again expects the rows as they are then, and corrects them', async () => {
    render(<BloodPressureWidget />);
    enterPair(1, '135', '85');
    await leave();
    // Another device corrects today's systolic: the page's next save meets a row it never showed.
    const sysRow = data.loadAllHistorySync().find((m) => m.metricType === 'systolic_bp')!;
    await data.correctValue(sysRow.id, 120, data.getShownErase());
    await data.flushRoadmapStore();
    enterPair(1, '150', '95');
    await leave();
    const day = localDay(new Date());
    expect(active('systolic_bp')).toEqual([[120, day]]);
    type(1, 'top', '151');
    await leave();
    expect([active('systolic_bp'), active('diastolic_bp')]).toEqual([[[151, day]], [[95, day]]]);
  });
});
