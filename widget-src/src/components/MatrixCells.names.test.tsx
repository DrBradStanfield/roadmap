// @vitest-environment jsdom
/**
 * US-03 AC19: every typed cell in the two grids behind "All results as a table" (the blood-test grid and the vitals
 * grid), and a saved value's correction editor, is named by its row's test and its column's day in words, with "New"
 * for the draft column. AC19a: a saved value's button too, and the correction boxes of the value page and the
 * additional blood tests. No attribute holds a value (US-13 AC10) or a lab test's name (US-09 AC7l). Synthetic values.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ApiMeasurement } from '@roadmap/health-core/mappings';
import { groupLabValues } from '@roadmap/health-core/lab-series';
import { longDate } from '@roadmap/health-core/upload-text';
import { BloodTestTimeline } from './BloodTestTimeline';
import { StartingInfoVitals } from './StartingInfoVitals';
import { AdditionalLabRows } from './AdditionalLabRows';
import { ValuePage } from './ValuePage';
import { SAVE_ERRORS } from './MatrixSavedCells';
import type { ApiLabValue } from '../lib/api-types';
import { formatShortDate } from '../lib/constants';
import { recordTextInAttributes } from '../testing/no-record-text-in-attributes';
import { turnFrom } from '../testing/matrix-gestures';
import { a11yTextWithDigits } from '../testing/a11y-text';
import { noteDevicePage } from '../lib/storage';

noteDevicePage();
afterEach(() => { cleanup(); localStorage.clear(); });

const DAY = '2026-03-01';
const row = (id: string, metricType: string, value: number): ApiMeasurement =>
  ({ id, metricType, value, recordedAt: `${DAY}T00:00:00.000Z`, createdAt: `${DAY}T00:00:00.000Z`, status: 'active' }) as ApiMeasurement;

/** Every text box's spoken name, as the accessibility tree computes it. */
const textboxNames = (view: ReturnType<typeof render>) => {
  const names: string[] = [];
  view.getAllByRole('textbox', { name: (name: string) => { names.push(name); return true; } });
  return names;
};
/** The draft column's day, as its date box holds it (today unless picked). */
const draftDay = (root: HTMLElement) => root.querySelector<HTMLInputElement>('input[type="date"]')!.value;

function bloodGrid() {
  return render(<BloodTestTimeline bloodTestHistory={[row('r1', 'ldl', 3.2)]} unitSystem="si" unitOverrides={{}}
    onToggleFieldUnit={turnFrom('si')} onSaveBatch={async () => new Map()} onCorrectValue={async () => 'ok'} isSaving={false} hasApiResponse/>);
}

function vitalsGrid() {
  return render(<StartingInfoVitals vitalsHistory={[row('w1', 'weight', 80)]} unitSystem="si" onSave={vi.fn(async () => new Map())}
    onCorrectValue={vi.fn(async () => 'ok' as const)} formStage={4} unitOverrides={{}} onToggleFieldUnit={() => {}}/>);
}

describe('US-03 AC19: the grids name each typed cell by its test and day', () => {
  it('blood-test grid: the New column and an empty saved slot, each named apart, no name empty', () => {
    const view = bloodGrid();
    const today = longDate(draftDay(view.container));
    expect(view.getByRole('textbox', { name: `LDL cholesterol, New, ${today}` })).toBeTruthy();
    expect(view.getByRole('textbox', { name: `HDL cholesterol, New, ${today}` })).toBeTruthy();
    expect(view.getByRole('textbox', { name: 'HDL cholesterol, 1 Mar 2026' })).toBeTruthy();
    const names = textboxNames(view);
    expect(names.length).toBeGreaterThan(2);
    expect(names.filter(n => n.trim() === '')).toEqual([]);
    expect(new Set(names).size).toBe(names.length);
  });

  it('blood-test grid: a saved value\'s correction editor is named by its test and day, never its value', () => {
    const view = bloodGrid();
    fireEvent.click(view.container.querySelector('.bt-cell-clickable')!);
    const editor = view.container.querySelector<HTMLInputElement>('.bt-cell-correcting input')!;
    expect(editor.value).toBe('3.2');
    expect(view.getByRole('textbox', { name: 'LDL cholesterol, 1 Mar 2026' })).toBe(editor);
    expect(a11yTextWithDigits(view.container)).toEqual([]);
  });

  it('vitals grid: weight and waist cells, New and an empty saved slot, each named apart', () => {
    const view = vitalsGrid();
    const today = longDate(draftDay(view.container));
    expect(view.getByRole('textbox', { name: `Weight, New, ${today}` })).toBeTruthy();
    expect(view.getByRole('textbox', { name: `Waist, New, ${today}` })).toBeTruthy();
    expect(view.getByRole('textbox', { name: 'Waist, 1 Mar 2026' })).toBeTruthy();
    const names = textboxNames(view);
    expect(names.filter(n => n.trim() === '')).toEqual([]);
  });

  it('vitals grid: a saved weight\'s correction editor is named by its test and day, never its value', () => {
    const view = vitalsGrid();
    fireEvent.click(view.container.querySelector('.bt-cell-clickable')!);
    const editor = view.container.querySelector<HTMLInputElement>('.bt-cell-correcting input')!;
    expect(editor.value).toBe('80.0');
    expect(view.getByRole('textbox', { name: 'Weight, 1 Mar 2026' })).toBe(editor);
    expect(a11yTextWithDigits(view.container)).toEqual([]);
  });

  it('blood-test grid: the New column\'s name follows the day picked for it', () => {
    const view = bloodGrid();
    fireEvent.change(view.container.querySelector('input[type="date"]')!, { target: { value: '2026-02-10' } });
    expect(view.getByRole('textbox', { name: 'LDL cholesterol, New, 10 Feb 2026' })).toBeTruthy();
  });

  it('vitals grid: the New column\'s name follows the day picked for it', () => {
    const view = vitalsGrid();
    fireEvent.change(view.container.querySelector('input[type="date"]')!, { target: { value: '2026-02-10' } });
    expect(view.getByRole('textbox', { name: 'Weight, New, 10 Feb 2026' })).toBeTruthy();
  });

  it('a typed value never goes into a name: the cell keeps its name while it holds 3.4', () => {
    const view = bloodGrid();
    const today = longDate(draftDay(view.container));
    const cell = view.getByRole('textbox', { name: `LDL cholesterol, New, ${today}` });
    fireEvent.change(cell, { target: { value: '3.4' } });
    expect((cell as HTMLInputElement).value).toBe('3.4');
    expect(view.getByRole('textbox', { name: `LDL cholesterol, New, ${today}` })).toBe(cell);
    expect(a11yTextWithDigits(view.container)).toEqual([]);
  });
});

