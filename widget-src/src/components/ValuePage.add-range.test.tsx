// @vitest-environment jsdom
/**
 * US-02 AC18: a value page's Add box refuses an out-of-range number while it
 * is typed, as the table's cell does: the same words (`validateTypedValue`),
 * the input marked invalid and described by them, a number more digits could
 * still fix held back until the box is left (AC9). Add stays refused, and the
 * refusal shows once. Synthetic values.
 */
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { toCanonicalValue } from '@roadmap/health-core/units';
import type { ApiMeasurement } from '@roadmap/health-core/mappings';
import type { Refused, SaveTask } from '../lib/matrix-save';
import { useHealthToolLifecycle } from '../testing/health-tool-harness';

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('./HistoryPanel', () => ({ TimeSeriesChart: () => null, MixedUnitsNote: () => null }));

import { ValuePage } from './ValuePage';

useHealthToolLifecycle();

function page(subject: { kind: 'core'; metric: 'waist' } | { kind: 'bp' }, history: ApiMeasurement[] = []) {
  const onSave = vi.fn(async (_tasks: SaveTask[], _erase?: string): Promise<Refused> => new Map());
  const view = render(<ValuePage tiles={[]} onOpen={() => {}} subject={subject} labValues={[]} history={history}
    ctx={{ unitOf: () => 'si' }} onSave={onSave} onClose={() => {}} dirtyRef={{ current: false }}/>);
  const shown = () => [...view.container.querySelectorAll('form.md-add .error-message')].map(e => e.textContent);
  const describedBy = (input: HTMLElement) => document.getElementById(input.getAttribute('aria-describedby') ?? '')?.textContent ?? null;
  return { view, onSave, shown, describedBy };
}

it.each(['Add', 'Correct'])('US-03 AC7 holds %s for Edit or an explicit save', async action => {
  const onSave = vi.fn(async () => new Map());
  const onCorrect = vi.fn(async () => 'ok' as const);
  const day = '2026-08-15T00:00:00.000Z';
  const history = [{ id: 'row', metricType: 'ldl', value: 3.2, recordedAt: day, createdAt: day, status: 'active' as const }];
  const view = render(<ValuePage tiles={[]} onOpen={() => {}} subject={{ kind: 'core', metric: 'ldl' }} labValues={[]} history={history}
    ctx={{ unitOf: () => 'conventional' }} onSave={onSave} onCorrect={onCorrect} onClose={() => {}} dirtyRef={{ current: false }}/>);
  const correcting = action === 'Correct';
  if (correcting) fireEvent.click(screen.getByText('Correct'));
  const input = view.container.querySelector<HTMLInputElement>(correcting ? '.md-correction input' : '.md-add input[type=text]')!;
  fireEvent.change(input, { target: { value: '1' } });
  expect(view.container.querySelector('.lpa-check')).toBeNull();
  await act(async () => { fireEvent.click(screen.getByText(correcting ? 'Save' : 'Add')); });
  expect(onSave).not.toHaveBeenCalled();
  expect(onCorrect).not.toHaveBeenCalled();
  expect(input.getAttribute('aria-invalid')).toBe('true');
  expect(document.getElementById(input.getAttribute('aria-describedby')!)?.textContent).toBeTruthy();
  fireEvent.click(screen.getByText('Edit'));
  expect(document.activeElement === input).toBe(true);
  fireEvent.change(input, { target: { value: '3.4' } });
  await act(async () => { fireEvent.click(screen.getByText('Save 3.4 mg/dL')); });
  const expected = toCanonicalValue('ldl', 3.4, 'conventional');
  expect(correcting ? onCorrect : onSave).toHaveBeenCalledTimes(1);
  if (correcting) expect(onCorrect).toHaveBeenCalledWith('row', expected, expect.any(String));
  else expect(onSave).toHaveBeenCalledWith([expect.objectContaining({ values: { ldl: expected } })], expect.any(String));
});

