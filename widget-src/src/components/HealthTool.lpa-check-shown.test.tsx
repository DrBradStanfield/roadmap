// @vitest-environment jsdom
// US-05 AC3b: the Lp(a) question can be seen without opening the results table.
// Whole widget over a real RoadmapStore, with the stylesheet that hides My health under a value page. Synthetic data only.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, waitFor, within } from '@testing-library/react';
import { MemoryAdapter, MemoryCloud } from '@roadmap/health-core/memory-adapter';
import { toOldShape } from '@roadmap/health-core/blood-tests';
import { STYLES_TEXT } from '../testing/styles-text';
import { LocalStorageAdapter } from '../storage/local-storage-adapter';
import { BACKEND_KEY } from '../storage/web-record-host';
import { addMeasurement, flushRoadmapStore, getShownErase, initRoadmapStore, saveChangedMeasurements } from '../lib/roadmap-data';
import { trackProductEvent } from '../lib/server-api';
import { chosenRecord, LPA_CHECK_KEPT_KEY } from '../lib/storage';
import { openSettings, settingsShown } from '../testing/settings';
import { recordOnDisk, showTables, stopLiveRefresh, trackLiveRefresh, useHealthToolLifecycle, wait } from '../testing/health-tool-harness';

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../lib/server-api', async original => ({ ...(await original<typeof import('../lib/server-api')>()), trackProductEvent: vi.fn() }));
vi.mock('../lib/chat-api', () => ({ listConversations: () => Promise.resolve(null), getChatGate: () => null }));
vi.mock('./ChatEmbed', () => ({ ChatEmbed: () => null }));
const drawn = vi.hoisted(() => ({ cholesterol: 0 }));
vi.mock('./MyDataRows', async original => {
  const real = await original<typeof import('./MyDataRows')>();
  return { ...real, MetricRows: (props: Parameters<typeof real.MetricRows>[0]) => {
    if (props.rows[0].label === 'ApoB') drawn.cholesterol++; // the Cholesterol card's first row
    return <real.MetricRows {...props}/>;
  } };
});

import { HealthTool } from './HealthTool';

useHealthToolLifecycle({ fakeTimers: true });
const css = document.createElement('style');
css.textContent = STYLES_TEXT;
beforeEach(() => { document.head.append(css); trackLiveRefresh(); });
afterEach(() => { stopLiveRefresh(); css.remove(); });

const inView = (el: Element | null): boolean => !el || (getComputedStyle(el).display !== 'none' && !el.matches('details:not([open])') && inView(el.parentElement));
const asked = () => [...document.querySelectorAll<HTMLElement>('.lpa-check')].filter(inView);
const place = () => asked().map(n => (n.closest('.md-page') ? 'page' : n.closest('.bt-timeline') ? 'table' : n.closest<HTMLElement>('.mh-topic')?.dataset.topic));
const press = async (name: string | RegExp, within_: HTMLElement = document.body) => { fireEvent.click(within(within_).getAllByRole('button', { name })[0]); await wait(700); };
const answers = () => vi.mocked(trackProductEvent).mock.calls.filter(([name]) => name === 'lpa_check_answered').map(([, meta]) => meta);
const MG_DL = 'My report says 156 mg/dL (saves 390 nmol/L)', KEEP = 'Neither of these (keep as saved)';
const IN_TABLE = 'You can also correct any value by clicking it in All results as a table.', ON_PAGE = 'You can also press Correct beside any value below.';
const lastLines = () => asked().map(n => [...n.querySelectorAll('.lpa-check-note:not([aria-live])')].at(-1)!.textContent);
const openPage = (label: RegExp) => press(label, document.querySelector<HTMLElement>('[data-topic="cholesterol"] .md-rows')!);

async function open({ days = ['2026-09-18'], units = 'conventional', cloud = false, phone = false } = {}) {
  if (phone) vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('max-width'), media: q, addEventListener() {}, removeEventListener() {} }));
  localStorage.setItem('health_roadmap_unit_system', units);
  if (cloud) localStorage.setItem(BACKEND_KEY, 'memory');
  vi.setSystemTime(new Date('2026-09-28T04:00:00.000Z')); // the box is labelled mg/L
  await initRoadmapStore(cloud ? new MemoryAdapter(new MemoryCloud()) : new LocalStorageAdapter());
  await saveChangedMeasurements({ sex: 'male', heightCm: 178, birthYear: 1980, birthMonth: 1 }, {}, getShownErase());
  await addMeasurement('weight', 82, '2026-09-01', getShownErase());
  for (const day of days) await addMeasurement('lpa', 37.44, day, getShownErase());
  await flushRoadmapStore();
  vi.setSystemTime(new Date('2026-10-14T00:00:00.000Z'));
  const view = render(<HealthTool/>);
  await waitFor(() => expect(document.querySelector('[data-topic="cholesterol"] .md-row')).toBeTruthy());
  await wait(100);
  return view;
}

