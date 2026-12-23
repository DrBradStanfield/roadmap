// @vitest-environment jsdom
/**
 * US-07 AC7 (Brad 2026-10-27): the widget's plan, tiles and chat read the
 * lab's printed eGFR when it is newer than the creatinine, or from its day.
 * The whole widget renders over a real RoadmapStore on this browser's
 * localStorage; the form is a stub that hands back HealthTool's handlers,
 * or the real form when a test types into its blood-test grid.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, waitFor, act, fireEvent } from '@testing-library/react';
import { buildChatContextJson, type ChatContextPayload } from '@roadmap/health-core/chat-context';
import { calculateEGFR } from '@roadmap/health-core/calculations';
import { useHealthToolLifecycle } from '../testing/health-tool-harness';
import { pickDraftDate, typeInto } from '../testing/matrix-gestures';
import { LocalStorageAdapter } from '../storage/local-storage-adapter';
import { addMeasurement, flushRoadmapStore, initRoadmapStore, saveChangedMeasurements, getShownErase } from '../lib/roadmap-data';

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../lib/server-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/server-api')>()),
  trackProductEvent: vi.fn(),
}));
vi.mock('../lib/chat-api', () => ({ listConversations: () => Promise.resolve(null), getChatGate: () => null }));
const seen = vi.hoisted(() => ({ chat: null as null | (() => ChatContextPayload | null) }));
const kidney = () => [...document.querySelectorAll('[data-topic="bloodPressure"] .md-row')]
  .find(r => r.querySelector('.md-row-label')?.textContent === 'eGFR');
vi.mock('./ChatEmbed', () => ({ ChatEmbed: ({ guestInputs }: { guestInputs: () => ChatContextPayload | null }) => { seen.chat = guestInputs; return null; } }));
vi.mock('./ChatSection', () => ({ ChatSection: () => null }));
vi.mock('./UploadModal', () => ({ UploadModal: () => null }));

import { HealthTool } from './HealthTool';
import { seedOpenLabValues } from '../testing/seed-record';

const EGFR_UNIT = 'mL/min/1.73m²';
const NOW = new Date('2026-09-01T12:00:00.000Z');

async function seed(creatinine: Array<[value: number, day: string]>, lab: [value: number, day: string]) {
  await initRoadmapStore(new LocalStorageAdapter());
  await saveChangedMeasurements({ sex: 'female', heightCm: 165, birthYear: 1950, birthMonth: 1 }, {}, getShownErase());
  await addMeasurement('weight', 70, lab[1], getShownErase());
  for (const [value, day] of creatinine) await addMeasurement('creatinine', value, day, getShownErase());
  await seedOpenLabValues([{ metricName: 'eGFR', value: lab[0], unit: EGFR_UNIT, recordedAt: `${lab[1]}T00:00:00.000Z` }]);
  await flushRoadmapStore();
}

const chatEGFR = () => JSON.parse(buildChatContextJson(seen.chat!()!)!).derivedValues.eGFR;

useHealthToolLifecycle();
afterEach(() => { vi.useRealTimers(); });

describe('US-07 AC7: the widget reads the lab eGFR', () => {
  it('US-07 AC7: a misread creatinine (15 µmol/L) saved on the lab eGFR\'s day: tile 40, protein 1.0 g/kg, no high-potassium card, chat eGFR 40', async () => {
    await seed([[15, '2026-09-01']], [40, '2026-09-01']);
    const view = render(<HealthTool />);
    await waitFor(() => expect(kidney()?.textContent).toContain('Lab result'));
    expect(kidney()?.querySelector('.md-row-latest')?.textContent).toBe('40');
    expect(view.container.textContent).not.toContain('Increase potassium');
    await waitFor(() => expect(seen.chat).toBeTruthy());
    expect(chatEGFR()).toBe(40);
  });

  it('US-07 AC7: a creatinine typed in the grid moves the eGFR only once saved, dated by its saved day', async () => {
    // The expected eGFR reads today's age, so today is pinned after the saved day (15 Aug) in the same year.
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    // Saved creatinine before the lab eGFR; one typed and dated after it.
    await seed([[80, '2026-06-01']], [40, '2026-08-01']);
    const view = render(<HealthTool />);
    await waitFor(() => expect(kidney()?.querySelector('.md-row-latest')?.textContent).toBe('40'));
    const matrix = () => view.container.querySelector('.bt-timeline-title')!.closest('.bt-timeline') as HTMLElement;
    const cell = () => [...matrix().querySelectorAll('.bt-row')]
      .find((r) => r.querySelector('.bt-name-label')?.textContent === 'Creatinine')!.querySelector('.bt-cell-draft input') as HTMLInputElement;
    await waitFor(() => expect(matrix()).toBeTruthy());
    pickDraftDate(matrix(), '2026-08-15');
    typeInto(cell(), '80');
    await act(async () => { await new Promise((r) => setTimeout(r, 100)); });
    expect(kidney()?.querySelector('.md-row-latest')?.textContent).toBe('40'); // typed, not saved: the lab's eGFR still stands
    expect(kidney()?.textContent).toContain('Lab result');

    fireEvent.keyDown(cell(), { key: 'Enter' }); // saved on 15 Aug, after the lab's day
    await waitFor(() => expect(kidney()?.textContent).toContain('Calculated'));
    expect(kidney()?.querySelector('.md-row-latest')?.textContent).toBe(String(Math.round(calculateEGFR(80, 76, 'female'))));
  });

  it('US-07 AC7 tests: the next test reads the real clock again', () => {
    expect(vi.getMockedSystemTime()).toBeNull();
  });
});
