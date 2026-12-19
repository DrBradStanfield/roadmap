// @vitest-environment jsdom
/**
 * US-04 AC5: a saved blood test's date header moves the whole test to the day
 * it was really drawn. Picking a day writes nothing; a panel names every value
 * that moves and asks about each clash; only Move writes. The page owns one
 * move for both matrices, composed here as InputPanel composes it.
 */
import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest';
import { render, cleanup, fireEvent, act, within } from '@testing-library/react';
import { bloodTestRows, createCoreRow } from '@roadmap/health-core/blood-tests';
import { createEmptyFile, type RoadmapFile } from '@roadmap/health-core/roadmap-file';
import { planBloodTestMove } from '@roadmap/health-core/record-edits';
import type { ApiMeasurement } from '@roadmap/health-core/mappings';
import type { ApiLabValue } from '../lib/api-types';
import { pickDraftDate, turnFrom } from '../testing/matrix-gestures';

// An Lp(a) row kept as saved is remembered for the page's life, in module state:
// each test gets a fresh module graph, as a fresh page would.
let BatchDateCell: typeof import('./BloodTestTimeline').BatchDateCell;
let BloodTestTimeline: typeof import('./BloodTestTimeline').BloodTestTimeline;
let SAVE_ERRORS: typeof import('./BloodTestTimeline').SAVE_ERRORS;
let AdditionalLabRows: typeof import('./AdditionalLabRows').AdditionalLabRows;
let MOVE_CHANGED: typeof import('./MoveTestPanel').MOVE_CHANGED;
let MOVE_LPA: typeof import('./MoveTestPanel').MOVE_LPA;
let MOVE_TYPED: typeof import('./MoveTestPanel').MOVE_TYPED;
let useMoveTest: typeof import('./MoveTestPanel').useMoveTest;
let getShownErase: typeof import('../lib/roadmap-data').getShownErase;

const FROM = '2024-03-12';
const TO = '2024-02-21';
const NOW = '2026-10-30T00:00:00.000Z';

let file: RoadmapFile;
const day = (d: string) => `${d}T00:00:00.000Z`;

