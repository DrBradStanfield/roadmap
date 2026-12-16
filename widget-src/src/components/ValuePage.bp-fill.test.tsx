// @vitest-environment jsdom
/**
 * US-03 AC13: on the Blood pressure page, the Add form's day, when it holds a
 * reading (today's as the page opens, or a day picked), shows that reading's
 * two numbers in the untouched boxes, so changing one and pressing "Save
 * correction" corrects it. Before, the boxes stayed empty and the save said
 * "A blood pressure needs both numbers.". Synthetic values.
 */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ApiMeasurement } from '@roadmap/health-core/mappings';
import { localDay } from '@roadmap/health-core/merge';
import { routeTasksToSaves, type Refused, type SaveTask } from '../lib/matrix-save';
import { useHealthToolLifecycle } from '../testing/health-tool-harness';

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('./HistoryPanel', () => ({ TimeSeriesChart: () => null, MixedUnitsNote: () => null }));

import { ValuePage } from './ValuePage';

useHealthToolLifecycle();

const DAY = '2025-06-01';
const OTHER = '2025-06-02';
const row = (id: string, metricType: string, value: number): ApiMeasurement =>
  ({ id, metricType, value, recordedAt: `${DAY}T00:00:00.000Z`, createdAt: `${DAY}T00:00:00.000Z`, status: 'active' });

const HISTORY = [row('s1', 'systolic_bp', 130), row('d1', 'diastolic_bp', 85)];

function bpPage() {
  const onSave = vi.fn(async (_tasks: SaveTask[], _erase?: string): Promise<Refused> => new Map());
  const dirtyRef = { current: false };
  const view = render(<ValuePage tiles={[]} onOpen={() => {}} subject={{ kind: 'bp' }} labValues={[]}
    history={HISTORY}
    ctx={{ grading: { sex: 'male' }, plan: null, unitOf: () => 'si' }} onSave={onSave} onClose={() => {}} dirtyRef={dirtyRef}/>);
  const date = view.container.querySelector('form.md-add input[type="date"]') as HTMLInputElement;
  const sys = screen.getByRole('textbox', { name: 'Systolic (top number)' }) as HTMLInputElement;
  const dia = screen.getByRole('textbox', { name: 'Diastolic (bottom number)' }) as HTMLInputElement;
  return { view, onSave, date, sys, dia, dirtyRef };
}

describe('US-03 AC13: a saved day picked in the Add form brings its reading', () => {
  it('fills both numbers; changing one and saving corrects that day', async () => {
    const { view, onSave, date, sys, dia, dirtyRef } = bpPage();
    fireEvent.change(date, { target: { value: DAY } });
    expect([sys.value, dia.value]).toEqual(['130', '85']);
    // Nothing typed yet: leaving does not ask.
    expect(dirtyRef.current).toBe(false);
    expect(view.getByRole('button', { name: 'Save correction' })).toBeTruthy();
    fireEvent.change(sys, { target: { value: '128' } });
    expect(dirtyRef.current).toBe(true);
    fireEvent.submit(view.container.querySelector('form.md-add')!);
    await vi.waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(onSave.mock.calls[0][0]).toEqual([{
      date: DAY, values: { systolic_bp: 128, diastolic_bp: 85 }, expected: { systolic_bp: 's1', diastolic_bp: 'd1' }, unit: 'si',
    }]);
  });

  it('the form opening on today, which holds a reading, shows its numbers; a reading saved since shows too', async () => {
    const today = localDay(new Date());
    const onSave = vi.fn(async (_tasks: SaveTask[], _erase?: string): Promise<Refused> => new Map());
    const at = (id: string, metricType: string, value: number): ApiMeasurement =>
      ({ id, metricType, value, recordedAt: `${today}T00:00:00.000Z`, createdAt: `${today}T00:00:00.000Z`, status: 'active' });
    const props = (history: ApiMeasurement[]) => ({ tiles: [], onOpen: () => {}, subject: { kind: 'bp' as const }, labValues: [], history,
      ctx: { grading: { sex: 'male' as const }, plan: null, unitOf: () => 'si' as const }, onSave, onClose: () => {}, dirtyRef: { current: false } });
    const view = render(<ValuePage {...props([])}/>);
    const sys = screen.getByRole('textbox', { name: 'Systolic (top number)' }) as HTMLInputElement;
    const dia = screen.getByRole('textbox', { name: 'Diastolic (bottom number)' }) as HTMLInputElement;
    expect([sys.value, dia.value]).toEqual(['', '']);
    view.rerender(<ValuePage {...props([at('s2', 'systolic_bp', 141), at('d2', 'diastolic_bp', 91)])}/>);
    expect([sys.value, dia.value]).toEqual(['141', '91']);
    fireEvent.change(dia, { target: { value: '88' } });
    fireEvent.submit(view.container.querySelector('form.md-add')!);
    await vi.waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0][0][0]).toMatchObject({ date: today, values: { systolic_bp: 141, diastolic_bp: 88 }, expected: { systolic_bp: 's2', diastolic_bp: 'd2' } });
  });

  it('an untouched fill goes when another, empty day is picked', () => {
    const { date, sys, dia } = bpPage();
    fireEvent.change(date, { target: { value: DAY } });
    fireEvent.change(date, { target: { value: OTHER } });
    expect([sys.value, dia.value]).toEqual(['', '']);
  });

  it('a typed number is never paired with another day\'s: the other box empties and Save refuses with the existing words', async () => {
    const { view, onSave, date, sys, dia } = bpPage();
    fireEvent.change(date, { target: { value: OTHER } });
    fireEvent.change(sys, { target: { value: '140' } });
    fireEvent.change(date, { target: { value: DAY } });
    expect([sys.value, dia.value]).toEqual(['140', '']);
    fireEvent.submit(view.container.querySelector('form.md-add')!);
    await vi.waitFor(() => expect(screen.queryByRole('alert')?.textContent).toBe('A blood pressure needs both numbers.'));
    expect(onSave).not.toHaveBeenCalled();
  });

  it('the half left as it was is not rewritten: the save routes one correction, for the half that changed', async () => {
    const { view, onSave, date, sys } = bpPage();
    fireEvent.change(date, { target: { value: DAY } });
    fireEvent.change(sys, { target: { value: '128' } });
    fireEvent.submit(view.container.querySelector('form.md-add')!);
    await vi.waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    const [onInsert, onCorrect, onInsertPair] = [vi.fn(async () => 'ok' as const), vi.fn(async () => 'ok' as const), vi.fn(async () => 'ok' as const)];
    const refused = await routeTasksToSaves(onSave.mock.calls[0][0], HISTORY, onInsert, onCorrect, onInsertPair);
    expect(refused.size).toBe(0);
    expect(onCorrect.mock.calls).toEqual([['s1', 128]]);
    expect(onInsert).not.toHaveBeenCalled();
    expect(onInsertPair).not.toHaveBeenCalled();
  });
});
