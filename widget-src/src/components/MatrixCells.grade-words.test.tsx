// @vitest-environment jsdom
/**
 * US-62 AC8c: in the two grids behind "All results as a table", each coloured grade mark has the My data rows' words
 * beside it for a screen reader (health-core's `gradeWords`): a saved value, the trend column's latest, and a typed
 * value's preview, which also describes its input. On target, no words, as the rows. Synthetic values.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import type { ApiMeasurement } from '@roadmap/health-core/mappings';
import { BloodTestTimeline } from './BloodTestTimeline';
import { StartingInfoVitals } from './StartingInfoVitals';
import { ValueCell } from './MatrixSavedCells';
import { turnFrom } from '../testing/matrix-gestures';
import { noteDevicePage } from '../lib/storage';

noteDevicePage();
afterEach(() => { cleanup(); localStorage.clear(); });

const at = (day: string) => `${day}T00:00:00.000Z`;
const row = (id: string, metricType: string, value: number, day = '2026-03-01'): ApiMeasurement =>
  ({ id, metricType, value, recordedAt: at(day), createdAt: at(day), status: 'active' }) as ApiMeasurement;

/** The hidden words beside each grade mark in `cell`, in order. */
const words = (cell: Element) =>
  [...cell.querySelectorAll('.bt-status-tick + .hr-sr-only')].map(el => el.textContent!.replace(/^, /, ''));
/** The text a screen reader reads as the box's description: its aria-describedby targets, in order. */
const description = (el: Element) => (el.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean)
  .map(id => document.getElementById(id)?.textContent ?? `(missing #${id})`).join(' | ');
const metricRow = (root: HTMLElement, metric: string) => root.querySelector(`.bt-row[data-metric="${metric}"]`)!;

function bloodGrid(history: ApiMeasurement[], grading: { sex?: 'male' | 'female' } = {}) {
  return render(<BloodTestTimeline bloodTestHistory={history} unitSystem="si" unitOverrides={{}}
    onToggleFieldUnit={turnFrom('si')} onSaveBatch={async () => new Map()} onCorrectValue={async () => 'ok'} isSaving={false} grading={grading} hasApiResponse/>);
}

function vitalsGrid(history: ApiMeasurement[]) {
  return render(<StartingInfoVitals vitalsHistory={history} unitSystem="si" onSave={vi.fn(async () => new Map())}
    onCorrectValue={vi.fn(async () => 'ok' as const)} formStage={4} plan={{ age: 50, idealBodyWeight: 73, heightCm: 178 }}
    unitOverrides={{}} onToggleFieldUnit={() => {}}/>);
}

