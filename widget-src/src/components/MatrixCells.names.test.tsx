// @vitest-environment jsdom
/**
 * US-03 AC19: every typed cell but the blood pressure boxes in the two grids behind "All results as a table" (the
 * blood-test grid and the vitals grid), and a saved value's correction editor, is named by its row's test and its
 * column's day in words, with "New" for the draft column. A name never holds a value (US-13 AC10). Synthetic values.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import type { ApiMeasurement } from '@roadmap/health-core/mappings';
import { longDate } from '@roadmap/health-core/upload-text';
import { BloodTestTimeline } from './BloodTestTimeline';
import { StartingInfoVitals } from './StartingInfoVitals';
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
    onToggleFieldUnit={turnFrom('si')} onSaveBatch={async () => new Map()} onCorrectValue={async () => 'ok'} isSaving={false} grading={{}} hasApiResponse/>);
}

function vitalsGrid() {
  return render(<StartingInfoVitals vitalsHistory={[row('w1', 'weight', 80)]} unitSystem="si" onSave={vi.fn(async () => new Map())}
    onCorrectValue={vi.fn(async () => 'ok' as const)} formStage={4} plan={null} unitOverrides={{}} onToggleFieldUnit={() => {}}/>);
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
