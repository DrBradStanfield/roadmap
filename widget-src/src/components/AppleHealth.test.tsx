// @vitest-environment jsdom
import { appleHealthCards } from '@roadmap/health-core/apple-health-view';
import { vo2MaxBandsFor } from '@roadmap/health-core/vo2max-bands';
import { AppleCards } from './AppleHealth';
import { afterEach, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryAdapter } from '@roadmap/health-core/memory-adapter';
import { APPLE_HEALTH_FILE_NAME, ROADMAP_FILE_NAME } from '@roadmap/health-core/adapter';
import { emptied, turnOn } from '@roadmap/health-core/apple-health-file';
import { initRoadmapStore, recordFileSync } from '../lib/roadmap-data';
import { BACKEND_KEY } from '../lib/storage';
import { bootSignIn, resetSignIn } from '../storage/sign-in-state';
import { trackProductEvent } from '../lib/server-api';
import { seedGuest, settle, stopLiveRefresh, trackLiveRefresh, useHealthToolLifecycle } from '../testing/health-tool-harness';
import { closeSettings, deleteButton, openSettings, settingsShown } from '../testing/settings';
import { HealthTool } from './HealthTool';

vi.mock('../lib/server-api', async original => ({ ...await original<typeof import('../lib/server-api')>(), trackProductEvent: vi.fn() }));
vi.mock('./ChatEmbed', () => ({ ChatEmbed: () => null }));
vi.mock('./ChatSection', () => ({ ChatSection: () => null }));
vi.mock('./HistoryPanel', () => ({ TimeSeriesChart: () => <span>Test chart</span> }));
useHealthToolLifecycle();
afterEach(() => { stopLiveRefresh(); resetSignIn(); });

const at = '2026-01-05T10:00:00Z';
const day = { vo2Max: 30, restingHeartRate: 60, at, g: 1, w: 'A', n: 1, steps: 1234 };
const file = turnOn(emptied('[0,null]'), 'A', '[0,null]');
file.days = { '2026-01-01': day, '2026-01-02': { ...day, steps: 4321, sleep: { asleep: 420, start: at, end: at } } };

async function open(body: object | null, { fallback = false, fails = false, noHeight = false, unfinished = false, lab = false, idle = false } = {}) {
  trackLiveRefresh();
  await seedGuest({ sex: 'female', heightCm: noHeight ? undefined : 165, birthYear: unfinished ? undefined : 1970, birthMonth: 1 }, lab ? [['weight', 70], ['ldl', 3.1]] : [['weight', 70]]);
  const adapter = new MemoryAdapter();  Object.defineProperty(adapter, 'id', { value: 'dropbox' });
  Object.assign(adapter, { sameAccount: () => true });
  await adapter.write(ROADMAP_FILE_NAME, recordFileSync()!, null);
  if (body) await adapter.write(APPLE_HEALTH_FILE_NAME, body, null);
  localStorage.setItem(BACKEND_KEY, 'dropbox');
  bootSignIn({ kind: 'signedIn', provider: 'dropbox' });
  await initRoadmapStore(adapter);
  const read = vi.spyOn(adapter, 'read');
  if (fails) read.mockRejectedValue(new Error('private'));
  const write = vi.spyOn(adapter, 'write');
  const seen: Array<() => void> = [];
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private notify: IntersectionObserverCallback, private options?: IntersectionObserverInit) {}
    observe(target: Element) {
      if (this.options?.rootMargin === '200px 0px' &&
          target.matches(noHeight || unfinished ? '.mh-topics' : '[data-topic="fitness"],[data-topic="sleep"]')) {
        seen.push(() => this.notify([{ target, isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver));
      }
    }
    unobserve() {}
    disconnect() {}
  });
  if (fallback) {
    vi.stubGlobal('IntersectionObserver', undefined);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 3000, 300, 100));
  }
  vi.stubGlobal('scrollTo', vi.fn());
  const view = render(<HealthTool/>);
  await settle();
  const reads = () => read.mock.calls.filter(([name]) => name === APPLE_HEALTH_FILE_NAME).length;
  if (noHeight) expect(document.querySelector('[data-topic="sleep"],[data-topic="fitness"]')).toBeNull();
  if (idle) {
    const count = seen.length;
    expect(count).toBeGreaterThan(0);
    view.rerender(<HealthTool/>);
    expect(seen).toHaveLength(count);
  }
  expect(reads()).toBe(0);
  if (fallback) {
    vi.mocked(Element.prototype.getBoundingClientRect).mockReturnValue(new DOMRect(0, 50, 300, noHeight ? 0 : 100));
    await act(async () => { window.dispatchEvent(new Event('scroll')); });
  } else await act(async () => seen.forEach(show => show()));
  expect(reads()).toBe(1);
  return { reads, read, write };
}