describe('US-62 AC8c: the grids say each grade in words beside its colour', () => {
  it('blood tests: a saved value far off, a little off and on target, and the trend column\'s latest', () => {
    const view = bloodGrid([row('a', 'ldl', 5.5, '2026-01-10'), row('b', 'ldl', 2.4, '2026-02-10'), row('c', 'ldl', 1.2, '2026-03-01'),
      row('d', 'hdl', 0.8, '2026-03-01')], { sex: 'male' });
    const ldl = metricRow(view.container, 'ldl');
    const saved = [...ldl.querySelectorAll('.bt-cell-clickable')];
    expect(saved.map(words)).toEqual([['high'], ['above optimal'], []]);
    // The marks' colours, so the grades themselves, are as before.
    expect(saved.map(c => c.querySelector('.bt-status-tick')!.className)).toEqual(
      ['bt-status-tick bt-status-bad', 'bt-status-tick bt-status-warn', 'bt-status-tick bt-status-ok']);
    // HDL is better higher: its own words, as the rows say them.
    expect(words(metricRow(view.container, 'hdl').querySelector('.bt-cell-clickable')!)).toEqual(['low']);
    // The trend column grades the latest value (1.2, on target): no words.
    expect(words(ldl.querySelector('.bt-cell-trend')!)).toEqual([]);
    expect(words(metricRow(view.container, 'hdl').querySelector('.bt-cell-trend')!)).toEqual(['low']);
  });

  it('no grade, no words: an HDL with no sex given, a weight with no plan', () => {
    const blood = bloodGrid([row('d', 'hdl', 0.8)]);
    const hdl = metricRow(blood.container, 'hdl').querySelector('.bt-cell-clickable')!;
    expect([hdl.querySelector('.bt-status-tick')!.className, words(hdl)]).toEqual(['bt-status-tick bt-status-none', []]);
    cleanup();
    const vitals = render(<StartingInfoVitals vitalsHistory={[row('w1', 'weight', 100)]} unitSystem="si" onSave={vi.fn(async () => new Map())}
      onCorrectValue={vi.fn(async () => 'ok' as const)} formStage={4} plan={null} unitOverrides={{}} onToggleFieldUnit={() => {}}/>);
    const weight = metricRow(vitals.container, 'weight').querySelector('.bt-cell-clickable')!;
    expect([weight.querySelector('.bt-status-tick')!.className, words(weight)]).toEqual(['bt-status-tick bt-status-none', []]);
  });

  it('a saved value whose cell shows a message instead of its mark says no grade words', async () => {
    const onCorrect = vi.fn(async () => 'changed' as const);
    const view = render(<ValueCell metric="ldl" display="si" grading={{}} value={5.5} rowId="r1" status="bad" pinned={false} onCorrect={onCorrect}/>);
    expect(words(view.container)).toEqual(['high']);
    fireEvent.click(view.getByRole('button'));
    const input = view.container.querySelector<HTMLInputElement>('.bt-cell-correcting input')!;
    fireEvent.change(input, { target: { value: '5.6' } });
    await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }); });
    expect(onCorrect).toHaveBeenCalledOnce();
    expect(view.getByText('This value changed on another device, so your edit was not saved.')).toBeTruthy();
    expect(view.container.querySelector('.bt-status-tick')).toBeNull();
    expect(view.container.querySelector('.hr-sr-only')).toBeNull();
  });

  it('blood tests: the saved value\'s button says its grade after its number, apart from it', () => {
    const view = bloodGrid([row('a', 'ldl', 5.5), row('b', 'ldl', 1.2, '2026-04-01')]);
    expect(view.getByRole('button', { name: '5.5, high' })).toBeTruthy();
    expect(view.getByRole('button', { name: '1.2' })).toBeTruthy();
  });

  it('a typed value\'s preview says its grade and describes its input; on target, nothing', () => {
    const view = bloodGrid([]);
    const cell = metricRow(view.container, 'ldl').querySelector<HTMLInputElement>('.bt-cell-draft input')!;
    fireEvent.change(cell, { target: { value: '5.5' } });
    expect(words(cell.closest('.bt-cell-value')!)).toEqual(['high']);
    expect(description(cell)).toBe('high');
    fireEvent.change(cell, { target: { value: '1.2' } });
    expect(words(cell.closest('.bt-cell-value')!)).toEqual([]);
    expect(description(cell)).toBe('');
  });

  it('vitals: weight against the plan, a saved blood pressure and the trend column', () => {
    const view = vitalsGrid([row('w1', 'weight', 100, '2026-02-10'), row('w2', 'weight', 77, '2026-03-01'),
      row('s1', 'systolic_bp', 165, '2026-03-01'), row('d1', 'diastolic_bp', 95, '2026-03-01')]);
    const weight = metricRow(view.container, 'weight');
    expect([...weight.querySelectorAll('.bt-cell-clickable')].map(words)).toEqual([['above target'], ['outside target']]);
    expect(words(weight.querySelector('.bt-cell-trend')!)).toEqual(['outside target']);
    const bp = [...view.container.querySelectorAll('.bt-row')].find(r => r.querySelector('.bt-value-num--bp'))!;
    expect(words(bp.querySelector('.bt-value-num--bp')!.parentElement!)).toEqual(['high']);
    expect(words(bp.querySelector('.bt-cell-trend')!)).toEqual(['high']);
  });

  it('vitals: a typed blood pressure\'s preview says its grade and describes both inputs', () => {
    const view = vitalsGrid([]);
    const sys = view.getByRole('textbox', { name: 'Systolic blood pressure' });
    const dia = view.getByRole('textbox', { name: 'Diastolic blood pressure' });
    fireEvent.change(sys, { target: { value: '165' } });
    fireEvent.change(dia, { target: { value: '95' } });
    fireEvent.blur(dia);
    expect(words(sys.closest('.bt-vitals-bp-inputs')!.parentElement!)).toEqual(['high']);
    expect([description(sys), description(dia)]).toEqual(['high', 'high']);
  });

  it('vitals: a blood pressure whose mark is held back (a half still being typed, or an error) says no grade words', () => {
    const view = vitalsGrid([]);
    const sys = view.getByRole('textbox', { name: 'Systolic blood pressure' });
    const dia = view.getByRole('textbox', { name: 'Diastolic blood pressure' });
    const cell = sys.closest('.bt-vitals-bp-inputs')!.parentElement!;
    fireEvent.change(dia, { target: { value: '95' } });
    act(() => sys.focus());
    fireEvent.change(sys, { target: { value: '1' } }); // more digits could still give a pair that saves (US-03 AC17)
    expect(cell.querySelector('.bt-status-tick')!.className).toBe('bt-status-tick bt-status-none');
    expect([words(cell), description(sys), description(dia)]).toEqual([[], '', '']);
    fireEvent.change(sys, { target: { value: '300' } });
    act(() => sys.blur());
    expect(cell.querySelector('.bt-input-error-text')).toBeTruthy();
    expect(cell.querySelector('.hr-sr-only')).toBeNull();
  });
});
