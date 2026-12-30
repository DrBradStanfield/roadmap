// @vitest-environment jsdom
/**
 * US-25 AC39 (lead M21): the web's text number boxes take as typed what the iPhone's take, by
 * health-core's one rule (acceptsTyped, typed-number.ts): a measurement or
 * blood test 5 whole digits and 3 decimals, blood pressure 3 whole digits. A digit past it
 * is not inserted; a second decimal mark stays and the text is refused (US-02 AC4c: "1.2.3" cut to 1.23 is another number); a loaded value past it can still be edited. Text boxes hear a keystroke as
 * React's beforeinput (a keypress here, where jsdom has no TextEvent).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, createEvent, fireEvent, render } from '@testing-library/react';
import { useState } from 'react';
import type { ApiMeasurement } from '@roadmap/health-core/mappings';
import { NumericInputCell } from './NumericInputCell';
import { BpInputCell } from './BpInputCell';
import { LPA_UNITS, UNIT_DEFS, UNIT_SYSTEMS, type MetricType } from '@roadmap/health-core/units';
import { cellDecimalPlaces, cellRange, type CellUnit } from '@roadmap/health-core/cell-unit';
import { acceptsTyped } from '@roadmap/health-core/typed-number';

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
/** A known metric's cell (LDL), or with `free` a free-form lab row's, which has no metric. */
function Cell({ initial = '', free = false }: { initial?: string; free?: boolean }) {
  const [value, setValue] = useState(initial);
  draws.cell++;
  return <NumericInputCell metric={free ? undefined : 'ldl'} display={free ? undefined : 'si'} value={value} onChange={setValue} wrapperClass="test-cell" />;
}

describe('US-25 AC39: the matrix and vitals cells (NumericInputCell)', () => {
  it.each([
    ['123456', '12345'],
    ['5.12345', '5.123'],
    ['99999.999', '99999.999'],
  ])('typing %j keeps %j', (typed, kept) => {
    const input = render(<Cell />).getByRole('textbox') as HTMLInputElement;
    expect(typeText(input, typed)).toBe(kept);
  });

  it.each(['1.2.3', '1,234.5', '5.2.'])('US-02 AC4c: %j typed stays whole and is refused, never cut to another number', (typed) => {
    const view = render(<Cell />);
    const input = view.getByRole('textbox') as HTMLInputElement;
    expect(typeText(input, typed)).toBe(typed);
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(view.getByText('Enter a number')).toBeTruthy();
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

  it('a free-form lab row\'s cell is not held: a count per µL needs six digits', () => {
    const input = render(<Cell free />).getByRole('textbox') as HTMLInputElement;
    expect(typeText(input, '250000')).toBe('250000');
  });
});

describe('US-25 AC39: Add a blood test is not held', () => {
  it('its value box takes six digits, as an "Other test" in any unit may need', () => {
    const view = render(<AddLabTest onAdded={vi.fn()} />);
    fireEvent.click(view.getByRole('button', { name: /add a blood test/i }));
    const input = view.getByLabelText('Result') as HTMLInputElement;
    expect(typeText(input, '250000')).toBe('250000');
  });
});

/** Every metric a guarded box can hold, in every unit it offers: the systems (a field's own unit
 *  included) and Lp(a)'s three. Its largest value and its finest step must be typable, so a metric
 *  given a wider range or a finer step fails here instead of losing a digit as typed. */
describe('US-25 AC39: the rule\'s widths hold every metric a guarded box takes', () => {
  const cases = (Object.keys(UNIT_DEFS) as MetricType[]).flatMap((metric) =>
    [...UNIT_SYSTEMS, ...(metric === 'lpa' ? LPA_UNITS : [])].map((unit) => [metric, unit] as [MetricType, CellUnit]));
  it.each(cases)('%s in %s', (metric, unit) => {
    const field = metric === 'systolic_bp' || metric === 'diastolic_bp' ? 'pressure' : 'value';
    const places = cellDecimalPlaces(metric, unit);
    const { max } = cellRange(metric, unit);
    const largest = (Math.floor(max * 10 ** places) / 10 ** places).toFixed(places);
    expect(acceptsTyped(largest, field)).toBe(true);
    expect(acceptsTyped((10 ** -places).toFixed(places), field)).toBe(true);
  });
});

describe('US-25 AC39: the value page\'s Add form', () => {
  const page = (subject: { kind: 'core'; metric: 'waist' } | { kind: 'bp' }) => {
    const view = render(<ValuePage tiles={[]} onOpen={() => {}} subject={subject} history={[] as ApiMeasurement[]} labValues={[]}
      ctx={{ unitOf: () => 'si' }} onSave={vi.fn()} onClose={() => {}} dirtyRef={{ current: false }}/>);
    return [...view.container.querySelectorAll('form.md-add input[type="text"]')] as HTMLInputElement[];
  };

  it('a value takes a measurement\'s widths; a second decimal mark stays and is refused (US-02 AC4c)', () => {
    const [value] = page({ kind: 'core', metric: 'waist' });
    expect(typeText(value, '123456')).toBe('12345');
    fireEvent.change(value, { target: { value: '' } });
    expect(typeText(value, '9.1234')).toBe('9.123');
    fireEvent.change(value, { target: { value: '' } });
    expect(typeText(value, '9.1.2')).toBe('9.1.2');
    fireEvent.blur(value);
    expect(value.getAttribute('aria-invalid')).toBe('true');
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
    return <BpInputCell nameOf={half => half} sys={sys} dia={dia} onSysChange={setSys} onDiaChange={setDia} onEnter={() => {}}/>;
  }

  it('each half takes three digits', () => {
    const view = render(<Bp />);
    expect(typeText(view.getByLabelText('Diastolic blood pressure') as HTMLInputElement, '8012')).toBe('801');
    expect(typeText(view.getByLabelText('Systolic blood pressure') as HTMLInputElement, '1234')).toBe('123');
  });
});
