// @vitest-environment jsdom
// US-62 AC53: the history charts' chunk loads again after a failed fetch. A browser keeps a module's
// failed fetch failed for that URL, and React keeps a lazy component's failed load, so before this one
// failure left the value page's chart and the history window broken until a reload. Now the next
// opening asks for the chunk again under a new URL (`?retry=<n>`) and draws it; once it has loaded,
// every later opening reuses it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import type { ApiMeasurement } from '@roadmap/health-core/mappings';

vi.mock('../lib/roadmap-data', () => ({ getShownErase: () => '' }));
vi.mock('../lib/server-api', () => ({ trackProductEvent: vi.fn() }));
vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
// The chunk by its own name cannot be fetched, as on a dropped connection.
vi.mock('./HistoryPanel', () => {
  throw new TypeError('Failed to fetch dynamically imported module: https://example.test/assets/health-plan-v2-HistoryPanel.js');
});
// The network: the first ask (by name) fails; an ask under ?retry=n gets the chunk.
const net = vi.hoisted(() => ({ asks: [] as number[] }));
vi.mock('./history-import', async () => {
  const React = await import('react');
  const chunk = {
    TimeSeriesChart: ({ title }: { title: string }) => React.createElement('p', null, `chart ${title}`),
    MixedUnitsNote: () => null,
    HistoryPanel: () => React.createElement('p', null, 'history drawn'),
  };
  return {
    importHistory: (attempt: number) => {
      net.asks.push(attempt);
      return attempt === 0 ? Promise.reject(new TypeError('Failed to fetch dynamically imported module')) : Promise.resolve(chunk);
    },
  };
});

const CHART_TEXT = 'The chart could not load. Check your connection, then reload the page to see it.';
const ldl = (id: string, value: number, day: string) =>
  ({ id, metricType: 'ldl', value, recordedAt: `${day}T00:00:00.000Z`, createdAt: day, source: 'manual' }) as ApiMeasurement;

// Each test is a fresh page load: new modules, so nothing has been asked for yet.
let ValuePage: typeof import('./ValuePage').ValuePage;
let HistoryLightboxHost: typeof import('../../standalone/history-lightbox').HistoryLightboxHost;
const page = () => (
  <ValuePage tiles={[]} onOpen={() => {}} subject={{ kind: 'core', metric: 'ldl' }} history={[ldl('l2', 3.1, '2026-07-01'), ldl('l1', 2.8, '2026-06-01')]} labValues={[]}
    ctx={{ grading: { sex: 'male' }, plan: null, unitOf: () => 'si' }} onSave={vi.fn()} onClose={() => {}} dirtyRef={{ current: false }}/>
);

beforeEach(async () => {
  net.asks.length = 0;
  vi.resetModules();
  ({ ValuePage } = await import('./ValuePage'));
  ({ HistoryLightboxHost } = await import('../../standalone/history-lightbox'));
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('US-62 AC53: the history charts load again after a failed fetch', () => {
  it('a value page opened again after its chart failed asks under ?retry=1 and draws the chart; a third opening reuses it', async () => {
    const first = render(page());
    expect(await screen.findByText(CHART_TEXT)).toBeDefined();
    first.unmount();

    const second = render(page());
    expect(await screen.findByText('chart LDL cholesterol')).toBeDefined();
    expect(screen.queryByText(CHART_TEXT)).toBeNull();
    expect(net.asks).toEqual([0, 1]); // asked by name, then once under ?retry=1
    second.unmount();

    render(page());
    // Drawn on the first frame, with no second fetch.
    expect(screen.getByText('chart LDL cholesterol')).toBeDefined();
    expect(screen.queryByText('Loading chart…')).toBeNull();
    expect(net.asks).toEqual([0, 1]);
  });

  it('the history window opened again after a failed load draws the history', async () => {
    render(<HistoryLightboxHost />);
    const open = () => act(() => { window.dispatchEvent(new CustomEvent('hr:open-history', { detail: { metric: 'ldl' } })); });
    open();
    expect(await screen.findByText('Something went wrong')).toBeDefined();
    act(() => { screen.getByRole('button', { name: 'Close' }).click(); });

    open();
    expect(await screen.findByText('history drawn')).toBeDefined();
    expect(net.asks).toEqual([0, 1]);
  });
});