beforeEach(async () => {
  localStorage.clear();
  vi.resetModules();
  ({ BatchDateCell, BloodTestTimeline, SAVE_ERRORS } = await import('./BloodTestTimeline'));
  ({ AdditionalLabRows } = await import('./AdditionalLabRows'));
  ({ MOVE_CHANGED, MOVE_LPA, MOVE_TYPED, useMoveTest } = await import('./MoveTestPanel'));
  ({ getShownErase } = await import('../lib/roadmap-data'));
  vi.useFakeTimers();
  file = createEmptyFile({ deviceId: 'move_ui', now: NOW });
  file.labValues.push(
    createCoreRow({ id: 'ldl1', metric: 'ldl', value: 3.2, recordedAt: day(FROM), createdAt: day(FROM) }),
    createCoreRow({ id: 'psa1', metric: 'psa', value: 1.1, recordedAt: day(FROM), createdAt: day(FROM) }),
    createCoreRow({ id: 'ldl0', metric: 'ldl', value: 3.6, recordedAt: day('2023-01-05'), createdAt: day('2023-01-05') }),
  );
  file.labValues.push({
    id: 'fer1', metricName: 'ferritin', value: 210, unit: 'µg/L', referenceLow: null, referenceHigh: null,
    recordedAt: FROM, createdAt: day(FROM), source: 'manual', status: 'active', correctsId: null,
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
// Every blood test is a core lab row (US-66); the matrix reads the core ones as measurements.
const history = (): ApiMeasurement[] => bloodTestRows(file) as ApiMeasurement[];

/** Both matrices and the page's one move, as InputPanel lays them out. */
function Page({ onMove, unitSystem, bloodTestHistory, labValues }: {
  onMove: Mock; unitSystem: 'si' | 'conventional'; bloodTestHistory: ApiMeasurement[]; labValues: ApiLabValue[];
}) {
  const api = { preview: (from: string, to: string) => planBloodTestMove(file, from, to, { now: NOW, latestDay: '2026-10-30' }), move: onMove };
  const move = useMoveTest({ api, unitSystem, unitOverrides: {}, bloodTestHistory, labValues });
  return <>
    <BloodTestTimeline bloodTestHistory={bloodTestHistory} unitSystem={unitSystem} unitOverrides={{}} onToggleFieldUnit={turnFrom(unitSystem)}
      onSaveBatch={vi.fn().mockResolvedValue(new Map())} onCorrectValue={vi.fn().mockResolvedValue('ok')} move={move.headers}
      isSaving={false} grading={{}} hasApiResponse/>
    {move.panel}
    <AdditionalLabRows labValues={labValues} move={move.headers}/>
  </>;
}

function matrix(onMove: Mock = vi.fn().mockResolvedValue({ status: 'ok' }), unitSystem: 'si' | 'conventional' = 'si') {
  const view = render(<Page onMove={onMove} unitSystem={unitSystem} bloodTestHistory={history()} labValues={file.labValues as ApiLabValue[]}/>);
  return { view, onMove, ...helpers(view.container) };
}

/** `scope` holds the headers: the blood test matrix unless a lab group is named. */
function helpers(root: HTMLElement, scope = '.bt-timeline') {
  const header = (date: string) => Array.from(root.querySelector(scope)!.querySelectorAll<HTMLButtonElement>('.bt-cell-movable'))
    .find(b => b.querySelector('input')!.value === date)!;
  const pick = (from: string, to: string) => {
    const input = header(from).querySelector('input[type="date"]') as HTMLInputElement;
    fireEvent.change(input, { target: { value: to } });
  };
  const panel = () => root.querySelector<HTMLElement>('.bt-move-panel');
  const moveButton = () => within(panel()!).getByRole('button', { name: 'Move' }) as HTMLButtonElement;
  const status = () => root.querySelector('.bt-move-status')?.textContent;
  return { header, pick, panel, moveButton, status };
}

describe('US-04 AC5: the saved column header', () => {
  it('is a button titled "Change this test\'s date" on the blood test matrix', () => {
    const { header } = matrix();
    expect(header(FROM).title).toBe("Change this test's date");
  });

  it('stays a plain header without a move (the vitals matrix)', () => {
    const view = render(<BatchDateCell date={FROM} pinned={false}/>);
    expect(view.container.querySelector('button')).toBeNull();
  });

  it('picking a day writes nothing and opens a panel naming every value that moves', async () => {
    const { pick, panel, onMove } = matrix();
    pick(FROM, TO);
    await wait(0);
    expect(onMove).not.toHaveBeenCalled();
    expect(panel()!.textContent).toContain("Move the blood test from 12 Mar '24 to 21 Feb '24? 3 values move.");
    const listed = Array.from(panel()!.querySelectorAll('li')).map(li => li.textContent);
    expect(listed).toEqual(['LDL cholesterol 3.2 mmol/L', 'PSA 1.1 ng/mL', 'Ferritin 210 µg/L']);
  });

  it('brings the panel into view, since on a phone it opens below the whole table', async () => {
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;
    try {
      const { pick, panel } = matrix();
      pick(FROM, TO);
      await wait(0);
      expect(scrolled.mock.contexts[0]).toBe(panel());
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    }
  });

  it('is disabled while its column holds typed text', async () => {
    const { view, header } = matrix();
    const fromCell = view.container.querySelectorAll<HTMLInputElement>('[data-metric="apob"] .bt-cell-backfill input')[1];
    fireEvent.change(fromCell, { target: { value: '0.9' } });
    expect(header(FROM).disabled).toBe(true);
  });

  it('Cancel closes the panel and writes nothing', async () => {
    const { pick, panel, onMove } = matrix();
    pick(FROM, TO);
    fireEvent.click(within(panel()!).getByRole('button', { name: 'Cancel' }));
    expect(panel()).toBeNull();
    expect(onMove).not.toHaveBeenCalled();
  });
});

describe('US-04 AC5: the panel', () => {
  it('Move moves the shown rows and says where they went', async () => {
    const { pick, moveButton, panel, status, onMove } = matrix();
    pick(FROM, TO);
    fireEvent.click(moveButton());
    await wait(0);
    expect(onMove).toHaveBeenCalledWith(FROM, TO, ['ldl1', 'psa1', 'fer1'], {}, getShownErase());
    expect(panel()).toBeNull();
    expect(status()).toBe("Moved to 21 Feb '24.");
  });

  it('asks about each clash with no default, and Move waits for the answer', async () => {
    file.labValues.push(createCoreRow({ id: 'ldlT', metric: 'ldl', value: 2.9, recordedAt: day(TO), createdAt: day(TO) }));
    const { pick, moveButton, panel, onMove } = matrix();
    pick(FROM, TO);
    const radios = within(panel()!).getAllByRole('radio') as HTMLInputElement[];
    expect(radios.map(r => r.parentElement!.textContent)).toEqual([' keep 2.9 mmol/L (already there)', ' use 3.2 mmol/L (moving)']);
    expect(panel()!.querySelector('legend')!.textContent).toBe("LDL cholesterol on 21 Feb '24:");
    expect(radios.some(r => r.checked)).toBe(false);
    expect(moveButton().disabled).toBe(true);
    fireEvent.click(radios[0]);
    expect(moveButton().disabled).toBe(false);
    fireEvent.click(moveButton());
    await wait(0);
    expect(onMove).toHaveBeenCalledWith(FROM, TO, ['ldl1', 'psa1', 'fer1'], { ldlT: 'held' }, getShownErase());
  });

  it('marks a value already on the new day as the same, and asks nothing about it', () => {
    file.labValues.push(createCoreRow({ id: 'ldlT', metric: 'ldl', value: 3.2, recordedAt: day(TO), createdAt: day(TO) }));
    const { pick, panel, moveButton } = matrix();
    pick(FROM, TO);
    expect(within(panel()!).queryAllByRole('radio')).toEqual([]);
    expect(panel()!.querySelector('li')!.textContent).toBe('LDL cholesterol 3.2 mmol/L (already there, same value)');
    expect(moveButton().disabled).toBe(false);
  });

  it('says an uploaded report keeps its own date', () => {
    file.documents.push({ id: 'd1', title: 'Labs', type: 'pathology_report', date: FROM, fileRef: '', contentHash: '', mimeType: '', extractedText: '', addedAt: NOW });
    const { pick, panel } = matrix();
    pick(FROM, TO);
    expect(panel()!.textContent).toContain('The uploaded report keeps its own date.');
  });

  it('a changed test closes the panel and says nothing moved', async () => {
    const { pick, moveButton, panel, status } = matrix(vi.fn().mockResolvedValue({ status: 'changed' }));
    pick(FROM, TO);
    fireEvent.click(moveButton());
    await wait(0);
    expect(panel()).toBeNull();
    expect(status()).toBe(MOVE_CHANGED);
  });

  it('a refused move keeps the panel open with the reason', async () => {
    const refusal = { ok: false, reason: 'future-date', message: 'x' };
    const { pick, moveButton, panel } = matrix(vi.fn().mockResolvedValue({ status: 'invalid', refusal }));
    pick(FROM, TO);
    fireEvent.click(moveButton());
    await wait(0);
    expect(panel()!.textContent).toContain('That day has not happened yet.');
  });

  // US-04 AC5c (lead H400): a move whose save throws ends as a failed save, never stuck saving.
  it('a move that throws gives Move and Cancel back, says the error words, and lets no rejection escape', async () => {
    const escaped = vi.fn();
    process.on('unhandledRejection', escaped);
    try {
      const { pick, moveButton, panel, onMove } = matrix(vi.fn().mockRejectedValue(new Error('store threw')));
      pick(FROM, TO);
      fireEvent.click(moveButton());
      await wait(0);
      expect(onMove).toHaveBeenCalledTimes(1);
      expect(moveButton().disabled).toBe(false);
      expect(within(panel()!).getByRole('button', { name: 'Cancel' }).hasAttribute('disabled')).toBe(false);
      expect(panel()!.querySelector('.alr-add-notice')?.textContent).toBe(SAVE_ERRORS.error);
      vi.useRealTimers(); // node reports an unhandled rejection a macrotask later
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
      expect(escaped).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', escaped);
    }
  });

  it('a day holding two values for one test is refused before Move is offered', () => {
    file.labValues.push(createCoreRow({ id: 'ldl1b', metric: 'ldl', value: 3.3, recordedAt: FROM, createdAt: day(FROM) }));
    const { pick, panel } = matrix();
    pick(FROM, TO);
    expect(panel()!.textContent).toContain("This test has two values for LDL cholesterol on 12 Mar '24. Correct one first.");
    expect(within(panel()!).queryByRole('button', { name: 'Move' })).toBeNull();
  });

  it('typing into the column after the panel opened writes nothing at the press (Codex R2)', async () => {
    const { view, pick, moveButton, panel, status, onMove } = matrix();
    pick(FROM, TO);
    const fromCell = view.container.querySelectorAll<HTMLInputElement>('[data-metric="apob"] .bt-cell-backfill input')[1];
    fireEvent.change(fromCell, { target: { value: '0.9' } });
    fireEvent.click(moveButton());
    await wait(0);
    expect(onMove).not.toHaveBeenCalled();
    expect(panel()).toBeNull();
    expect(status()).toBe(MOVE_TYPED);
  });

  it('an open editor on the column at the press writes nothing (adversary R5)', async () => {
    const { view, pick, moveButton, panel, status, onMove } = matrix();
    pick(FROM, TO);
    const ldlCells = view.container.querySelectorAll<HTMLElement>('[data-metric="ldl"] .bt-cell-clickable');
    fireEvent.click(ldlCells[ldlCells.length - 1]); // FROM's LDL, the later column
    expect(view.container.querySelector('[data-metric="ldl"] input')).not.toBeNull();
    fireEvent.click(moveButton());
    await wait(0);
    expect(onMove).not.toHaveBeenCalled();
    expect(panel()).toBeNull();
    expect(status()).toBe(MOVE_TYPED);
  });

  // US-04 AC5b: the new day's column too. The moved row would fill the slot a
  // typed value waits in, and that value would leave the page unsaved.
  it('typed text in the new day\'s column writes nothing at the press, and says which day (AC5b)', async () => {
    file.labValues.push(createCoreRow({ id: 'hdlT', metric: 'hdl', value: 1.4, recordedAt: day(TO), createdAt: day(TO) }));
    const { view, pick, moveButton, panel, status, onMove } = matrix();
    const toLdl = view.container.querySelectorAll<HTMLInputElement>('[data-metric="ldl"] .bt-cell-backfill input');
    expect(toLdl).toHaveLength(1); // TO's empty LDL cell: the slot the moving LDL takes
    fireEvent.change(toLdl[0], { target: { value: '3.0' } });
    pick(FROM, TO);
    fireEvent.click(moveButton());
    await wait(0);
    expect(onMove).not.toHaveBeenCalled();
    expect(panel()).toBeNull();
    expect(status()).toBe("Save or clear the values you typed on 21 Feb '24 first.");
    expect((view.container.querySelector('[data-metric="ldl"] .bt-cell-backfill input') as HTMLInputElement).value).toBe('3.0');
  });

  it('an open editor in the new day\'s column at the press writes nothing (AC5b)', async () => {
    file.labValues.push(createCoreRow({ id: 'hdlT', metric: 'hdl', value: 1.4, recordedAt: day(TO), createdAt: day(TO) }));
    const { view, pick, moveButton, panel, status, onMove } = matrix();
    pick(FROM, TO);
    fireEvent.click(view.container.querySelector<HTMLElement>('[data-metric="hdl"] .bt-cell-clickable')!); // TO's HDL, the only one
    expect(view.container.querySelector('[data-metric="hdl"] input')).not.toBeNull();
    fireEvent.click(moveButton());
    await wait(0);
    expect(onMove).not.toHaveBeenCalled();
    expect(panel()).toBeNull();
    expect(status()).toBe("Save or clear the values you typed on 21 Feb '24 first.");
  });

  it('a New column dated the new day, with a value typed, writes nothing at the press (AC5b)', async () => {
    const { view, pick, moveButton, panel, status, onMove } = matrix();
    const table = view.container.querySelector('.bt-timeline') as HTMLElement;
    pickDraftDate(table, TO);
    fireEvent.change(table.querySelector<HTMLInputElement>('[data-metric="ldl"] .bt-cell-draft input')!, { target: { value: '3.0' } });
    pick(FROM, TO);
    fireEvent.click(moveButton());
    await wait(0);
    expect(onMove).not.toHaveBeenCalled();
    expect(panel()).toBeNull();
    expect(status()).toBe("Save or clear the values you typed on 21 Feb '24 first.");
  });

  it('typed text on a third day does not hold the move (AC5b)', async () => {
    file.labValues.push(createCoreRow({ id: 'hdlT', metric: 'hdl', value: 1.4, recordedAt: day(TO), createdAt: day(TO) }));
    const { view, pick, moveButton, onMove } = matrix();
    const oldest = view.container.querySelectorAll<HTMLInputElement>('[data-metric="apob"] .bt-cell-backfill input')[0]; // 5 Jan '23
    fireEvent.change(oldest, { target: { value: '0.9' } });
    pick(FROM, TO);
    fireEvent.click(moveButton());
    await wait(0);
    expect(onMove).toHaveBeenCalledWith(FROM, TO, ['ldl1', 'psa1', 'fer1'], {}, getShownErase());
  });

  it('waits while an Lp(a) value on the day has an unanswered check (adversary R1)', () => {
    file.labValues.push(createCoreRow({
      id: 'lpa1', metric: 'lpa', value: 37.44, recordedAt: day(FROM), createdAt: '2026-09-20T04:00:00.000Z', source: 'manual',
    }));
    const { pick, panel, moveButton } = matrix(undefined, 'conventional');
    pick(FROM, TO);
    expect(panel()!.textContent).toContain(MOVE_LPA);
    expect(moveButton().disabled).toBe(true);
  });

  it('enables Move once the Lp(a) check is answered "keep as saved", and moves (Codex R1)', async () => {
    file.labValues.push(createCoreRow({
      id: 'lpa1', metric: 'lpa', value: 37.44, recordedAt: day(FROM), createdAt: '2026-09-20T04:00:00.000Z', source: 'manual',
    }));
    const { view, pick, panel, moveButton, onMove } = matrix(undefined, 'conventional');
    pick(FROM, TO);
    expect(moveButton().disabled).toBe(true);
    fireEvent.click(within(view.container.querySelector<HTMLElement>('.lpa-check')!).getByRole('button', { name: 'Neither of these (keep as saved)' }));
    await wait(0);
    expect(panel()!.textContent).not.toContain(MOVE_LPA);
    expect(moveButton().disabled).toBe(false);
    fireEvent.click(moveButton());
    await wait(0);
    expect(onMove).toHaveBeenCalledWith(FROM, TO, ['ldl1', 'psa1', 'fer1', 'lpa1'], {}, getShownErase());
  });
});

/** A move whose writes wait until the test lets them land: `land` and `fail` take the write's index, the latest by default. */
function heldMove() {
  const writes: { resolve: (outcome: unknown) => void; reject: (error: Error) => void }[] = [];
  const onMove = vi.fn(() => new Promise((resolve, reject) => { writes.push({ resolve, reject }); }));
  const settle = (run: () => void) => act(async () => { run(); await vi.advanceTimersByTimeAsync(0); });
  return { onMove,
    land: (outcome: unknown, n = writes.length - 1) => settle(() => writes[n].resolve(outcome)),
    fail: (error: Error, n = writes.length - 1) => settle(() => writes[n].reject(error)) };
}

// US-04 AC8: every order of pick, answer, save and cancel, pinned before the
// panel's pieces became one state.
describe('US-04 AC8: the move in every event order', () => {
  const clashOnTo = () => file.labValues.push(createCoreRow({ id: 'ldlT', metric: 'ldl', value: 2.9, recordedAt: day(TO), createdAt: day(TO) }));
  const radios = (root: HTMLElement) => within(root).getAllByRole('radio') as HTMLInputElement[];
  const cancel = (root: HTMLElement) => within(root).getByRole('button', { name: 'Cancel' }) as HTMLButtonElement;
  /** A pick on the FROM column, the latest one, which shows the day picked once picked. */
  const pickOn = (root: HTMLElement) => (to: string) => {
    const headers = root.querySelector('.bt-timeline')!.querySelectorAll<HTMLButtonElement>('.bt-cell-movable');
    fireEvent.change(headers[headers.length - 1].querySelector('input[type="date"]')!, { target: { value: to } });
  };

  it('shows no status line before the first pick, and keeps it after Cancel', () => {
    const { view, panel } = matrix();
    const pickFrom = pickOn(view.container);
    expect(view.container.querySelector('.bt-move-status')).toBeNull();
    pickFrom(TO);
    fireEvent.click(cancel(panel()!));
    expect(panel()).toBeNull();
    expect(view.container.querySelector('.bt-move-status')).not.toBeNull();
  });

  // The header shows the day picked, so the same day again fires no change: nothing resets.
  it('the header shows the day picked; choosing it again keeps the answers', () => {
    clashOnTo();
    const { view, panel, moveButton } = matrix();
    const pickFrom = pickOn(view.container);
    pickFrom(TO);
    fireEvent.click(radios(panel()!)[1]);
    pickFrom(TO);
    expect(radios(panel()!)[1].checked).toBe(true);
    expect(moveButton().disabled).toBe(false);
  });

  it('picking another day starts again: answers and the error go', async () => {
    clashOnTo();
    const { view, panel, moveButton } = matrix(vi.fn().mockResolvedValue({ status: 'error' }));
    const pickFrom = pickOn(view.container);
    pickFrom(TO);
    fireEvent.click(radios(panel()!)[0]);
    fireEvent.click(moveButton());
    await wait(0);
    expect(panel()!.querySelector('.alr-add-notice')?.textContent).toBe(SAVE_ERRORS.error);
    pickFrom('2024-02-20');
    expect(panel()!.querySelector('.alr-add-notice')).toBeNull();
    expect(panel()!.textContent).toContain("to 20 Feb '24?");
    pickFrom(TO);
    expect(radios(panel()!).some(r => r.checked)).toBe(false);
    expect(moveButton().disabled).toBe(true);
  });

  it('while the write runs, Move and Cancel wait, the answers still change, and an earlier error is gone', async () => {
    clashOnTo();
    const { onMove, land } = heldMove();
    const { view, panel, moveButton, status } = matrix(onMove as unknown as Mock);
    const pickFrom = pickOn(view.container);
    pickFrom(TO);
    fireEvent.click(radios(panel()!)[0]);
    fireEvent.click(moveButton());
    expect(moveButton().disabled).toBe(true);
    expect(cancel(panel()!).disabled).toBe(true);
    fireEvent.click(radios(panel()!)[1]);
    expect(radios(panel()!)[1].checked).toBe(true);
    expect(onMove).toHaveBeenCalledWith(FROM, TO, ['ldl1', 'psa1', 'fer1'], { ldlT: 'held' }, getShownErase());
    await land({ status: 'ok' });
    expect(panel()).toBeNull();
    expect(status()).toBe("Moved to 21 Feb '24.");
  });

  it('a second press after a failure clears the error while it runs, and keeps the answers', async () => {
    clashOnTo();
    const first = heldMove();
    const { view, panel, moveButton } = matrix(first.onMove as unknown as Mock);
    const pickFrom = pickOn(view.container);
    pickFrom(TO);
    fireEvent.click(radios(panel()!)[0]);
    fireEvent.click(moveButton());
    await first.fail(new Error('store threw'));
    expect(panel()!.querySelector('.alr-add-notice')?.textContent).toBe(SAVE_ERRORS.error);
    expect(radios(panel()!)[0].checked).toBe(true);
    fireEvent.click(moveButton());
    expect(panel()!.querySelector('.alr-add-notice')).toBeNull();
    await first.land({ status: 'invalid', refusal: { ok: false, reason: 'future-date', message: 'x' } });
    expect(panel()!.textContent).toContain('That day has not happened yet.');
    expect(moveButton().disabled).toBe(false);
  });

  it('a record change underneath reads the plan again and keeps the answers', () => {
    const { view, panel, moveButton, onMove } = matrix();
    const pickFrom = pickOn(view.container);
    pickFrom(TO);
    expect(moveButton().disabled).toBe(false);
    clashOnTo();
    view.rerender(<Page onMove={onMove} unitSystem="si" bloodTestHistory={history()} labValues={file.labValues as ApiLabValue[]}/>);
    expect(radios(panel()!)).toHaveLength(2);
    expect(moveButton().disabled).toBe(true);
    fireEvent.click(radios(panel()!)[1]);
    view.rerender(<Page onMove={onMove} unitSystem="si" bloodTestHistory={history()} labValues={file.labValues as ApiLabValue[]}/>);
    expect(radios(panel()!)[1].checked).toBe(true);
  });

  it('a record change that empties the day turns the panel into the refusal', () => {
    const { view, panel, onMove, moveButton } = matrix();
    const pickFrom = pickOn(view.container);
    pickFrom(TO);
    file.labValues = file.labValues.filter(r => !r.recordedAt.startsWith(FROM) || r.id === 'fer1');
    view.rerender(<Page onMove={onMove} unitSystem="si" bloodTestHistory={history()} labValues={file.labValues as ApiLabValue[]}/>);
    expect(panel()!.querySelectorAll('li')).toHaveLength(1);
    file.labValues = file.labValues.filter(r => r.id !== 'fer1');
    view.rerender(<Page onMove={onMove} unitSystem="si" bloodTestHistory={history()} labValues={file.labValues as ApiLabValue[]}/>);
    expect(panel()!.textContent).toContain('No blood test is saved on that day.');
    expect(() => moveButton()).toThrow();
  });

  // Pinned as it is today: a write that lands after another pick closes the newer panel.
  it('a pick while the write runs opens the new day; the first write landing ok closes it and says where it moved', async () => {
    const { onMove, land } = heldMove();
    const { view, panel, moveButton, status } = matrix(onMove as unknown as Mock);
    const pickFrom = pickOn(view.container);
    pickFrom(TO);
    fireEvent.click(moveButton());
    pickFrom('2024-02-20');
    expect(panel()!.textContent).toContain("to 20 Feb '24?");
    expect(moveButton().disabled).toBe(false);
    await land({ status: 'ok' });
    expect(panel()).toBeNull();
    expect(status()).toBe("Moved to 21 Feb '24.");
  });

  it('a pick while the write runs, then the first write failing, leaves the new panel as it was', async () => {
    const { onMove, fail } = heldMove();
    const { view, panel, moveButton } = matrix(onMove as unknown as Mock);
    const pickFrom = pickOn(view.container);
    pickFrom(TO);
    fireEvent.click(moveButton());
    pickFrom('2024-02-20');
    await fail(new Error('store threw'));
    expect(panel()!.textContent).toContain("to 20 Feb '24?");
    expect(panel()!.querySelector('.alr-add-notice')).toBeNull();
    expect(moveButton().disabled).toBe(false);
  });

  it('a pick back to the first day while its write runs opens it fresh; the first write failing lands nowhere, even mid-write', async () => {
    const { onMove, fail } = heldMove();
    const { view, panel, moveButton } = matrix(onMove as unknown as Mock);
    const pickFrom = pickOn(view.container);
    pickFrom(TO);
    fireEvent.click(moveButton());
    pickFrom('2024-02-20');
    pickFrom(TO);
    expect(moveButton().disabled).toBe(false);
    fireEvent.click(moveButton());
    expect(onMove).toHaveBeenCalledTimes(2);
    await fail(new Error('store threw'), 0);
    expect(panel()!.querySelector('.alr-add-notice')).toBeNull();
    expect(moveButton().disabled).toBe(true);
    await fail(new Error('store threw'), 1);
    expect(panel()!.querySelector('.alr-add-notice')?.textContent).toBe(SAVE_ERRORS.error);
    expect(moveButton().disabled).toBe(false);
  });

  it('choosing the shown day again while its write runs keeps it running', async () => {
    const { onMove, fail } = heldMove();
    const { view, panel, moveButton } = matrix(onMove as unknown as Mock);
    const pickFrom = pickOn(view.container);
    pickFrom(TO);
    fireEvent.click(moveButton());
    pickFrom(TO);
    expect(moveButton().disabled).toBe(true);
    await fail(new Error('store threw'));
    expect(panel()!.querySelector('.alr-add-notice')?.textContent).toBe(SAVE_ERRORS.error);
  });

  // The headers never pick an empty day (MatrixSavedCells drops one), so this reads the hook itself:
  // what it hands the headers is exactly the pick, an empty day included, while the panel shows.
  it('hands the headers the pick as made, an empty day included', () => {
    let headers: ReturnType<typeof useMoveTest>['headers'];
    const api = { preview: (from: string, to: string) => planBloodTestMove(file, from, to, { now: NOW, latestDay: '2026-10-30' }), move: vi.fn() };
    function Probe() {
      const move = useMoveTest({ api, unitSystem: 'si', unitOverrides: {}, bloodTestHistory: [], labValues: [] });
      headers = move.headers;
      return <>{move.panel}</>;
    }
    const view = render(<Probe/>);
    expect(headers!.picked).toBeNull();
    act(() => headers!.onPick(FROM, ''));
    expect(headers!.picked).toEqual({ from: FROM, to: '' });
    expect(view.container.querySelector('.bt-move-panel')).not.toBeNull();
    act(() => headers!.onPick(FROM, TO));
    expect(headers!.picked).toEqual({ from: FROM, to: TO });
  });
});

describe('US-04 AC5: a lab group header moves the same test', () => {
  it('opens the same panel from an additional lab group', async () => {
    const { view, onMove } = matrix();
    fireEvent.click(view.container.querySelector('.alr-group-header')!);
    const { pick, panel, moveButton } = helpers(view.container, '.alr-wrap');
    pick(FROM, TO);
    expect(view.container.querySelectorAll('.bt-move-panel').length).toBe(1);
    expect(panel()!.querySelectorAll('li').length).toBe(3);
    fireEvent.click(moveButton());
    await wait(0);
    expect(onMove).toHaveBeenCalledWith(FROM, TO, ['ldl1', 'psa1', 'fer1'], {}, getShownErase());
  });

  it('is disabled while the blood test matrix holds typed text on that day, and Move then writes nothing (Codex R2)', async () => {
    const { view, onMove } = matrix();
    fireEvent.click(view.container.querySelector('.alr-group-header')!);
    const lab = helpers(view.container, '.alr-wrap');
    const labHeader = lab.header(FROM);
    lab.pick(FROM, TO);
    expect(labHeader.disabled).toBe(false);
    const fromCell = view.container.querySelectorAll<HTMLInputElement>('[data-metric="apob"] .bt-cell-backfill input')[1];
    fireEvent.change(fromCell, { target: { value: '0.9' } });
    expect(labHeader.disabled).toBe(true);
    fireEvent.click(lab.moveButton());
    await wait(0);
    expect(onMove).not.toHaveBeenCalled();
    expect(lab.status()).toBe(MOVE_TYPED);
  });
});

// US-04 AC5d: a Move that fails or is refused says why in an alert; one that lands or finds the test changed does not.
describe('US-04 AC5d: a failed or refused Move is announced', () => {
  it.each([
    ['the write throws', () => vi.fn().mockRejectedValue(new Error('store threw')), () => SAVE_ERRORS.error],
    ['the write answers an error', () => vi.fn().mockResolvedValue({ status: 'error' }), () => SAVE_ERRORS.error],
    ['the record refuses the move', () => vi.fn().mockResolvedValue({ status: 'invalid', refusal: { ok: false, reason: 'future-date', message: 'x' } }), () => 'That day has not happened yet.'],
  ])('%s: the panel\'s line is an alert', async (_case, onMove, words) => {
    const { pick, moveButton, panel } = matrix(onMove());
    pick(FROM, TO);
    expect(within(panel()!).queryByRole('alert')).toBeNull(); // nothing to say before the press
    fireEvent.click(moveButton());
    await wait(0);
    const alert = within(panel()!).getByRole('alert');
    expect([alert.textContent, alert.className]).toEqual([words(), 'alr-add-notice']);
  });

  it.each([['lands', { status: 'ok' }], ['finds the test changed', { status: 'changed' }]])('a move that %s raises no alert', async (_case, outcome) => {
    const { pick, moveButton, view } = matrix(vi.fn().mockResolvedValue(outcome));
    pick(FROM, TO);
    fireEvent.click(moveButton());
    await wait(0);
    expect(view.container.querySelector('[role="alert"]')).toBeNull();
  });

  it('a second failure is a new alert', async () => {
    const write = heldMove();
    const { pick, moveButton, panel } = matrix(write.onMove as unknown as Mock);
    pick(FROM, TO);
    fireEvent.click(moveButton());
    await write.fail(new Error('store threw'));
    const first = within(panel()!).getByRole('alert');
    fireEvent.click(moveButton());
    expect(within(panel()!).queryByRole('alert')).toBeNull(); // gone while the write runs
    await write.fail(new Error('store threw'));
    expect(within(panel()!).getByRole('alert')).not.toBe(first);
    expect(within(panel()!).getByRole('alert').textContent).toBe(SAVE_ERRORS.error);
  });
});
