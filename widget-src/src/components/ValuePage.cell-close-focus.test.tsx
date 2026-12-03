// @vitest-environment jsdom
/**
 * US-04 AC7a (PR 2441's leads, H411): every close of the saved-value editor asked from the
 * keyboard leaves the focus on the value's cell, and a refused Enter save gives the editor the
 * focus back; a click-away save never pulls it back. A lab test's rows keep the focus across a
 * correction too, kept by the time they were recorded, never by one point per day.
 *
 * jsdom does not drop the focus from a field that becomes disabled, as a browser does, so a test
 * that needs the drop makes it by hand: the focus visits a stand-in that leaves the page.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import type { ApiMeasurement } from '@roadmap/health-core/mappings';
import type { CorrectStatus } from '../storage/roadmap-store';
import type { ApiLabValue } from '../lib/api-types';
import { SAVE_ERRORS } from '../lib/value-cell-state';

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
// The chart is not under test: a stand-in, so no chart library loads.
vi.mock('./HistoryPanel', () => ({ TimeSeriesChart: () => null, MixedUnitsNote: () => null }));

import { ValuePage } from './ValuePage';
import type { ValueSubject } from '@roadmap/health-core/plan-rows';

afterEach(cleanup);

const weight = (id: string, value: number, day: string): ApiMeasurement =>
  ({ id, metricType: 'weight', value, recordedAt: `${day}T00:00:00.000Z`, createdAt: `${day}T00:00:00.000Z`, status: 'active' });
const HISTORY = [weight('w2', 80, '2026-08-02'), weight('w1', 82, '2026-08-01')];

/** The browser's drop of the focus as the editor is disabled, which jsdom does not do. */
function dropFocusToBody() {
  const standIn = document.body.appendChild(document.createElement('button'));
  standIn.focus();
  standIn.remove();
  expect(document.activeElement).toBe(document.body);
}

function page(subject: ValueSubject, history: ApiMeasurement[], labValues: ApiLabValue[] = []) {
  let answer: (status: CorrectStatus) => void = () => {};
  const onCorrect = vi.fn((..._args: [string, number, string]) => new Promise<CorrectStatus>((resolve) => { answer = resolve; }));
  const props = (h: ApiMeasurement[], l: ApiLabValue[]) => ({
    tiles: [], onOpen: () => {}, subject, history: h, labValues: l,
    ctx: { grading: { sex: 'male' as const }, plan: null, unitOf: () => 'si' as const }, onSave: vi.fn(), onCorrect,
    onClose: () => {}, dirtyRef: { current: false },
  });
  const view = render(<ValuePage {...props(history, labValues)}/>);
  const rows = () => [...view.container.querySelectorAll('.md-history-row')] as HTMLLIElement[];
  const cell = (i: number) => rows()[i].querySelector('.bt-cell-clickable') as HTMLButtonElement | null;
  /** Row i's value opened and `text` typed; hands back the editor, which holds the focus. */
  const openAndType = (i: number, text?: string) => {
    fireEvent.click(cell(i)!);
    const input = rows()[i].querySelector('.bt-cell-correcting input') as HTMLInputElement;
    expect(document.activeElement).toBe(input);
    if (text !== undefined) fireEvent.change(input, { target: { value: text } });
    return input;
  };
  /** The correction answers; `reread` first, as HealthTool reads the record again on an ok. */
  const lands = (status: CorrectStatus, reread?: { history?: ApiMeasurement[]; labValues?: ApiLabValue[] }) => act(async () => {
    if (reread) view.rerender(<ValuePage {...props(reread.history ?? history, reread.labValues ?? labValues)}/>);
    answer(status);
  });
  return { rows, cell, openAndType, lands, onCorrect };
}

const weightPage = () => page({ kind: 'core', metric: 'weight' }, HISTORY);

