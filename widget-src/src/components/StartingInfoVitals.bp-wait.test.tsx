// @vitest-environment jsdom
/**
 * US-03 AC16: the web's blood pressure boxes (useBpPair, here in the vitals grid's cell) hold back a range message or
 * the order message for the box being typed in while more digits could still give a pair that saves, by health-core's
 * `pressureStillSaves`, as the iPhone's sheet does (US-03 AC14); leaving the box shows them. Synthetic values.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { PRESSURE_ORDER } from '@roadmap/health-core/validation';
import { noteDevicePage } from '../lib/storage';
import { StartingInfoVitals } from './StartingInfoVitals';

noteDevicePage();
afterEach(() => { cleanup(); localStorage.clear(); });

function boxes() {
  const view = render(
    <StartingInfoVitals vitalsHistory={[]} unitSystem="si" onSave={vi.fn()} onCorrectValue={vi.fn()} formStage={4}
      plan={{ age: 50, idealBodyWeight: 73, heightCm: 178 }} unitOverrides={{}} onToggleFieldUnit={() => {}}/>,
  );
  const sys = view.getByRole('textbox', { name: 'Systolic blood pressure' }) as HTMLInputElement;
  const dia = view.getByRole('textbox', { name: 'Diastolic blood pressure' }) as HTMLInputElement;
  const words = () => [...view.container.querySelectorAll('.bt-vitals-bp-inputs + .bt-cell-foot .bt-input-error-text')].map((e) => e.textContent);
  /** Types `text` into `box` with the focus in it, as a person does. */
  const type = (box: HTMLInputElement, text: string) => { act(() => box.focus()); fireEvent.change(box, { target: { value: text } }); };
  return { sys, dia, words, type };
}

describe('US-03 AC16: the box being typed in waits while more digits could still give a pair that saves', () => {
  // Once shown, each box says its own words: the top its range, the bottom the pair's order (US-02 AC8).
  it('a top "1" beside a bottom 80 says nothing; leaving it shows the words', () => {
    const { sys, dia, words, type } = boxes();
    type(dia, '80');
    type(sys, '1');
    expect(words()).toEqual([]);
    expect(sys.getAttribute('aria-invalid')).toBe('false');
    act(() => sys.blur());
    expect(words()).toEqual(['Min 60 mmHg', PRESSURE_ORDER]);
  });

  it.each(['12', '13', '9'])('a top "%s" beside a bottom 80 says nothing while typed in', (top) => {
    const { sys, dia, words, type } = boxes();
    type(dia, '80');
    type(sys, top);
    expect(words()).toEqual([]);
  });

  it('a top "100" over a bottom 120 shows the order words at once', () => {
    const { sys, dia, words, type } = boxes();
    type(dia, '120');
    type(sys, '100');
    expect(words()).toEqual([PRESSURE_ORDER]);
  });

  it('a bottom "15" under 120 shows its range words at once; under 200 it waits until left', () => {
    const { sys, dia, words, type } = boxes();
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

  it('a top "2" over 150 waits; the order words show once the box is left', () => {
    const { sys, dia, words, type } = boxes();
    type(dia, '150');
    type(sys, '2');
    expect(words()).toEqual([]);
    act(() => sys.blur());
    expect(words()).toEqual(['Min 60 mmHg', PRESSURE_ORDER]);
  });

  it.each(['0', '00', '000'])('a zero "%s" ends the wait', (zero) => {
    const { sys, dia, words, type } = boxes();
    type(dia, '80');
    type(sys, zero);
    expect(words()).toEqual(['Min 60 mmHg', PRESSURE_ORDER]);
  });

  it('Arabic-Indic digits wait as ASCII ones', () => {
    const { sys, dia, words, type } = boxes();
    type(dia, '80');
    type(sys, '١');
    expect(sys.value).toBe('1');
    expect(words()).toEqual([]);
    act(() => sys.blur());
    expect(words()).toEqual(['Min 60 mmHg', PRESSURE_ORDER]);
  });

  // US-03 AC17: a box holds three digits, leading zeros counted.
  it.each(['01', '012', '001', '025'])('a full or nearly full top "%s" beside a bottom 80 shows its words at once', (top) => {
    const { sys, dia, words, type } = boxes();
    type(dia, '80');
    type(sys, top);
    expect(words()).toEqual(['Min 60 mmHg', PRESSURE_ORDER]);
  });

  it('a bottom "015" under 200 shows its range words at once', () => {
    const { sys, dia, words, type } = boxes();
    type(sys, '200');
    type(dia, '015');
    expect(words()).toEqual(['Min 40 mmHg']);
  });

  // US-03 AC17: while either half waits, the cell shows no status dot graded from the half-typed pair.
  const dot = (view: HTMLElement) => view.closest('.bt-cell-value')?.querySelector('.bt-status-tick')?.className;
  it('a waiting top "1" over a bottom 80 shows no graded dot; the finished pair does', () => {
    const { sys, dia, type } = boxes();
    type(dia, '80');
    type(sys, '1');
    expect(dot(sys)).toBe('bt-status-tick bt-status-none');
    type(sys, '120');
    expect(dot(sys)).not.toBe('bt-status-tick bt-status-none');
  });

  it('a waiting bottom "8" under a top 120 shows no graded dot; the finished pair does', () => {
    const { sys, dia, type } = boxes();
    type(sys, '120');
    type(dia, '8');
    expect(dot(sys)).toBe('bt-status-tick bt-status-none');
    type(dia, '80');
    expect(dot(sys)).not.toBe('bt-status-tick bt-status-none');
  });

  it('a bottom number longer than the top only grows: the order words show at once', () => {
    const { sys, dia, words, type } = boxes();
    type(sys, '120');
    type(dia, '130');
    expect(words()).toEqual([PRESSURE_ORDER]);
  });
});