describe('US-05 AC3b: the Lp(a) question can be seen with the results table closed', () => {
  it.each([['guest, desktop', {}], ['guest, phone', { phone: true }], ['signed in', { cloud: true }]])('%s: once per result under the Cholesterol rows, in the table, or on the Lp(a) page', async (_, how) => {
    await open({ ...how, days: ['2026-09-18', '2026-09-25'] });
    expect(document.querySelector<HTMLElement>('.md-table')!.hidden).toBe(true);
    expect(place()).toEqual(['cholesterol', 'cholesterol']);
    expect(lastLines()).toEqual([IN_TABLE, IN_TABLE]);
    expect(document.querySelectorAll('.lpa-check')).toHaveLength(2);
    showTables();
    expect(place()).toEqual(['table', 'table']);
    expect(lastLines()).toEqual([IN_TABLE, IN_TABLE]);
    await openPage(/^Lp\(a\)/);
    expect(place()).toEqual(['page', 'page']);
    expect(lastLines()).toEqual([ON_PAGE, ON_PAGE]);
    const correct = within(document.querySelector<HTMLElement>('.md-page')!).getAllByRole('button', { name: /Correct$/ });
    expect(correct.map(b => inView(b) && !!(asked()[1].compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING))).toEqual([true, true]);
    expect(document.querySelectorAll('.lpa-check')).toHaveLength(2);
    await press('‹ Back');
    expect(place()).toEqual(['table', 'table']);
    await press('‹ Show as rows');
    expect(place()).toEqual(['cholesterol', 'cholesterol']);
    await openPage(/^LDL/);
    expect(place()).toEqual([]);
  });

  it.each(['cholesterol', 'page'])('answered on the %s: one correction, one event, and no question anywhere', async where => {
    await open();
    if (where === 'page') await openPage(/^Lp\(a\)/);
    expect(place()).toEqual([where]);
    await press(MG_DL);
    expect(document.activeElement?.className).toContain('lpa-check-status');
    expect(document.activeElement?.textContent).toMatch(/^Saved the result from /); // it stays with nothing left to ask
    const rows = toOldShape(await recordOnDisk()).measurements.filter(m => m.metricType === 'lpa');
    const old = rows.find(m => m.value === 37.44)!;
    expect(rows).toHaveLength(2);
    expect(old.status).toBe('entered-in-error');
    expect(rows).toContainEqual(expect.objectContaining({ value: 390, status: 'active', source: 'manual_correction', correctsId: old.id }));
    expect(answers()).toEqual([{ answer: 'mg/dL' }]);
    if (where === 'page') await press('‹ Back');
    showTables();
    expect(document.querySelectorAll('.lpa-check')).toHaveLength(0);
  });

  it('a kept answer is remembered in each place, and one kept in another tab goes from this one', async () => {
    const view = await open({ days: ['2026-09-18', '2026-09-25'] });
    const [first, second] = asked();
    await press(KEEP, first);
    expect(document.activeElement).toBe(second);
    expect(answers()).toEqual([{ answer: 'keep' }]);
    const kept = JSON.parse(localStorage.getItem(LPA_CHECK_KEPT_KEY)!);
    localStorage.setItem(LPA_CHECK_KEPT_KEY, JSON.stringify([...kept, { id: second.dataset.rowId, erase: getShownErase(), record: chosenRecord() }]));
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key: LPA_CHECK_KEPT_KEY })); });
    expect(asked()).toEqual([]);
    view.unmount();
    render(<HealthTool/>);
    await wait(100);
    await openPage(/^Lp\(a\)/);
    expect(document.querySelectorAll('.lpa-check')).toHaveLength(0);
  });

  it.each(['cholesterol', 'page'])('on the %s the last answer is said where the question was, and holds the focus', async where => {
    await open();
    if (where === 'page') await openPage(/^Lp\(a\)/);
    await press(KEEP);
    expect(document.activeElement?.getAttribute('role')).toBe('status');
    expect(document.activeElement?.textContent).toMatch(/^Kept the result from .* as saved\.$/);
  });

  it('on the page it waits while an Lp(a) value is being corrected', async () => {
    await open();
    await openPage(/^Lp\(a\)/);
    const answer = () => within(asked()[0]).getByRole<HTMLButtonElement>('button', { name: MG_DL });
    await press(/Correct$/);
    expect(answer().disabled).toBe(true);
    fireEvent.keyDown(document.querySelector('.bt-cell-correcting input')!, { key: 'Escape' });
    expect(answer().disabled).toBe(false);
  });

  it('with nothing to ask, a render that changes nothing does not draw the Cholesterol card again', async () => {
    await open({ days: [] });
    expect(asked()).toEqual([]);
    const before = drawn.cholesterol;
    expect(before).toBeGreaterThan(0);
    openSettings();
    await wait(100);
    expect(settingsShown()).toBe(true);
    expect(drawn.cholesterol).toBe(before);
  });

  it('is not asked in SI units, and is not in the printed report', async () => {
    const view = await open({ units: 'si' });
    expect(asked()).toEqual([]);
    view.unmount();
    localStorage.setItem('health_roadmap_unit_system', 'conventional');
    render(<HealthTool/>);
    await wait(100);
    expect(place()).toEqual(['cholesterol']);
    const write = vi.fn<(html: string) => void>();
    vi.stubGlobal('open', () => ({ document: { write, close() {} }, print() {} }));
    await press('Save as PDF');
    const html = write.mock.calls[0][0];
    expect(html).toContain('Lp(a)');
    expect(html).not.toContain('Please check this Lp(a) result');
  });
});
