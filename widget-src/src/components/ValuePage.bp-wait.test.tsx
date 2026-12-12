// @vitest-environment jsdom
/**
 * US-03 AC16: the blood pressure page's Add form waits as the grid's boxes do (health-core's `pressureStillSaves`):
 * the box being typed in holds back its range words and the order words while more digits could still give a pair
 * that saves, and the order words show before Add, as in the grid. Synthetic values.
 */
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { PRESSURE_ORDER } from '@roadmap/health-core/validation';
import type { Refused, SaveTask } from '../lib/matrix-save';
import { useHealthToolLifecycle } from '../testing/health-tool-harness';

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('./HistoryPanel', () => ({ TimeSeriesChart: () => null, MixedUnitsNote: () => null }));

import { ValuePage } from './ValuePage';

useHealthToolLifecycle();

function page() {
  const onSave = vi.fn(async (_tasks: SaveTask[], _erase?: string): Promise<Refused> => new Map());
  const view = render(<ValuePage tiles={[]} onOpen={() => {}} subject={{ kind: 'bp' }} labValues={[]} history={[]}
    ctx={{ grading: { sex: 'male' }, plan: null, unitOf: () => 'si' }} onSave={onSave} onClose={() => {}} dirtyRef={{ current: false }}/>);
  const words = () => [...view.container.querySelectorAll('form.md-add .error-message')].map((e) => e.textContent);
  const sys = screen.getByRole('textbox', { name: 'Systolic (top number)' }) as HTMLInputElement;
  const dia = screen.getByRole('textbox', { name: 'Diastolic (bottom number)' }) as HTMLInputElement;
  /** Types `text` into `box` with the focus in it, as a person does. */
  const type = (box: HTMLInputElement, text: string) => { act(() => box.focus()); fireEvent.change(box, { target: { value: text } }); };
  const describedBy = (input: HTMLElement) => document.getElementById(input.getAttribute('aria-describedby') ?? '')?.textContent ?? null;
  return { sys, dia, words, type, describedBy, onSave };
}

describe('US-03 AC16: the value page\'s blood pressure boxes wait by the grid\'s rule', () => {
  it('a top "1" beside a bottom 80 says nothing; leaving it shows the words', () => {
    const { sys, dia, words, type } = page();
    type(dia, '80');
    type(sys, '1');
    expect(words()).toEqual([]);
    act(() => sys.blur());
    expect(words()).toEqual(['Min 60 mmHg', PRESSURE_ORDER]);
  });

  it('a top "100" over a bottom 120 shows the order words before Add, describing both boxes', () => {
    const { sys, dia, words, type, describedBy, onSave } = page();
    type(dia, '120');
    type(sys, '100');
    expect(words()).toEqual([PRESSURE_ORDER]);
    expect(describedBy(sys)).toBe(PRESSURE_ORDER);
    expect(describedBy(dia)).toBe(PRESSURE_ORDER);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('a bottom "15" under 120 shows its range words at once; under 200 it waits until left', () => {
    const { sys, dia, words, type } = page();
    type(sys, '120');
    type(dia, '15');
    expect(words()).toEqual(['Min 40 mmHg']);
    type(sys, '200');
    type(dia, '1');
    type(dia, '15');
    expect(words()).toEqual([]);
    act(() => dia.blur());
    expect(words()).toEqual(['Min 40 mmHg']);
  });

  it('a zero ends the wait', () => {
    const { sys, dia, words, type } = page();
    type(dia, '80');
    type(sys, '0');
    expect(words()).toEqual(['Min 60 mmHg', PRESSURE_ORDER]);
  });

  it('Arabic-Indic digits wait as ASCII ones', () => {
    const { sys, dia, words, type } = page();
    type(dia, '80');
    type(sys, '١');
    expect(sys.value).toBe('1');
    expect(words()).toEqual([]);
  });
});
