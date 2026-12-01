// @vitest-environment jsdom
/**
 * US-06 AC4c: a recorded medication change whose row id is `__proto__` shows its
 * number when it is chosen. A hand edit or an agent can write that id into the
 * file, and nothing enforces a row id's shape (US-09 AC23). This runs the real chain:
 * a record saved on a real device store, its first change's id then edited in the stored
 * file, the store opened again, and the history lightbox opened on LDL as a
 * "previous value" link opens it. Stand-ins: fetch, the chart library, the
 * build flags and Sentry.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { LocalStorageAdapter } from '../storage/local-storage-adapter';
import { addMeasurement, flushRoadmapStore, initRoadmapStore, openHistoryLightbox, saveMedication, getShownErase } from '../lib/roadmap-data';

type Pin = { label: { display: boolean; content: string } };
type DrawnChart = { options: { plugins: { annotation?: { annotations: Record<string, Pin> } } } };
const chart = vi.hoisted(() => ({ made: [] as DrawnChart[] }));
vi.mock('../lib/build-flags', () => ({ LOCAL_FIRST: true, SHOPIFY_SURFACE: true }));
vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('chart.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('chart.js')>()),
  Chart: class {
    static register() {}
    constructor(_canvas: unknown, config: unknown) { chart.made.push(config as DrawnChart); }
    destroy() {}
    update() {}
  },
}));
import { HistoryLightboxHost } from '../../standalone/history-lightbox';
// Loaded up front, so the lightbox's lazy import resolves without a bundler.
import './HistoryPanel';
import { trackLiveRefresh, stopLiveRefresh } from '../testing/health-tool-harness';

const FILE_KEY = 'health_roadmap_file_v2';

beforeEach(() => {
  localStorage.clear(); sessionStorage.clear();
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('Synthetic test: no network'); }));
  HTMLDialogElement.prototype.showModal ??= function(this: HTMLDialogElement) { this.open = true; };
  trackLiveRefresh();
});
afterEach(async () => {
  cleanup();
  stopLiveRefresh();
  await flushRoadmapStore();
  chart.made.length = 0;
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

/** The numbers the last chart drawn with medication pins shows. */
const shownNumbers = () => {
  const annotation = chart.made.map(c => c.options.plugins.annotation).filter(a => a !== undefined).at(-1);
  if (!annotation) throw new Error('no chart with medication pins was drawn');
  return Object.values(annotation.annotations).filter(pin => pin.label.display).map(pin => pin.label.content);
};

/** A statin start and a dose change saved by the app, then the start's id
 *  changed by hand in the stored file, and the store opened again on it. */
async function recordWithStartId(id: string) {
  await initRoadmapStore(new LocalStorageAdapter());
  expect(await addMeasurement('ldl', 3.4, '2026-08-01T00:00:00.000Z', getShownErase())).toMatchObject({ status: 'inserted' });
  expect(await saveMedication('statin', 'atorvastatin', 20, 'mg', getShownErase())).toBe(true);
  expect(await saveMedication('statin', 'atorvastatin', 40, 'mg', getShownErase())).toBe(true);
  await flushRoadmapStore();
  stopLiveRefresh();
  const file = JSON.parse(localStorage.getItem(FILE_KEY)!);
  const start = file.medicationHistory.find((row: { changeType: string }) => row.changeType === 'started');
  start.id = id;
  localStorage.setItem(FILE_KEY, JSON.stringify(file));
  await initRoadmapStore(new LocalStorageAdapter());
}

async function openLdlHistory() {
  render(<HistoryLightboxHost />);
  act(() => { openHistoryLightbox('ldl'); });
  // The lightbox is a dialog on document.body, outside the render container.
  await waitFor(() => expect(document.querySelectorAll('ol.metric-chart-events button')).toHaveLength(2), { timeout: 10_000 });
  const buttons = [...document.querySelectorAll('ol.metric-chart-events button')];
  const start = buttons.findIndex(b => /Recorded start: Atorvastatin 20mg/.test(b.textContent ?? ''));
  return { start: buttons[start], startNumber: String(start + 1), other: buttons[1 - start], otherNumber: String(2 - start) };
}

describe('US-06 AC4c: a chosen medication change shows its number when its row id names a built-in object property', () => {
  it('US-06 AC4c: a start whose id is "__proto__" shows its number when focused, and only its number', async () => {
    await recordWithStartId('__proto__');
    const { start, startNumber, other, otherNumber } = await openLdlHistory();
    fireEvent.focus(start);
    expect(shownNumbers()).toEqual([startNumber]);
    fireEvent.click(other);
    expect(shownNumbers()).toEqual([otherNumber]);
    fireEvent.click(start);
    expect(shownNumbers()).toEqual([startNumber]);
  });

  it('US-06 AC4c: a start whose id is "__proto__" shows its number when clicked', async () => {
    await recordWithStartId('__proto__');
    const { start, startNumber } = await openLdlHistory();
    fireEvent.click(start);
    expect(shownNumbers()).toEqual([startNumber]);
  });

  it.each(['constructor', 'toString', 'hasOwnProperty'])('control: a start whose id is "%s" shows its number when focused', async (id) => {
    await recordWithStartId(id);
    const { start, startNumber, other, otherNumber } = await openLdlHistory();
    fireEvent.focus(start);
    expect(shownNumbers()).toEqual([startNumber]);
    fireEvent.click(other);
    expect(shownNumbers()).toEqual([otherNumber]);
  });
});
