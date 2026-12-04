// @vitest-environment jsdom
/**
 * US-02 AC18: a value page's Add box refuses an out-of-range number while it
 * is typed, as the table's cell does: the same words (`validateTypedValue`),
 * the input marked invalid and described by them, a number more digits could
 * still fix held back until the box is left (AC9). Add stays refused, and the
 * refusal shows once. Synthetic values.
 */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { Refused, SaveTask } from '../lib/matrix-save';
import { useHealthToolLifecycle } from '../testing/health-tool-harness';

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('./HistoryPanel', () => ({ TimeSeriesChart: () => null, MixedUnitsNote: () => null }));

import { ValuePage } from './ValuePage';

useHealthToolLifecycle();

function page(subject: { kind: 'core'; metric: 'waist' } | { kind: 'bp' }) {
  const onSave = vi.fn(async (_tasks: SaveTask[], _erase?: string): Promise<Refused> => new Map());
  const view = render(<ValuePage tiles={[]} onOpen={() => {}} subject={subject} labValues={[]} history={[]}
    ctx={{ grading: { sex: 'male' }, plan: null, unitOf: () => 'si' }} onSave={onSave} onClose={() => {}} dirtyRef={{ current: false }}/>);
  const shown = () => [...view.container.querySelectorAll('form.md-add .error-message')].map(e => e.textContent);
  const describedBy = (input: HTMLElement) => document.getElementById(input.getAttribute('aria-describedby') ?? '')?.textContent ?? null;
  return { view, onSave, shown, describedBy };
}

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
