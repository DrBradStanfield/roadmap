// @vitest-environment jsdom
/**
 * US-62 AC10d (US-03 AC8): after each `changed` refusal the value page's Add form takes in the rows the
 * save's own re-read brought (a state update queued before the answer, as HealthTool's is). Synthetic values.
 */
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { localDay } from '@roadmap/health-core/merge';
import type { ApiMeasurement } from '@roadmap/health-core/mappings';
import type { Refused, SaveTask } from '../lib/matrix-save';
import { SAVE_ERRORS } from '../lib/value-cell-state';
import { useHealthToolLifecycle } from '../testing/health-tool-harness';

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('./HistoryPanel', () => ({ TimeSeriesChart: () => null, MixedUnitsNote: () => null }));

import { ValuePage } from './ValuePage';

useHealthToolLifecycle();

type Save = (tasks: SaveTask[], erase?: string) => Promise<Refused>;
const today = () => localDay(new Date());
const at = (id: string, metricType: string, value: number, extra: Partial<ApiMeasurement> = {}): ApiMeasurement =>
  ({ id, metricType, value, recordedAt: `${today()}T00:00:00.000Z`, createdAt: `${today()}T00:00:00.000Z`, status: 'active', ...extra });
const answer = (status: 'changed' | 'error', metric: string) => new Map([[`${today()}|${metric}`, status]]) as Refused;
const settled = () => act(async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0)); });

/** The page under a host holding its history, so a save can re-read it as HealthTool does: a state update, then the answer. */
function page(subject: { kind: 'core'; metric: 'waist' } | { kind: 'bp' }, start: ApiMeasurement[] = []) {
  let reread!: (rows: ApiMeasurement[]) => void;
  const saves: Array<{ rows: ApiMeasurement[] | null; status: 'changed' | 'error' | 'ok' }> = [];
  const onSave = vi.fn<Save>(async () => {
    const next = saves.shift()!;
    if (next.rows) reread(next.rows);
    return next.status === 'ok' ? new Map() : answer(next.status, subject.kind === 'bp' ? 'systolic_bp' : subject.metric);
  });
  function Host() {
    const [history, setHistory] = useState<ApiMeasurement[]>(start);
    reread = setHistory;
    return <ValuePage tiles={[]} onOpen={() => {}} subject={subject} history={history} labValues={[]}
      ctx={{ grading: { sex: 'male' }, plan: null, unitOf: () => 'si' }} onSave={onSave} onClose={() => {}} dirtyRef={{ current: false }}/>;
  }
  const view = render(<Host/>);
  const press = async (rows: ApiMeasurement[] | null, status: 'changed' | 'error' | 'ok') => {
    saves.push({ rows, status });
    await act(async () => { fireEvent.submit(view.container.querySelector('form.md-add')!); });
    await settled();
  };
  const note = () => view.container.querySelector('.md-add-note')?.textContent ?? null;
  const button = () => view.container.querySelector('.md-add-save')!.textContent;
  const alert = () => screen.queryByRole('alert')?.textContent ?? null;
  const expected = (call: number) => onSave.mock.calls[call][0][0].expected;
  return { view, onSave, press, note, button, alert, expected, rerender: (rows: ApiMeasurement[]) => act(() => reread(rows)) };
}