const LONG = 'Quillmarrow Index Of Many Long Words That A Narrow Column Would Otherwise Cut Short';
const lab = (id: string, metricName: string, value: number, unit: string, day = DAY, at = '00:00'): ApiLabValue =>
  ({ id, metricName, value, unit, referenceLow: null, referenceHigh: null, recordedAt: day && `${day}T${at}:00.000Z`,
    createdAt: `2026-03-02T${at}:00.000Z`, source: 'lab' });
const buttonNames = () => screen.getAllByRole('button').filter(b => b.matches('.bt-cell-clickable')).map(b => {
  let said = '';
  screen.getAllByRole('button', { name: (name, el) => { if (el === b) said = name; return true; } });
  return said;
});
// The value page's own words for the day.
const shown = formatShortDate(DAY);
const idsAreUnique = () => {
  const ids = [...document.querySelectorAll('[id]')].map(el => el.id);
  expect(new Set(ids).size).toBe(ids.length);
};
const page = (subject: Parameters<typeof ValuePage>[0]['subject'], history: ApiMeasurement[], labValues: ApiLabValue[] = []) =>
  <ValuePage subject={subject} history={history} labValues={labValues} tiles={[]} onSave={async () => new Map()} onCorrect={async () => 'ok'}
    ctx={{ unitOf: () => 'si' } as unknown as Parameters<typeof ValuePage>[0]['ctx']} onClose={() => {}} onOpen={() => {}} dirtyRef={{ current: false }}/>;