describe('US-02 AC18: the Add box refuses an out-of-range number as it is typed', () => {
  it('a waist of 999 shows "Max 200 cm" before Add; Add stays refused and says it once', async () => {
    const { view, onSave, shown, describedBy } = page({ kind: 'core', metric: 'waist' });
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: '999' } });
    expect(shown()).toEqual(['Max 200 cm']);
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(describedBy(input)).toBe('Max 200 cm');
    fireEvent.submit(view.container.querySelector('form.md-add')!);
    await vi.waitFor(() => expect(screen.queryByRole('alert')?.textContent).toBe('Max 200 cm'));
    expect(shown()).toEqual(['Max 200 cm']);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('a number more digits could fix waits until the box is left', () => {
    const { shown } = page({ kind: 'core', metric: 'waist' });
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: '4' } });
    expect(shown()).toEqual([]);
    expect(input.getAttribute('aria-invalid')).toBe('false');
    fireEvent.blur(input);
    expect(shown()).toHaveLength(1);
    expect(input.getAttribute('aria-invalid')).toBe('true');
    fireEvent.change(input, { target: { value: '45' } });
    expect(shown()).toEqual([]);
  });

  it('a blood pressure half out of range says so on that half as it is typed', () => {
    const { shown, describedBy } = page({ kind: 'bp' });
    const sys = screen.getByRole('textbox', { name: 'Systolic (top number)' });
    const dia = screen.getByRole('textbox', { name: 'Diastolic (bottom number)' });
    fireEvent.change(sys, { target: { value: '999' } });
    expect(shown()).toEqual(['Max 250 mmHg']);
    expect(sys.getAttribute('aria-invalid')).toBe('true');
    expect(describedBy(sys)).toBe('Max 250 mmHg');
    expect(dia.getAttribute('aria-invalid')).toBe('false');
  });
});

// US-02 AC20: a blood pressure half is a whole mmHg. A decimal mark stays in the box and is refused with its message
// (pressureBoxText; Brad 2026-12-29), and Add and Save correction save nothing. Before, a pasted "120.5" saved 120.5, shown as 121.
describe('US-02 AC20: a fraction in a blood pressure half is refused, never saved', () => {
  const DAY = '2026-11-01';
  const row = (id: string, metricType: string, value: number): ApiMeasurement => ({ id, metricType, value, recordedAt: DAY, createdAt: `${DAY}T08:00:00.000Z` });
  const sys = () => screen.getByRole('textbox', { name: 'Systolic (top number)' }) as HTMLInputElement;
  const dia = () => screen.getByRole('textbox', { name: 'Diastolic (bottom number)' }) as HTMLInputElement;
  const fill = (sysText: string, diaText: string) => {
    fireEvent.change(sys(), { target: { value: sysText } });
    fireEvent.change(dia(), { target: { value: diaText } });
  };
  it.each([['120.5', '80'], ['120', '80.5'], ['120,5', '80'], ['12.8', '80'], ['120.0', '80']])('Add: %s / %s stay, say why, and Add saves nothing', async (sysText, diaText) => {
    const { view, onSave, shown } = page({ kind: 'bp' });
    fill(sysText, diaText);
    expect([sys().value, dia().value]).toEqual([sysText, diaText]);
    expect(shown()).toEqual(['Enter a number']);
    fireEvent.submit(view.container.querySelector('form.md-add')!);
    await act(async () => {});
    expect(onSave).not.toHaveBeenCalled();
  });

  it('Save correction: 130.5 over a saved 120/80 stays and is refused; 130 then saves', async () => {
    const { view, onSave } = page({ kind: 'bp' }, [row('s', 'systolic_bp', 120), row('d', 'diastolic_bp', 80)]);
    fireEvent.change(view.container.querySelector('form.md-add input[type="date"]')!, { target: { value: DAY } });
    expect(screen.getByRole('button', { name: 'Save correction' })).toBeTruthy();
    fireEvent.change(sys(), { target: { value: '130.5' } });
    expect([sys().value, dia().value]).toEqual(['130.5', '80']);
    fireEvent.submit(view.container.querySelector('form.md-add')!);
    await act(async () => {});
    expect(onSave).not.toHaveBeenCalled();
    fireEvent.change(sys(), { target: { value: '130' } });
    fireEvent.submit(view.container.querySelector('form.md-add')!);
    await vi.waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0][0][0].values).toEqual({ systolic_bp: 130, diastolic_bp: 80 });
  });

  it('a whole pair still saves as typed', async () => {
    const { view, onSave } = page({ kind: 'bp' });
    fill('120', '80');
    fireEvent.submit(view.container.querySelector('form.md-add')!);
    await vi.waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave.mock.calls[0][0][0].values).toEqual({ systolic_bp: 120, diastolic_bp: 80 });
  });
});