it('US-81 AC8 reads once near either topic, and opens a read-only history', async () => {
  const { reads, write } = await open(file);
  expect(screen.getAllByText('From Apple Health')).toHaveLength(2);
  expect(screen.getAllByText(/^Updated /)).toHaveLength(2);
  const steps = screen.getByRole('button', { name: /Steps.*4,321 steps/ });
  expect(steps.closest('[data-topic="fitness"]')).toBeTruthy();
  fireEvent.click(steps);
  expect(await screen.findByText('Test chart')).toBeTruthy();
  const page = document.querySelector('.md-page')!;
  expect(page.textContent).toContain('From Apple Health');
  expect(page.textContent).toContain('Updated ');
  expect(page.querySelector('input')).toBeNull();
  expect([...page.querySelectorAll('.md-history-value')].map(el => el.textContent)).toEqual(['4,321 steps', '1,234 steps']);
  expect(vi.mocked(trackProductEvent).mock.calls.filter(([name]) => String(name) === 'apple_health_history_opened')).toEqual([['apple_health_history_opened']]);
  expect(reads()).toBe(1);
  expect(write.mock.calls.some(([name]) => name === APPLE_HEALTH_FILE_NAME)).toBe(false);
});

it.each([null, { ...file, days: {} }, { ...file, sharing: emptied('[0,null]').sharing },
  { ...file, meta: { ...file.meta, erasedAt: at } }])('US-81 AC8 hides missing, empty, off or mismatched files %#', async body => {
  await open(body);
  expect(screen.queryByText('From Apple Health')).toBeNull();
});

it.each([true, false])('US-81 AC8 reads near the topics without height, lab present %s', async lab => {
  await open(file, { noHeight: true, lab });
  expect(screen.getAllByText('From Apple Health')).toHaveLength(2);
});

it('US-81 AC8 watches a nearby empty topics container without IntersectionObserver', async () => {
  await open(file, { noHeight: true, fallback: true });
  expect(screen.getAllByText('From Apple Health')).toHaveLength(2);
});

it('US-81 AC8 an unfinished profile sees its days and no plan advice yet', async () => {
  await open(file, { unfinished: true });
  expect(screen.getAllByText('From Apple Health')).toHaveLength(2);
  expect(screen.queryByText('Keep a steady sleep schedule')).toBeNull();
});

it('US-81 AC8 keeps idle observers on rerender', async () => {
  await open(file, { idle: true });
});

