// @vitest-environment jsdom
/**
 * US-02 AC11a: in feet and inches, the height boxes are empty once the form
 * holds no height, as after "Delete all my data" (HealthTool's forgetRecord
 * empties the form). Before, they kept the erased height, full to their
 * maxLength, so typing the same height again changed nothing and saved
 * nothing. Synthetic values only.
 */
import { useState } from 'react';
import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { InputPanel } from './InputPanel';
import { withForms } from '../testing/panel-forms';
import { myHealth } from '../testing/my-health-props';
import type { HealthInputs } from '@roadmap/health-core/types';

vi.mock('../lib/server-api', async importOriginal => ({ ...await importOriginal<typeof import('../lib/server-api')>(), trackProductEvent: vi.fn() }));
vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));

afterEach(cleanup);
vi.stubGlobal('matchMedia', (q: string) => ({ matches: !q.includes('max-width'), media: q, addEventListener() {}, removeEventListener() {} }));

/** The onboarding's first question, height and weight, as a new record shows it. */
const props = (inputs: Partial<HealthInputs>, onChange: (field: keyof HealthInputs, value: unknown) => void, unitSystem: 'si' | 'conventional') => withForms({
  ...myHealth(),
  inputs, onChange, errors: {}, unitSystem,
  unitOverrides: {}, onToggleFieldUnit: vi.fn(), previousMeasurements: [], bloodTestHistory: [], vitalsHistory: [],
  labValues: [], onSaveBloodTestBatch: vi.fn(async () => new Map()), medications: [],
  onMedicationChange: vi.fn(), onScreeningChange: vi.fn(), supplements: [], onSupplementChange: vi.fn(), screenings: [],
  onSupplementDelete: vi.fn(), scheduleLongitudinalSave: vi.fn(), flushLongitudinalSave: vi.fn(), isSavingLongitudinal: false,
  hasApiResponse: true, onboarding: { stage: 1 as const, reached: 1 as const, fullForm: false, aboutYouLow: false }, planBasis: null,
}) as unknown as Parameters<typeof InputPanel>[0];

/** The form's heights as sent, and a way to replace the whole form from outside it (an erase, a re-read). */
let sent: Array<number | undefined> = [];
let replaceForm: (next: Partial<HealthInputs>) => void = () => {};
function Panel({ start, unitSystem }: { start: Partial<HealthInputs>; unitSystem: 'si' | 'conventional' }) {
  const [inputs, setInputs] = useState(start);
  replaceForm = setInputs;
  const onChange = (field: keyof HealthInputs, value: unknown) => {
    if (field === 'heightCm') sent.push(value as number | undefined);
    setInputs(prev => ({ ...prev, [field]: value }));
  };
  return <InputPanel {...props(inputs, onChange, unitSystem)}/>;
}

const box = (c: HTMLElement, id: string) => c.querySelector<HTMLInputElement>(`#${id}`)!;
const boxes = (c: HTMLElement) => [box(c, 'heightFeet').value, box(c, 'heightInches').value];
/** One box's keys, as a person types them at the end of what it shows; a full box takes none (its maxLength). */
const typeInto = (input: HTMLInputElement, keys: string) => {
  const next = (input.value + keys).slice(0, input.maxLength);
  if (next !== input.value) fireEvent.change(input, { target: { value: next } });
};
const erase = () => act(() => replaceForm({})); // forgetRecord's setInputs({})

afterEach(() => { sent = []; });

it('US-02 AC11a: after an erase the feet and inches boxes are empty, and 5 ft 10 in typed again is sent', () => {
  const { container: c } = render(<Panel start={{ heightCm: 177.8 }} unitSystem="conventional"/>);
  expect(boxes(c)).toEqual(['5', '10']); // the record's height, shown on load

  erase();
  expect(boxes(c)).toEqual(['', '']);

  typeInto(box(c, 'heightFeet'), '5');
  typeInto(box(c, 'heightInches'), '10');
  expect(boxes(c)).toEqual(['5', '10']);
  expect(sent.at(-1)).toBeCloseTo(177.8, 1);
});

it('US-02 AC11a: a height typed in this tab is emptied by the erase too, and the same height from elsewhere afterwards shows', () => {
  const { container: c } = render(<Panel start={{}} unitSystem="conventional"/>);
  typeInto(box(c, 'heightFeet'), '5');
  typeInto(box(c, 'heightInches'), '10');
  expect(sent.at(-1)).toBeCloseTo(177.8, 1);

  erase();
  expect(boxes(c)).toEqual(['', '']);

  // Another device saves 5 ft 10 in after the erase; the re-read brings it here.
  act(() => replaceForm({ heightCm: sent.at(-1) }));
  expect(boxes(c)).toEqual(['5', '10']);
});

it('US-02 AC11a: both boxes emptied by hand, then the height they last held arrives from elsewhere and shows', () => {
  const { container: c } = render(<Panel start={{}} unitSystem="conventional"/>);
  typeInto(box(c, 'heightFeet'), '5');
  expect(sent.at(-1)).toBeCloseTo(152.4, 1);
  fireEvent.change(box(c, 'heightFeet'), { target: { value: '' } });
  expect(sent.at(-1)).toBeUndefined();

  act(() => replaceForm({ heightCm: 152.4 })); // 5 ft 0 in, as another device saved it
  expect(boxes(c)).toEqual(['5', '0']);
});