describe('US-04 AC7a: closes asked from the keyboard leave the focus on the cell', () => {
  it('Escape', () => {
    const p = weightPage();
    fireEvent.keyDown(p.openAndType(1, '81'), { key: 'Escape' });
    expect(document.activeElement).toBe(p.cell(1));
    expect(p.cell(1)?.textContent).toContain('82');
  });

  it('Enter on a value that saves nothing writes nothing', () => {
    const p = weightPage();
    fireEvent.keyDown(p.openAndType(1), { key: 'Enter' });
    expect(p.onCorrect).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(p.cell(1));
  });

  it('a `changed` refusal of an Enter save: the cell says so and holds the focus, dropped or not', async () => {
    const p = weightPage();
    fireEvent.keyDown(p.openAndType(1, '81'), { key: 'Enter' });
    dropFocusToBody();
    await p.lands('changed');
    expect(p.cell(1)?.textContent).toContain(SAVE_ERRORS.changed);
    expect(document.activeElement).toBe(p.cell(1));
  });
});

describe('US-04 AC7a: a refused Enter save gives the editor the focus back', () => {
  it('the focus dropped to the body as the editor was disabled goes back to the open editor', async () => {
    const p = weightPage();
    const input = p.openAndType(1, '81');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(input.disabled).toBe(true);
    dropFocusToBody();
    await p.lands('error');
    expect(p.rows()[1].querySelector('.bt-cell-correcting input')).toBe(input);
    expect(input.value).toBe('81');
    expect(document.activeElement).toBe(input);
    expect(p.rows()[1].textContent).toContain(SAVE_ERRORS.error);
  });

  it('a focus the person moved elsewhere during the save stays there', async () => {
    const p = weightPage();
    fireEvent.keyDown(p.openAndType(1, '81'), { key: 'Enter' });
    const other = p.cell(0)!;
    other.focus();
    await p.lands('error');
    expect(document.activeElement).toBe(other);
  });
});

describe('US-04 AC7a: a click-away save never pulls the focus back', () => {
  // The click-away save runs 150 ms after the editor loses the focus (WAIT_MS.delay).
  const clickAwaySaves = (p: ReturnType<typeof weightPage>) => act(async () => {
    await new Promise((r) => setTimeout(r, 200));
    expect(p.onCorrect).toHaveBeenCalledWith('w1', 81, expect.any(String));
  });

  for (const status of ['changed', 'error'] as const) {
    it(`to another control, refused ${status}: the focus stays on that control`, async () => {
      const p = weightPage();
      p.openAndType(1, '81');
      const other = p.cell(0)!;
      other.focus();
      await clickAwaySaves(p);
      await p.lands(status);
      expect(document.activeElement).toBe(other);
    });

    it(`to the page itself, refused ${status}: the focus stays on the page`, async () => {
      const p = weightPage();
      p.openAndType(1, '81');
      dropFocusToBody();
      await clickAwaySaves(p);
      await p.lands(status);
      expect(document.activeElement).toBe(document.body);
    });
  }
});

describe('US-04 AC7a: a lab test\'s rows keep the focus across a correction', () => {
  const ferritin = (id: string, value: number, recordedAt: string, createdAt = recordedAt): ApiLabValue =>
    ({ id, metricName: 'ferritin', value, unit: 'ug/L', referenceLow: 30, referenceHigh: 400, recordedAt, source: 'lab_import', createdAt });
  // Two results on one day, at different times: one point per day is never assumed.
  const MORNING = '2026-08-01T08:00:00.000Z';
  const EVENING = '2026-08-01T18:00:00.000Z';
  const labs = [ferritin('f1', 50, MORNING), ferritin('f2', 60, EVENING)];

  it('an ok Enter save puts the focus on the corrected result, which the record\'s new row now shows', async () => {
    const p = page({ kind: 'lab', seriesKey: 'ferritin' }, [], labs);
    // Newest first: the evening result is row 0, the morning one row 1.
    expect(p.cell(1)?.textContent).toContain('50');
    fireEvent.keyDown(p.openAndType(1, '55'), { key: 'Enter' });
    expect(p.onCorrect).toHaveBeenCalledWith('f1', 55, expect.any(String));
    // The correction appends a new row at the same time and drops the old one from the page.
    await p.lands('ok', { labValues: [ferritin('f1b', 55, MORNING, '2026-08-03T00:00:00.000Z'), labs[1]] });
    expect(p.cell(1)?.textContent).toContain('55');
    expect(document.activeElement).toBe(p.cell(1));
    expect(p.cell(0)?.textContent).toContain('60');
  });
});