describe('US-62 AC10d: a changed refusal takes in the rows the save re-read', () => {
  it('an empty day another device filled, seen only through the save\'s re-read: the note names it and the retry corrects it', async () => {
    const p = page({ kind: 'core', metric: 'waist' });
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '91' } });
    await p.press([at('other-device', 'waist', 95)], 'changed');
    expect(p.expected(0)).toEqual({ waist: null });
    expect(p.alert()).toBe(SAVE_ERRORS.changed);
    expect(p.note()).toBe('This day has 95 cm already. Saving corrects it.');
    expect(p.button()).toBe('Save correction');
    expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('91');
    await p.press(null, 'ok');
    expect(p.expected(1)).toEqual({ waist: 'other-device' });
    expect(p.alert()).toBeNull();
  });

  it('a second and a third press: each refusal takes in its own re-read, so the third press corrects the latest row', async () => {
    const p = page({ kind: 'core', metric: 'waist' });
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '91' } });
    await p.press([at('dev-a', 'waist', 95)], 'changed');
    expect(p.note()).toBe('This day has 95 cm already. Saving corrects it.');
    // Meanwhile a third device corrects 95 to 97: the second press, expecting dev-a, is refused too.
    await p.press([at('dev-a', 'waist', 95, { status: 'entered-in-error' }), at('dev-b', 'waist', 97, { correctsId: 'dev-a' })], 'changed');
    expect(p.expected(1)).toEqual({ waist: 'dev-a' });
    expect(p.alert()).toBe(SAVE_ERRORS.changed);
    expect(p.note()).toBe('This day has 97 cm already. Saving corrects it.');
    await p.press(null, 'ok');
    expect(p.expected(2)).toEqual({ waist: 'dev-b' });
    expect(p.onSave).toHaveBeenCalledTimes(3);
  });

  it('a blood pressure on an empty day, one half filled elsewhere: the note says so and the retry expects that half', async () => {
    const p = page({ kind: 'bp' });
    fireEvent.change(screen.getByRole('textbox', { name: 'Systolic (top number)' }), { target: { value: '124' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Diastolic (bottom number)' }), { target: { value: '78' } });
    await p.press([at('sys-elsewhere', 'systolic_bp', 140)], 'changed');
    expect(p.expected(0)).toEqual({ systolic_bp: null, diastolic_bp: null });
    expect(p.note()).toBe('This day has part of a reading already. Saving corrects it.');
    await p.press(null, 'ok');
    expect(p.expected(1)).toEqual({ systolic_bp: 'sys-elsewhere', diastolic_bp: null });
  });

  it('a blood pressure form left untouched on a held today: the refusal takes in the corrected reading, and the retry keeps the erase shown then (US-03 AC13)', async () => {
    const p = page({ kind: 'bp' }, [at('s1', 'systolic_bp', 130), at('d1', 'diastolic_bp', 85)]);
    const box = (name: string) => (screen.getByRole('textbox', { name }) as HTMLInputElement).value;
    expect([box('Systolic (top number)'), box('Diastolic (bottom number)')]).toEqual(['130', '85']);
    await p.press([at('s1', 'systolic_bp', 130, { status: 'entered-in-error' }), at('s2', 'systolic_bp', 141, { correctsId: 's1' }), at('d1', 'diastolic_bp', 85)], 'changed');
    expect(p.expected(0)).toEqual({ systolic_bp: 's1', diastolic_bp: 'd1' });
    expect(p.note()).toBe('This day has 141/85 mmHg already. Saving corrects it.');
    expect([box('Systolic (top number)'), box('Diastolic (bottom number)')]).toEqual(['141', '85']);
    await p.press(null, 'ok');
    expect(p.expected(1)).toEqual({ systolic_bp: 's2', diastolic_bp: 'd1' });
    expect(p.onSave.mock.calls[1][1]).toBe(p.onSave.mock.calls[0][1]);
  });

  it('after the refusal the rows stay frozen: a later re-read with no press does not move what the form expects (US-03 AC8)', async () => {
    const p = page({ kind: 'core', metric: 'waist' });
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '91' } });
    await p.press([at('dev-a', 'waist', 95)], 'changed');
    await p.rerender([at('dev-a', 'waist', 95, { status: 'entered-in-error' }), at('dev-b', 'waist', 97, { correctsId: 'dev-a' })]);
    await settled();
    expect(p.note()).toBe('This day has 95 cm already. Saving corrects it.');
    await p.press(null, 'changed');
    expect(p.expected(1)).toEqual({ waist: 'dev-a' });
  });

  it('control: a refusal other than changed (a connection error) keeps the rows the form froze (pass)', async () => {
    const p = page({ kind: 'core', metric: 'waist' });
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '91' } });
    await p.press([at('dev-a', 'waist', 95)], 'error');
    expect(p.alert()).toBe(SAVE_ERRORS.error);
    expect(p.note()).toBeNull();
    await p.press(null, 'ok');
    expect(p.expected(1)).toEqual({ waist: null });
  });
});