it.each(['Settings', 'hidden tab', 'rows'])('US-81 AC8 drops a vanished page under %s', async place => {
  if (place === 'hidden tab') vi.stubGlobal('matchMedia', (q: string) => ({
    matches: q.includes('max-width'), media: q, addEventListener() {}, removeEventListener() {},
  }));
  await open(file);
  fireEvent.click(screen.getByRole('button', { name: /Steps.*4,321 steps/ }));
  if (place !== 'rows') openSettings();
  const back = vi.spyOn(history, 'back');
  localStorage.setItem(BACKEND_KEY, 'google-drive');
  act(() => { window.dispatchEvent(new StorageEvent('storage', { key: BACKEND_KEY })); });
  expect(screen.queryByText('From Apple Health')).toBeNull();
  await waitFor(() => expect(history.state?.hrValuePage).toBeFalsy());
  expect(settingsShown()).toBe(place !== 'rows');
  if (place !== 'rows') closeSettings();
  expect(document.querySelector('.mh-page.md-page-open')).toBeNull();
  expect(screen.getByRole('button', { name: /^Weight/ })).toBeTruthy();
  expect(back).not.toHaveBeenCalled();
});

it('US-81 AC8 leaves the drop to the erase', async () => {
  await open(file);
  fireEvent.click(screen.getByRole('button', { name: /Steps.*4,321 steps/ }));
  vi.stubGlobal('confirm', () => true);
  const back = vi.spyOn(history, 'back');
  const go = vi.spyOn(history, 'go');
  fireEvent.click(deleteButton());
  expect(document.querySelector('.mh-page-host .md-page')).toBeNull();
  expect(back).not.toHaveBeenCalled();
  expect(go).not.toHaveBeenCalled();
  await waitFor(() => expect(history.state?.hrValuePage).toBeFalsy());
  expect(go).toHaveBeenCalledTimes(1);
  expect(document.querySelector('.mh-page.md-page-open')).toBeNull();
});

it('US-81 AC8 shows the iPhone order, returns to the cards and reads the file once', async () => {
  const { reads } = await open(file);
  const labels = (topic: string) => [...document.querySelectorAll(`[data-topic="${topic}"] .md-row-label`)].map(el => el.textContent);
  expect(labels('fitness').slice(0, 3)).toEqual(['VO2 max', 'Resting Heart Rate', 'Steps']);
  expect(labels('sleep')).toContain('Sleep');
  fireEvent.click(screen.getByRole('button', { name: /Resting Heart Rate.*60 bpm/ }));
  fireEvent.click(screen.getByText('‹ Back'));
  await settle();
  fireEvent.click(screen.getByRole('button', { name: /Steps.*4,321 steps/ }));
  expect(reads()).toBe(1);
  expect(vi.mocked(trackProductEvent).mock.calls.filter(([name]) => name === 'apple_health_history_opened')).toHaveLength(2);
});

it('US-81 AC8 waits for a nearby section even without IntersectionObserver', async () => {
  await open(file, { fallback: true });
  expect(screen.getAllByText('From Apple Health')).toHaveLength(2);
});

it('US-81 AC8 a failed read shows nothing', async () => {
  await open(file, { fails: true });
  expect(screen.queryByText('From Apple Health')).toBeNull();
});

it('US-81 AC8, US-56 AC8a puts the band first and keeps the trend without a match', () => {
  const cards = (age: number) => appleHealthCards(file.days, vo2MaxBandsFor('female', age), new Date(at));
  const view = render(<AppleCards cards={cards(40)} open={vi.fn()}/>);
  const row = screen.getByRole('button', { name: /VO2 max.*2.*Above Average.*30\.0 mL\/kg\/min/ });
  expect(row.querySelector('.md-row-value')?.textContent).toBe('Above Average');
  expect(row.querySelectorAll('svg[aria-hidden="true"] rect')).toHaveLength(4);
  expect(row.querySelector('svg circle')).toBeTruthy();
  expect(row.querySelector('path')).toBeNull();
  view.rerender(<AppleCards cards={cards(90)} open={vi.fn()}/>);
  expect(row.querySelector('.md-row-value')?.textContent).toBe('30.0');
  expect(row.querySelector('.md-row-unit')?.textContent).toBe('mL/kg/min');
  expect(row.querySelector('.md-row-trend path')).toBeTruthy();
  expect(row.querySelector('rect')).toBeNull();
});
