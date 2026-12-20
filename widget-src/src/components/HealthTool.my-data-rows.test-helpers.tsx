/**
 * US-62 AC8-AC12, the phone's My data as the person sees the whole widget:
 * one row per value (the date, the trend, "81 (74)" over the unit),
 * each opening its value page (chart, history, Add, Correct); the grids one
 * tap away as "All results as a table"; About you low once sex and height are
 * in. Desktop keeps the same grids.
 * The saves are read back from the record file itself, so the FHIR rules
 * (never mutate; a correction appends with correctsId and flips the old row)
 * are checked where they live.
 */
import { afterEach, beforeEach, expect, vi } from 'vitest';
import { cleanup, configure, render, waitFor } from '@testing-library/react';
import { toOldShape } from '@roadmap/health-core/blood-tests';
import { LocalStorageAdapter } from '../storage/local-storage-adapter';
import { addMeasurement, flushRoadmapStore, initRoadmapStore, saveChangedMeasurements, getShownErase } from '../lib/roadmap-data';
import { HealthTool } from './HealthTool';
import { addPressure, trackLiveRefresh, stopLiveRefresh } from '../testing/health-tool-harness';
import { seedOpenLabValues } from '../testing/seed-record';

vi.mock('chart.js', () => {
  class Chart { static register() {} destroy() {} update() {} }
  return { Chart, LineController: {}, LineElement: {}, PointElement: {}, LinearScale: {}, TimeScale: {}, Tooltip: {}, Filler: {} };
});
vi.mock('chartjs-plugin-annotation', () => ({ default: {} }));
vi.mock('chartjs-adapter-date-fns', () => ({}));
vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../lib/server-api', async original => ({
  ...(await original<typeof import('../lib/server-api')>()),
  trackProductEvent: vi.fn(),
}));
vi.mock('../lib/chat-api', async original => ({
  ...(await original<typeof import('../lib/chat-api')>()),
  listConversations: () => Promise.resolve(null), getChatGate: () => null,
}));

// Adversary R7 (2026-11-02): each Add waits on the store's real async save. Under a
// loaded full run that took longer than waitFor's default 1 s, so two AC10 tests
// failed now and then. A wider wait budget; the assertions are unchanged.
configure({ asyncUtilTimeout: 5000 });

let phone = true;
export function setPhone(value: boolean) { phone = value; }

beforeEach(async () => {
  phone = true;
  localStorage.clear(); sessionStorage.clear();
  vi.stubGlobal('matchMedia', (q: string) => ({
    get matches() { return q.includes('max-width') ? phone : !phone; }, media: q,
    addEventListener() {}, removeEventListener() {},
  }));
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('Synthetic test: no network'); }));
  vi.stubGlobal('scrollTo', vi.fn());
  Element.prototype.scrollIntoView ??= () => {};
  trackLiveRefresh();
  await initRoadmapStore(new LocalStorageAdapter());
});
afterEach(async () => {
  cleanup();
  // jsdom keeps one history for the file: let a pending back land, then start the next test on a plain entry.
  await new Promise(r => setTimeout(r, 20));
  history.replaceState(null, '');
  stopLiveRefresh();
  await flushRoadmapStore();
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

/** A man of 51, 178 cm: LDL on two days, HbA1c on one, weight and a pressure on two, sodium with its printed range, vitamin D without one. */
async function seed(profile: Record<string, unknown> = { sex: 'male', heightCm: 178, birthYear: 1975, birthMonth: 5 }) {
  await saveChangedMeasurements({ ...profile, unitSystem: 'si' }, {}, getShownErase());
  for (const [metric, value, day] of [
    ['ldl', 2.9, '2026-04-02'], ['ldl', 3.4, '2026-10-12'], ['hba1c', 36, '2026-10-12'],
    ['weight', 84, '2026-09-20'], ['weight', 81, '2026-10-20'],
  ] as const) await addMeasurement(metric, value, `${day}T00:00:00.000Z`, getShownErase());
  // A blood pressure is both numbers in one write (US-02 AC16).
  await addPressure(132, 84, '2026-09-20T00:00:00.000Z');
  await addPressure(126, 80, '2026-10-20T00:00:00.000Z');
  await seedOpenLabValues([
    { metricName: 'sodium', value: 139, unit: 'mmol/L', referenceLow: 135, referenceHigh: 145, recordedAt: '2026-10-12T00:00:00.000Z', source: 'manual' },
    { metricName: 'vitamin_d', value: 72, unit: 'nmol/L', recordedAt: '2026-10-12T00:00:00.000Z', source: 'manual' },
  ]);
  await flushRoadmapStore();
}

/** The record's own rows, as stored: a blood test is a core lab row (US-66), read as the measurement it was. */
function fileRows(metric: string) {
  const file = JSON.parse(localStorage.getItem('health_roadmap_file_v2')!);
  return (toOldShape(file).measurements as Array<{ id: string; metricType: string; value: number; recordedAt: string; status: string; correctsId: string | null }>)
    .filter(r => r.metricType === metric);
}

async function renderTool() {
  const view = render(<HealthTool />);
  await waitFor(() => expect(view.container.querySelector(phone ? '.md-row' : '.bt-timeline-title')).not.toBeNull());
  return view;
}
const row = (view: ReturnType<typeof render>, name: string) =>
  [...view.container.querySelectorAll<HTMLButtonElement>('.md-row')].find(b => b.querySelector('.md-row-label')?.textContent === name)!;

export { seed, fileRows, renderTool, row };
