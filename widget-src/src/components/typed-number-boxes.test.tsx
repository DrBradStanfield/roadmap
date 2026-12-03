// @vitest-environment jsdom
/**
 * US-25 AC39 (lead M21): the web's text number boxes take as typed what the iPhone's take, by
 * health-core's one rule (acceptsTyped, typed-number.ts): one decimal mark, a measurement or
 * blood test 5 whole digits and 3 decimals, blood pressure 3 whole digits. A keystroke past it
 * is not inserted; a loaded value past it can still be edited. Text boxes hear a keystroke as
 * React's beforeinput (a keypress here, where jsdom has no TextEvent).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, createEvent, fireEvent, render } from '@testing-library/react';
import { useState } from 'react';
import type { ApiMeasurement } from '@roadmap/health-core/mappings';
import { NumericInputCell } from './NumericInputCell';
import { BpInputCell } from './BpInputCell';

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../lib/roadmap-data', () => ({ addLabValue: vi.fn(), getShownErase: () => 'e', getEraseIdentity: () => 'e' }));
vi.mock('../lib/server-api', () => ({ trackProductEvent: vi.fn() }));
vi.mock('./HistoryPanel', () => ({ TimeSeriesChart: () => null, MixedUnitsNote: () => null }));
import { AddLabTest } from './AddLabTest';
import { ValuePage } from './ValuePage';

afterEach(cleanup);

/** Fires one keystroke's keypress with the caret at `at` (default: the end); true when the box did not refuse it. */
function pressKey(input: HTMLInputElement, key: string, at: [number, number] = [input.value.length, input.value.length]): boolean {
  input.setSelectionRange(...at);
  const code = key === 'Enter' ? 13 : key.charCodeAt(0);
  const event = createEvent.keyPress(input, { key, charCode: code, which: code, keyCode: code });
  fireEvent(input, event);
  return !event.defaultPrevented;
}

/** Presses one key as a browser does: refused at keypress, or inserted at the caret. */
function typeKey(input: HTMLInputElement, key: string, at: [number, number] = [input.value.length, input.value.length]): boolean {
  if (!pressKey(input, key, at)) return false;
  const value = input.value;
  fireEvent.change(input, { target: { value: value.slice(0, at[0]) + key + value.slice(at[1]) } });
  return true;
}

function typeText(input: HTMLInputElement, text: string) {
  for (const key of text) typeKey(input, key);
  return input.value;
}

const draws = { cell: 0 };
function Cell({ initial = '' }: { initial?: string }) {
  const [value, setValue] = useState(initial);
  draws.cell++;
  return <NumericInputCell value={value} onChange={setValue} wrapperClass="test-cell" />;
}

describe('US-25 AC39: the matrix and vitals cells (NumericInputCell)', () => {
  it.each([
    ['123456', '12345'],
    ['5.12345', '5.123'],
    ['1.2.3', '1.23'],
    ['1,234.5', '1,234'],
    ['99999.999', '99999.999'],
  ])('typing %j keeps %j', (typed, kept) => {
    const input = render(<Cell />).getByRole('textbox') as HTMLInputElement;
    expect(typeText(input, typed)).toBe(kept);
  });

  it('a loaded value past the widths can still be edited', () => {
    const input = render(<Cell initial="123456" />).getByRole('textbox') as HTMLInputElement;
    expect(typeKey(input, '7')).toBe(true);
  });

  it('a key typed over a selection is judged on the text it makes', () => {
    const input = render(<Cell initial="12345" />).getByRole('textbox') as HTMLInputElement;
    expect(typeKey(input, '9', [0, 5])).toBe(true);
    expect(input.value).toBe('9');
    expect(typeKey(input, '9', [0, 0])).toBe(true);
    expect(typeText(input, '999')).toBe('99999');
    expect(typeKey(input, '1', [2, 2])).toBe(false);
  });

  it('a refused key in the middle leaves the text, the caret and the page as they were', () => {
    const input = render(<Cell initial="12345" />).getByRole('textbox') as HTMLInputElement;
    const before = draws.cell;
    expect(typeKey(input, '1', [2, 2])).toBe(false);
    expect([input.value, input.selectionStart, input.selectionEnd]).toEqual(['12345', 2, 2]);
    expect(draws.cell).toBe(before);
  });

  it('Enter is never refused, so a form still submits', () => {
    const input = render(<Cell initial="12345" />).getByRole('textbox') as HTMLInputElement;
    expect(pressKey(input, 'Enter')).toBe(true);
  });

  it('a paste keeps its own message (US-02 AC4)', () => {
    const view = render(<Cell />);
    const input = view.getByRole('textbox') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '1.2.3' } });
    expect(input.value).toBe('1.2.3');
    expect(view.getByText('Enter a number')).toBeTruthy();
  });
});

describe('US-25 AC39: Add a blood test', () => {
  it('the value box takes a measurement\'s widths', () => {
    const view = render(<AddLabTest onAdded={vi.fn()} />);
    fireEvent.click(view.getByRole('button', { name: /add a blood test/i }));
    const input = view.getByLabelText('Value') as HTMLInputElement;
    expect(typeText(input, '123456.7891')).toBe('12345.789');
  });
});

describe('US-25 AC39: the value page\'s Add form', () => {
  const page = (subject: { kind: 'core'; metric: 'waist' } | { kind: 'bp' }) => {
    const view = render(<ValuePage tiles={[]} onOpen={() => {}} subject={subject} history={[] as ApiMeasurement[]} labValues={[]}
      ctx={{ grading: { sex: 'male' }, plan: null, unitOf: () => 'si' }} onSave={vi.fn()} onClose={() => {}} dirtyRef={{ current: false }}/>);
    return [...view.container.querySelectorAll('form.md-add input[type="text"]')] as HTMLInputElement[];
  };

  it('a value takes a measurement\'s widths and one decimal mark', () => {
    const [value] = page({ kind: 'core', metric: 'waist' });
    expect(typeText(value, '123456')).toBe('12345');
    fireEvent.change(value, { target: { value: '' } });
    expect(typeText(value, '9.1.2345')).toBe('9.123');
  });

  // The diastolic first: with it typed, a three-digit systolic does not move on, so a fourth key stays in the box.
  it('each half of a reading takes three digits', () => {
    const [sys, dia] = page({ kind: 'bp' });
    expect(typeText(dia, '8012')).toBe('801');
    expect(typeText(sys, '1234')).toBe('123');
  });
});

describe('US-25 AC39: the vitals grid\'s blood pressure cell (BpInputCell)', () => {
  function Bp() {
    const [sys, setSys] = useState('');
    const [dia, setDia] = useState('');
    return <BpInputCell sys={sys} dia={dia} previewStatus={null} onSysChange={setSys} onDiaChange={setDia} onEnter={() => {}}/>;
  }

  it('each half takes three digits', () => {
    const view = render(<Bp />);
    expect(typeText(view.getByLabelText('Diastolic blood pressure') as HTMLInputElement, '8012')).toBe('801');
    expect(typeText(view.getByLabelText('Systolic blood pressure') as HTMLInputElement, '1234')).toBe('123');
  });
});
