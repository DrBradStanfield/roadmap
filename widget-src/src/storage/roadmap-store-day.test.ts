// US-03 AC18: the web's writes take a day up to the latest day on Earth, and the grid says
// "That day has not happened yet." for a cell or a blood pressure on a later day.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MemoryAdapter, MemoryCloud } from '@roadmap/health-core/memory-adapter';
import { saveTasksToStore } from '../hooks/useLongitudinalSave';
import * as data from '../lib/roadmap-data';
import { RoadmapStore } from './roadmap-store';

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../lib/server-api', async (importOriginal) => ({ ...await importOriginal<typeof import('../lib/server-api')>(), trackProductEvent: vi.fn() }));

// 10:30 UTC on 21 Oct: the latest day on Earth is 22 Oct, wherever this test runs.
const NOW = new Date('2026-10-21T10:30:00.000Z');
const EARTH = '2026-10-22';
const TYPO = '2062-10-22';
const iso = (day: string) => `${day}T00:00:00.000Z`;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  vi.spyOn(RoadmapStore.prototype, 'startLiveRefresh').mockReturnValue(() => {});
  const keys = new Map([['health_roadmap_backend', 'memory']]);
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => keys.get(k) ?? null, setItem: (k: string, v: string) => void keys.set(k, v),
    removeItem: (k: string) => void keys.delete(k), key: (i: number) => [...keys.keys()][i] ?? null,
    get length() { return keys.size; }, clear: () => keys.clear(),
  });
  await data.initRoadmapStore(new MemoryAdapter(new MemoryCloud()));
});
afterEach(async () => {
  await data.flushRoadmapStore();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('US-03 AC18: a single value and a bulk save take the latest day on Earth and refuse a later one', async () => {
  const erase = data.getShownErase();
  expect((await data.addMeasurement('weight', 80, iso(EARTH), erase)).status).toBe('inserted');
  expect((await data.addMeasurement('waist', 90, iso(TYPO), erase)).status).toBe('future');
  const batch = await data.bulkSaveMeasurements([EARTH, TYPO].map((day) => ({ metricType: 'waist', value: 90, recordedAt: iso(day), source: 'manual' as const })), erase);
  expect(batch.saved.map((r) => r.recordedAt)).toEqual([iso(EARTH)]);
  expect([batch.futureRows, batch.errorCount]).toEqual([1, 0]);
});

it('US-03 AC18: the grid says the day has not happened for a cell and for a blood pressure on a far-future day', async () => {
  const task = (values: Record<string, number>) => ({ date: TYPO, values, expected: {}, unit: 'si' as const });
  const refused = await saveTasksToStore([task({ weight: 80 }), task({ systolic_bp: 120, diastolic_bp: 80 })], data.getShownErase(), data.correctValue);
  const words = { refused: 'That day has not happened yet.' };
  expect(Object.fromEntries(refused)).toEqual({ [`${TYPO}|weight`]: words, [`${TYPO}|systolic_bp`]: words, [`${TYPO}|diastolic_bp`]: words });
});

it('US-16 AC2a: a new blood pressure asked before an erase is refused in both cells', async () => {
  const asked = data.getShownErase();
  expect((await data.deleteUserData()).success).toBe(true);
  data.markEraseShown(data.getEraseIdentity());
  const task = { date: '2026-10-20', values: { systolic_bp: 120, diastolic_bp: 80 }, expected: {}, unit: 'si' as const };
  const refused = await saveTasksToStore([task], asked, data.correctValue);
  expect(data.loadAllHistorySync()).toEqual([]);
  expect([...refused.values()]).toEqual(['error', 'error']);
});