describe('US-03 AC19a: a saved value\'s button and the box that corrects it say their test and day', () => {
  it('blood-test table: test, day, value, unit; another day apart; the name follows a unit switch and a correction', () => {
    const grid = (us: boolean, value: number) => <BloodTestTimeline unitSystem={us ? 'conventional' : 'si'} unitOverrides={{}}
      bloodTestHistory={[row('r1', 'ldl', value), { ...row('r2', 'ldl', 2.9), recordedAt: '2026-04-05T00:00:00.000Z' }, row('r3', 'lpa', 50)]}
      onToggleFieldUnit={turnFrom('si')} onSaveBatch={async () => new Map()} onCorrectValue={async () => 'ok'} isSaving={false} hasApiResponse/>;
    const view = render(grid(false, 3.2));
    expect(buttonNames()).toEqual(['LDL cholesterol, 1 Mar 2026 3.2 mmol/L', 'LDL cholesterol, 5 Apr 2026 2.9 mmol/L', 'Lp(a), 1 Mar 2026 50 nmol/L']);
    view.rerender(grid(true, 3.2));
    expect(buttonNames()[0]).toBe('LDL cholesterol, 1 Mar 2026 124 mg/dL');
    view.rerender(grid(false, 3.4));
    expect(buttonNames()[0]).toBe('LDL cholesterol, 1 Mar 2026 3.4 mmol/L');
    expect(a11yTextWithDigits(view.container)).toEqual([]);
  });

  it('vitals table: the saved weight\'s button, and the pressure boxes of the New column and an empty day', () => {
    const view = vitalsGrid();
    const today = longDate(draftDay(view.container));
    expect(buttonNames()).toEqual(['Weight, 1 Mar 2026 80.0 kg']);
    for (const half of ['Systolic', 'Diastolic']) for (const day of [`New, ${today}`, '1 Mar 2026'])
      expect(view.getByRole('textbox', { name: `${half} blood pressure, ${day}` })).toBeTruthy();
    idsAreUnique();
  });

  it.each([['a month-only day', '2026-03', 'LDL cholesterol, Mar 2026 3.2 mmol/L'], ['no day', '', 'LDL cholesterol 3.2 mmol/L']])('blood-test table: %s', (_, recordedAt, name) => {
    render(<BloodTestTimeline bloodTestHistory={[{ ...row('r1', 'ldl', 3.2), recordedAt }]} unitSystem="si" unitOverrides={{}}
      onToggleFieldUnit={turnFrom('si')} onSaveBatch={async () => new Map()} onCorrectValue={async () => 'ok'} isSaving={false} hasApiResponse/>);
    expect(buttonNames()).toEqual([name]);
  });

  it('additional blood tests: two tests on one day, one in two units, a long name whole; a refusal joins the name', async () => {
    const view = render(<AdditionalLabRows onCorrect={async () => 'changed'}
      labValues={[lab('a', LONG, 41, 'g/L'), lab('b', LONG, 4.2, 'g/dL', '2026-04-05'), lab('c', 'Brindle Factor', 7, 'U/L'), lab('d', 'INR', 1.2, ''), lab('e', 'Zinnia Factor', 5, '%')]}/>);
    fireEvent.click(view.container.querySelector('.alr-group-header')!);
    expect(buttonNames()).toEqual(['Brindle Factor 1 Mar 2026 7 U/L', 'INR 1 Mar 2026 1.2', `${LONG} 1 Mar 2026 41g/L`, `${LONG} 5 Apr 2026 4.2g/dL`, 'Zinnia Factor 1 Mar 2026 5 %']);
    fireEvent.click(screen.getByRole('button', { name: `${LONG} 1 Mar 2026 41g/L` }));
    const box = screen.getByRole('textbox', { name: `${LONG} 1 Mar 2026` }) as HTMLInputElement;
    expect(box.value).toBe('41');
    expect(recordTextInAttributes(view.container, [LONG, 'Brindle Factor'])).toEqual([]);
    expect(a11yTextWithDigits(view.container)).toEqual([]);
    fireEvent.change(box, { target: { value: '43' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(await screen.findByRole('button', { name: `${LONG} 1 Mar 2026 41g/L ${SAVE_ERRORS.changed}` })).toBeTruthy();
  });

  it('value page: two readings on one day read apart by value, and the box they open is named', () => {
    const labs = [lab('a', LONG, 41, 'g/L'), lab('b', LONG, 43, 'g/L', DAY, '09:00'), lab('c', LONG, 40, 'g/L', '2026-02-10')];
    const { container } = render(page({ kind: 'lab', seriesKey: groupLabValues(labs)[0].series[0].seriesKey }, [], labs));
    expect(buttonNames()).toEqual([`${LONG} ${shown} 43g/L Correct`, `${LONG} ${shown} 41g/L Correct`, `${LONG} ${formatShortDate('2026-02-10')} 40g/L Correct`]);
    fireEvent.click(screen.getByRole('button', { name: `${LONG} ${shown} 41g/L Correct` }));
    expect((screen.getByRole('textbox', { name: `${LONG} ${shown}` }) as HTMLInputElement).value).toBe('41');
    expect(recordTextInAttributes(container, [LONG])).toEqual([]);
  });

  it('one value drawn in the table and on its value page: each is named, and no id is used twice', () => {
    const history = [row('r1', 'ldl', 3.2), { ...row('r0', 'ldl', 3), recordedAt: '2026-02-10T00:00:00.000Z' }];
    render(<>{page({ kind: 'core', metric: 'ldl' }, history)}<BloodTestTimeline bloodTestHistory={history} unitSystem="si" unitOverrides={{}}
      onToggleFieldUnit={turnFrom('si')} onSaveBatch={async () => new Map()} onCorrectValue={async () => 'ok'} isSaving={false} hasApiResponse/></>);
    expect(buttonNames()).toEqual([`LDL cholesterol ${shown} 3.2mmol/L Correct`, `LDL cholesterol ${formatShortDate('2026-02-10')} 3.0mmol/L Correct`, 'LDL cholesterol, 10 Feb 2026 3.0 mmol/L', 'LDL cholesterol, 1 Mar 2026 3.2 mmol/L']);
    idsAreUnique();
    fireEvent.click(screen.getByRole('button', { name: /3\.2mmol\/L Correct$/ }));
    expect(screen.getByRole('textbox', { name: `LDL cholesterol ${shown}` })).toBeTruthy();
  });
});