it('US-02 AC11 unchanged: emptying both boxes by hand leaves them empty, and a 0 or inches typed alone stay as typed', () => {
  const { container: c } = render(<Panel start={{ heightCm: 177.8 }} unitSystem="conventional"/>);
  fireEvent.change(box(c, 'heightFeet'), { target: { value: '' } });
  expect(boxes(c)).toEqual(['', '10']);
  fireEvent.change(box(c, 'heightInches'), { target: { value: '' } });
  expect(boxes(c)).toEqual(['', '']);
  expect(sent.at(-1)).toBeUndefined();

  typeInto(box(c, 'heightFeet'), '0'); // feet "0": the form's height is 0, not none, so the boxes keep it
  expect(sent.at(-1)).toBe(0);
  expect(boxes(c)).toEqual(['0', '']);
  fireEvent.change(box(c, 'heightFeet'), { target: { value: '' } });
  typeInto(box(c, 'heightInches'), '8');
  expect(boxes(c)).toEqual(['', '8']);
});

it('US-02 AC11a: in cm the box is empty after an erase, as before', () => {
  const { container: c } = render(<Panel start={{ heightCm: 178 }} unitSystem="si"/>);
  expect(box(c, 'heightCm').value).toBe('178');
  erase();
  expect(box(c, 'heightCm').value).toBe('');
});

// US-02 AC23: the feet and inches boxes read Arabic-Indic and Extended Arabic-Indic digits as their ASCII twins, as
// the iPhone's do (US-25 AC39); any other character is still dropped.
it.each([
  ['Arabic-Indic', '٥', '١٠'],
  ['Extended Arabic-Indic', '۵', '۱۰'],
  ['mixed with ASCII', '٥', '1٠'],
])('US-02 AC23: feet and inches typed in %s digits read as 5 ft 10 in', (_name, feet, inches) => {
  const { container: c } = render(<Panel start={{}} unitSystem="conventional"/>);
  typeInto(box(c, 'heightFeet'), feet);
  typeInto(box(c, 'heightInches'), inches);
  expect(boxes(c)).toEqual(['5', '10']);
  expect(sent.at(-1)).toBeCloseTo(177.8, 1);
});

it('US-02 AC23: a character that is no digit is still dropped from the inches', () => {
  const { container: c } = render(<Panel start={{}} unitSystem="conventional"/>);
  typeInto(box(c, 'heightFeet'), '٥');
  fireEvent.change(box(c, 'heightInches'), { target: { value: '١x' } });
  expect(boxes(c)).toEqual(['5', '1']);
});

const keys = (input: HTMLInputElement, text: string) => { for (let n = 1; n <= text.length; n++) fireEvent.change(input, { target: { value: text.slice(0, n) } }); };

it('US-02 AC27: 5.10 typed in cm keeps its words through blur, and only the button enters 177.8', () => {
  const view = render(<Panel start={{}} unitSystem="si"/>);
  const cm = box(view.container, 'heightCm');
  keys(cm, '5.10');
  fireEvent.blur(cm);
  expect(cm.value).toBe('5.10');
  expect(sent.every((v) => v === undefined || v < 50), 'nothing in range is entered').toBe(true);
  fireEvent.click(view.getByRole('button', { name: 'Did you mean 5 feet 10 inches?' }));
  expect(cm.value).toBe('177.8');
  expect(document.activeElement).toBe(cm);
  expect(sent.at(-1)).toBe(177.8);
  expect(view.queryByText(/Did you mean/)).toBeNull();
});

it.each<[string, Partial<HealthInputs>, string]>([
  ['another height arrives', { heightCm: 170 }, '170'],
  ['the record is erased', {}, ''],
])('US-02 AC27: the question and its text go when %s', (_, next, shown) => {
  const view = render(<Panel start={{ heightCm: 178 }} unitSystem="si"/>);
  const cm = box(view.container, 'heightCm');
  keys(cm, '5.9');
  fireEvent.blur(cm);
  expect(view.queryByText(/Did you mean/)).toBeTruthy();
  act(() => replaceForm(next));
  expect(view.queryByText(/Did you mean/)).toBeNull();
  expect(cm.value).toBe(shown);
});

it('US-02 AC27: a height entered in feet shows after the switch back to cm, not the old 5.9', () => {
  const view = render(<Panel start={{}} unitSystem="si"/>);
  keys(box(view.container, 'heightCm'), '5.9');
  fireEvent.blur(box(view.container, 'heightCm'));
  view.rerender(<Panel start={{}} unitSystem="conventional"/>);
  act(() => replaceForm({ heightCm: 185.42 }));
  view.rerender(<Panel start={{}} unitSystem="si"/>);
  expect(view.queryByText(/Did you mean/)).toBeNull();
  expect(box(view.container, 'heightCm').value).toBe('185');
});
