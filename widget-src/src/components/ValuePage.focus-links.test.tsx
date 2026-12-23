// @vitest-environment jsdom
/**
 * The value page's links and focus, as the person meets them:
 * - US-73 AC15 (lead M16): the lab eGFR's page links to "Creatinine" only when creatinine has a value.
 * - US-03 AC11 (lead H412): after a refused save, the focus stays on the Add form's Save button.
 * - US-02 AC13 (lead H73, web half): the Add form's systolic moves on to an empty diastolic only.
 *
 * jsdom moves the focus to the body when the focused element leaves the page, as a browser does;
 * it does not blur a button that becomes disabled, as a browser does, so AC11 checks the button
 * is never disabled while it holds the focus.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ApiMeasurement } from '@roadmap/health-core/mappings';
import { localDay } from '@roadmap/health-core/merge';
import type { Refused, SaveTask } from '../lib/matrix-save';
import type { ApiLabValue } from '../lib/api-types';

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
// The chart is not under test: a stand-in, so no chart library loads.
vi.mock('./HistoryPanel', () => ({ TimeSeriesChart: () => <span>Test chart</span>, MixedUnitsNote: () => null }));

import { ValuePage } from './ValuePage';
import type { ValueSubject } from '@roadmap/health-core/plan-rows';

afterEach(cleanup);

type Save = (tasks: SaveTask[], erase?: string) => Promise<Refused>;
const settled = () => act(async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0)); });
const DAY = '2026-08-01';
const row = (id: string, metricType: string, value: number, status: 'active' | 'entered-in-error' = 'active', day = DAY): ApiMeasurement =>
  ({ id, metricType, value, recordedAt: `${day}T00:00:00.000Z`, createdAt: `${day}T00:00:00.000Z`, status });
const labEgfr: ApiLabValue = { id: 'l1', metricName: 'eGFR', value: 72, unit: 'mL/min/1.73m²', referenceLow: 60, referenceHigh: null,
  recordedAt: `${DAY}T00:00:00.000Z`, source: 'lab_import', createdAt: `${DAY}T00:00:00.000Z` };

function held<T>() {
  let open!: (value: T) => void;
  const promise = new Promise<T>((resolve) => { open = resolve; });
  return { promise, open };
}

function page(subject: ValueSubject, history: ApiMeasurement[], extra: { onSave?: Save; labValues?: ApiLabValue[] } = {}) {
  const view = render(<ValuePage tiles={[]} onOpen={() => {}} subject={subject} history={history} labValues={extra.labValues ?? []}
    ctx={{ unitOf: () => 'si' }} onSave={extra.onSave ?? (async () => new Map() as Refused)}
    onClose={() => {}} dirtyRef={{ current: false }}/>);
  return { view };
}

describe('US-73 AC15 (M16): the lab eGFR page\'s Creatinine link', () => {
  const lab = { kind: 'lab' as const, seriesKey: 'egfr' };
  it('shows when creatinine has a value', () => {
    page(lab, [row('c1', 'creatinine', 92)], { labValues: [labEgfr] });
    expect(screen.queryByRole('button', { name: 'Creatinine' })).not.toBeNull();
  });
  it('is not there when creatinine has no value, or only one entered in error', () => {
    const { view } = page(lab, [row('w1', 'weight', 80)], { labValues: [labEgfr] });
    expect(screen.queryByRole('button', { name: 'Creatinine' })).toBeNull();
    view.unmount();
    page(lab, [row('c0', 'creatinine', 92, 'entered-in-error')], { labValues: [labEgfr] });
    expect(screen.queryByRole('button', { name: 'Creatinine' })).toBeNull();
  });
});

describe('US-03 AC11 (H412): the Add form\'s Save button after a refused save', () => {
  it('keeps the focus through the save and after the refusal, and a second press meanwhile sends nothing', async () => {
    const save = held<Refused>();
    const onSave = vi.fn<Save>(() => save.promise);
    const p = page({ kind: 'core', metric: 'waist' }, [], { onSave });
    fireEvent.change(p.view.container.querySelector('form.md-add input[type="text"]')!, { target: { value: '90' } });
    const button = p.view.container.querySelector('.md-add-save') as HTMLButtonElement;
    button.focus();
    await act(async () => { fireEvent.click(button); });
    expect(onSave).toHaveBeenCalledTimes(1);
    // A browser drops the focus from a disabled button: it stays enabled, marked busy for assistive tech.
    expect(button.disabled).toBe(false);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(button);
    await act(async () => { fireEvent.click(button); });
    expect(onSave).toHaveBeenCalledTimes(1);
    await act(async () => { save.open(new Map([[`${localDay(new Date())}|waist`, 'changed']]) as Refused); });
    await settled();
    expect(screen.getByRole('alert')).not.toBeNull();
    expect(button.getAttribute('aria-disabled')).toBe('false');
    expect(document.activeElement).toBe(button);
  });
});

describe('US-02 AC13 (H73, web half): the Add form\'s systolic moves on to the diastolic by health-core\'s rule', () => {
  it('a complete systolic moves the focus to an empty diastolic, never into one that holds text', () => {
    const p = page({ kind: 'bp' }, []);
    const systolic = p.view.container.querySelector('input[aria-label="Systolic (top number)"]') as HTMLInputElement;
    const diastolic = p.view.container.querySelector('input[aria-label="Diastolic (bottom number)"]') as HTMLInputElement;
    systolic.focus();
    fireEvent.change(systolic, { target: { value: '130' } });
    expect(document.activeElement).toBe(diastolic);
    fireEvent.change(diastolic, { target: { value: '85' } });
    systolic.focus();
    fireEvent.change(systolic, { target: { value: '140' } });
    expect(document.activeElement).toBe(systolic);
  });
});

it('AC47 names one pressure pair as a reading', () => {
  const { view } = page({ kind: 'bp' }, [row('s', 'systolic_bp', 130), row('d', 'diastolic_bp', 85)]);
  expect(view.getByText('A trend shows once there is another reading.')).toBeTruthy();
  expect(view.queryByText(/Test chart|Loading chart/)).toBeNull();
});

it('AC47 replaces the chart for a single active day and restores it on the second', async () => {
  const subject = { kind: 'core', metric: 'weight' } as const;
  const first = row('a', 'weight', 75);
  const { view } = page(subject, [first, row('old', 'weight', 76, 'entered-in-error', '2026-07-01')]);
  expect(view.getByText('A trend shows once there is another value.')).toBeTruthy();
  expect(view.queryByText(/Test chart|Loading chart/)).toBeNull();
  view.unmount();
  const next = page(subject, [first, row('b', 'weight', 74, 'active', '2026-08-02')]);
  expect(await next.view.findByText('Test chart')).toBeTruthy();
  expect(next.view.queryByText(/A trend shows/)).toBeNull();
});
