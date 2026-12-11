// @vitest-environment jsdom
/**
 * US-03 AC8, AC10, AC13; US-16 AC2a; US-05 AC2: the value page's Add form as the person moves
 * through it: Correct opening a day, typing, leaving a box, a day picked, a unit change, the
 * save landing ok or refused, and another Correct pressed while the form is open. Pins written
 * before the form's draft (the day, the rows it expects, the erase, what was typed and in which
 * unit) became one named state; they hold today's behaviour, every case of it. Synthetic values.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import type { ApiMeasurement } from '@roadmap/health-core/mappings';
import type { CellUnit } from '@roadmap/health-core/cell-unit';
import { localDay } from '@roadmap/health-core/merge';
import type { Refused, SaveTask } from '../lib/matrix-save';

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('./HistoryPanel', () => ({ TimeSeriesChart: () => null, MixedUnitsNote: () => null }));
// The erase the page shows, moved by each test (US-16 AC2a).
const shown = vi.hoisted(() => ({ erase: 'e1' }));
vi.mock('../lib/roadmap-data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/roadmap-data')>()),
  getShownErase: () => shown.erase,
}));

import { ValuePage } from './ValuePage';

afterEach(() => cleanup());

type Save = (tasks: SaveTask[], erase?: string) => Promise<Refused>;
const settled = () => act(async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0)); });
function held<T>() {
  let open!: (value: T) => void;
  const promise = new Promise<T>((resolve) => { open = resolve; });
  return { promise, open };
}

const A = '2026-08-02';
const B = '2026-08-01';
const today = () => localDay(new Date());
const row = (id: string, metricType: string, value: number, day: string): ApiMeasurement =>
  ({ id, metricType, value, recordedAt: `${day}T00:00:00.000Z`, createdAt: `${day}T00:00:00.000Z`, status: 'active' });
const PAIRS = [row('sa', 'systolic_bp', 128, A), row('da', 'diastolic_bp', 82, A), row('sb', 'systolic_bp', 135, B), row('db', 'diastolic_bp', 85, B)];

function page(onSave: Save, { history = PAIRS, subject = { kind: 'bp' } as const as { kind: 'bp' } | { kind: 'core'; metric: 'waist' }, unit = 'si' as CellUnit } = {}) {
  const props = (h: ApiMeasurement[], u: CellUnit) => ({
    tiles: [], onOpen: () => {}, subject, history: h, labValues: [],
    ctx: { grading: { sex: 'male' as const }, plan: null, unitOf: () => u }, onSave, onClose: () => {}, dirtyRef: { current: false },
  });
  const view = render(<ValuePage {...props(history, unit)}/>);
  const q = <T extends Element>(s: string) => view.container.querySelector(s) as unknown as T;
  return {
    view,
    rerender: (h: ApiMeasurement[], u: CellUnit = unit) => view.rerender(<ValuePage {...props(h, u)}/>),
    corrects: () => [...view.container.querySelectorAll('.md-history-correct')] as HTMLButtonElement[],
    form: () => q<HTMLFormElement>('form.md-add'),
    date: () => q<HTMLInputElement>('form.md-add input[type="date"]'),
    sys: () => q<HTMLInputElement>('input[aria-label="Systolic (top number)"]'),
    dia: () => q<HTMLInputElement>('input[aria-label="Diastolic (bottom number)"]'),
    value: () => q<HTMLInputElement>('form.md-add input[inputmode="decimal"]'),
    note: () => q<HTMLElement>('.md-add-note')?.textContent ?? null,
    button: () => q<HTMLButtonElement>('.md-add-save').textContent,
    alert: () => view.queryByRole('alert')?.textContent ?? null,
  };
}
const type = (box: HTMLInputElement, value: string) => fireEvent.change(box, { target: { value } });
const submit = (p: ReturnType<typeof page>) => act(async () => { fireEvent.submit(p.form()); });

describe('the Add form opened, typed, left and switched (US-03 AC10, AC13)', () => {
  it('opens closed on today; Correct opens the day with its pair, the focus in the systolic', () => {
    shown.erase = 'e1';
    const p = page(vi.fn<Save>());
    expect([p.date().value, p.sys().value, p.dia().value]).toEqual([today(), '', '']);
    expect(p.button()).toBe('Add');
    fireEvent.click(p.corrects()[1]);
    expect([p.date().value, p.sys().value, p.dia().value]).toEqual([B, '135', '85']);
    expect(p.button()).toBe('Save correction');
    expect(document.activeElement).toBe(p.sys());
  });

  it('a box left (blur) keeps what was typed', () => {
    const p = page(vi.fn<Save>());
    fireEvent.click(p.corrects()[1]);
    type(p.sys(), '125');
    fireEvent.blur(p.sys());
    expect([p.sys().value, p.dia().value]).toEqual(['125', '85']);
  });

  it('another day\'s Correct while the form is open and typed in drops the typing and opens that day', () => {
    const p = page(vi.fn<Save>());
    fireEvent.click(p.corrects()[1]);
    type(p.sys(), '125');
    fireEvent.click(p.corrects()[0]);
    expect([p.date().value, p.sys().value, p.dia().value]).toEqual([A, '128', '82']);
    expect(document.activeElement).toBe(p.sys());
  });

  it('the same day\'s Correct pressed again keeps what was typed', () => {
    const p = page(vi.fn<Save>());
    fireEvent.click(p.corrects()[1]);
    type(p.sys(), '125');
    fireEvent.click(p.corrects()[1]);
    expect([p.date().value, p.sys().value, p.dia().value]).toEqual([B, '125', '85']);
  });

  it('Correct pressed from a closed form with typing drops the typing', () => {
    const p = page(vi.fn<Save>());
    type(p.sys(), '120');
    fireEvent.click(p.corrects()[0]);
    expect([p.date().value, p.sys().value, p.dia().value]).toEqual([A, '128', '82']);
  });
});

describe('the save landing (US-03 AC10)', () => {
  it('an ok correction closes the form: today again, the boxes on today\'s (empty) day', async () => {
    const onSave = vi.fn<Save>(async () => new Map());
    const p = page(onSave);
    fireEvent.click(p.corrects()[1]);
    type(p.sys(), '125');
    await submit(p);
    await settled();
    expect(onSave.mock.calls[0][0][0]).toMatchObject({ date: B, values: { systolic_bp: 125, diastolic_bp: 85 }, expected: { systolic_bp: 'sb', diastolic_bp: 'db' } });
    expect([p.date().value, p.sys().value, p.dia().value, p.button()]).toEqual([today(), '', '', 'Add']);
  });

  it('an ok Add on a closed form clears it to today', async () => {
    const onSave = vi.fn<Save>(async () => new Map());
    const p = page(onSave);
    fireEvent.change(p.date(), { target: { value: '2026-07-01' } });
    type(p.sys(), '120'); type(p.dia(), '80');
    await submit(p);
    await settled();
    expect(onSave.mock.calls[0][0][0]).toMatchObject({ date: '2026-07-01', expected: { systolic_bp: null, diastolic_bp: null } });
    expect([p.date().value, p.sys().value, p.dia().value]).toEqual([today(), '', '']);
  });

  it('a refused (changed) save keeps the typing and brings the expected rows up to date', async () => {
    const onSave = vi.fn<Save>()
      .mockResolvedValueOnce(new Map([[`${B}|systolic_bp`, 'changed']]) as Refused)
      .mockResolvedValueOnce(new Map());
    const p = page(onSave);
    fireEvent.click(p.corrects()[1]);
    type(p.sys(), '125');
    // Another device corrects the day while the form is open: the form keeps expecting the rows it read.
    const moved = [...PAIRS.slice(0, 2), row('sb2', 'systolic_bp', 140, B), row('db2', 'diastolic_bp', 90, B)];
    p.rerender(moved);
    expect(p.note()).toContain('135/85');
    await submit(p);
    await settled();
    expect(onSave.mock.calls[0][0][0].expected).toEqual({ systolic_bp: 'sb', diastolic_bp: 'db' });
    // The untouched half follows the rows read again (AC13).
    expect([p.sys().value, p.dia().value]).toEqual(['125', '90']);
    expect(p.note()).toContain('140/90');
    await submit(p);
    await settled();
    expect(onSave.mock.calls[1][0][0].expected).toEqual({ systolic_bp: 'sb2', diastolic_bp: 'db2' });
  });

  it('US-03 AC15: the same day\'s Correct pressed during the save: the landing closes the form, and that day\'s Correct then opens it again', async () => {
    const save = held<Refused>();
    const p = page(vi.fn<Save>(() => save.promise));
    fireEvent.click(p.corrects()[1]);
    type(p.sys(), '125');
    await submit(p);
    fireEvent.click(p.corrects()[1]);
    await act(async () => { save.open(new Map()); });
    await settled();
    expect([p.date().value, p.sys().value, p.dia().value, p.button()]).toEqual([today(), '', '', 'Add']);
    fireEvent.click(p.corrects()[1]);
    expect([p.date().value, p.sys().value, p.dia().value, p.button()]).toEqual([B, '135', '85', 'Save correction']);
    expect(document.activeElement).toBe(p.sys());
    // Another day's Correct opens as ever.
    fireEvent.click(p.corrects()[0]);
    expect([p.date().value, p.sys().value]).toEqual([A, '128']);
  });

  it('a save from a closed form landing after Correct opened a day leaves that day open', async () => {
    const save = held<Refused>();
    const p = page(vi.fn<Save>(() => save.promise));
    fireEvent.change(p.date(), { target: { value: '2026-07-01' } });
    type(p.sys(), '120'); type(p.dia(), '80');
    await submit(p);
    fireEvent.click(p.corrects()[0]);
    await act(async () => { save.open(new Map()); });
    await settled();
    expect([p.date().value, p.sys().value, p.dia().value]).toEqual([A, '128', '82']);
  });
});

describe('the rows and the erase the form expects are frozen when entry begins (US-03 AC8, US-16 AC2a)', () => {
  it('a closed form follows the record until typed; the first keystroke freezes the erase', async () => {
    shown.erase = 'e1';
    const onSave = vi.fn<Save>(async () => new Map());
    const p = page(onSave, { history: [] });
    shown.erase = 'e2';
    type(p.sys(), '120');
    shown.erase = 'e3';
    type(p.dia(), '80');
    await submit(p);
    await settled();
    expect(onSave.mock.calls[0][1]).toBe('e2');
  });

  it('an untouched closed form saves under the erase shown at the press', async () => {
    shown.erase = 'e1';
    const onSave = vi.fn<Save>(async () => new Map());
    const p = page(onSave, { history: [row('st', 'systolic_bp', 120, today()), row('dt', 'diastolic_bp', 80, today())] });
    shown.erase = 'e4';
    await submit(p);
    await settled();
    expect(onSave.mock.calls[0][1]).toBe('e4');
    expect(onSave.mock.calls[0][0][0].expected).toEqual({ systolic_bp: 'st', diastolic_bp: 'dt' });
  });

  it('Correct freezes the erase; a day picked and a refusal keep it; after an ok save the next entry takes the new one', async () => {
    shown.erase = 'e1';
    const onSave = vi.fn<Save>()
      .mockResolvedValueOnce(new Map([[`${A}|systolic_bp`, 'changed']]) as Refused)
      .mockResolvedValueOnce(new Map())
      .mockResolvedValueOnce(new Map());
    const p = page(onSave);
    fireEvent.click(p.corrects()[1]);
    shown.erase = 'e2';
    fireEvent.change(p.date(), { target: { value: A } });
    type(p.sys(), '125');
    await submit(p);
    await settled();
    await submit(p);
    await settled();
    expect(onSave.mock.calls.map(c => c[1])).toEqual(['e1', 'e1']);
    shown.erase = 'e3';
    type(p.sys(), '120'); type(p.dia(), '80');
    await submit(p);
    await settled();
    expect(onSave.mock.calls[2][1]).toBe('e3');
  });

  it('a day picked freezes that day\'s rows: a reading written there afterwards is not shown and the save expects none', async () => {
    const onSave = vi.fn<Save>(async () => new Map());
    const p = page(onSave, { history: [] });
    fireEvent.change(p.date(), { target: { value: A } });
    p.rerender(PAIRS);
    expect([p.sys().value, p.dia().value, p.note()]).toEqual(['', '', null]);
    type(p.sys(), '120'); type(p.dia(), '80');
    await submit(p);
    await settled();
    expect(onSave.mock.calls[0][0][0].expected).toEqual({ systolic_bp: null, diastolic_bp: null });
  });
});

describe('a unit change under typed text (US-05 AC2)', () => {
  const waist = (id: string, value: number) => row(id, 'waist', value, today());

  it('clears the typing and says so; the rows read at the first keystroke stay frozen', async () => {
    const onSave = vi.fn<Save>(async () => new Map());
    const p = page(onSave, { history: [], subject: { kind: 'core', metric: 'waist' } });
    type(p.value(), '80');
    p.rerender([waist('w1', 90)], 'conventional');
    expect(p.value().value).toBe('');
    expect(p.alert()).toBe('The unit changed, so your value was not saved. Type it again in the new unit.');
    expect(p.note()).toBeNull();
    type(p.value(), '32');
    expect(p.alert()).toBeNull();
    await submit(p);
    await settled();
    expect(onSave.mock.calls[0][0][0]).toMatchObject({ expected: { waist: null }, unit: 'conventional' });
  });

  it('a unit change with nothing typed changes nothing', () => {
    const p = page(vi.fn<Save>(), { history: [], subject: { kind: 'core', metric: 'waist' } });
    p.rerender([], 'conventional');
    expect(p.alert()).toBeNull();
  });

  it('text typed after a unit change, then the unit back: cleared again', () => {
    const p = page(vi.fn<Save>(), { history: [], subject: { kind: 'core', metric: 'waist' } });
    p.rerender([], 'conventional');
    type(p.value(), '32');
    p.rerender([], 'si');
    expect(p.value().value).toBe('');
    expect(p.alert()).toBe('The unit changed, so your value was not saved. Type it again in the new unit.');
  });
});
