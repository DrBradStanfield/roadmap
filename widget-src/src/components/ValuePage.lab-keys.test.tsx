// @vitest-environment jsdom
/**
 * US-62 AC57: a lab test's value page works out each result's row key and unit in one
 * pass over the series, with the rule it always had (US-04 AC7a): a result alone at its
 * recorded time is kept by that time, so a correction's new row keeps the element; results
 * recorded at one moment keep their own ids; a mixed-unit series shows each result's unit.
 * Synthetic data only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import type { ApiLabValue } from '../lib/api-types';

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
// The chart is not under test: a stand-in, so no chart library loads.
vi.mock('./HistoryPanel', () => ({ TimeSeriesChart: () => null, MixedUnitsNote: () => <span>Units vary between reports</span> }));

import { ValuePage } from './ValuePage';

afterEach(cleanup);

const T1 = '2026-08-01T08:00:00.000Z';
const T2 = '2026-08-02T08:00:00.000Z';
const lab = (id: string, value: number, unit: string, recordedAt: string): ApiLabValue =>
  ({ id, metricName: 'ferritin', value, unit, referenceLow: 30, referenceHigh: 400, recordedAt, source: 'lab_import', createdAt: recordedAt });
// T1 alone; two results at T2, one in another unit, so the series is mixed.
const LABS = [lab('a1', 50, 'U/L', T1), lab('a2', 60, 'U/L', T2), lab('a3', 70, 'mmol/L', T2)];

function page(labValues: ApiLabValue[]) {
  const props = (l: ApiLabValue[]) => ({
    tiles: [], onOpen: () => {}, subject: { kind: 'lab' as const, seriesKey: 'ferritin' }, history: [], labValues: l,
    ctx: { unitOf: () => 'si' as const }, onSave: vi.fn(), onCorrect: vi.fn(),
    onClose: () => {}, dirtyRef: { current: false },
  });
  const view = render(<ValuePage {...props(labValues)}/>);
  const rows = () => [...view.container.querySelectorAll<HTMLLIElement>('.md-history-row')];
  const rowWith = (text: string) => rows().find((r) => r.querySelector('.bt-cell-clickable')?.textContent?.includes(text))!;
  return { view, rows, rowWith, rerender: (l: ApiLabValue[]) => view.rerender(<ValuePage {...props(l)}/>) };
}

describe('US-62 AC57: a lab page\'s row keys and units, worked out once', () => {
  it('a mixed-unit series shows each result with its own unit', () => {
    const p = page(LABS);
    expect(p.rows()).toHaveLength(3);
    expect(p.rowWith('50').textContent).toContain('U/L');
    expect(p.rowWith('60').textContent).toContain('U/L');
    expect(p.rowWith('70').textContent).toContain('mmol/L');
  });

  it('a result alone at its time keeps its element across a new row; results at one moment are kept by id', () => {
    const p = page(LABS);
    const alone = p.rowWith('50');
    const shared = p.rowWith('60');
    // Corrections append new rows at the same recorded times: a1 by a1b, a2 by a2b.
    p.rerender([lab('a1b', 55, 'U/L', T1), lab('a2b', 65, 'U/L', T2), LABS[2]]);
    expect(p.rowWith('55')).toBe(alone);
    expect(p.rowWith('65')).not.toBe(shared);
    expect(p.rowWith('70').textContent).toContain('mmol/L');
  });
});

it('US-77 AC47 shows the units note even on one day', async () => {
  const { view } = page(LABS.slice(1));
  expect(await view.findByText('Units vary between reports')).toBeTruthy();
  expect(view.queryByText(/A trend shows/)).toBeNull();
});
