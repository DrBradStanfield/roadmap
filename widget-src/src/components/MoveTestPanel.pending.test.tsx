// @vitest-environment jsdom
import { SAVE_ERRORS, MOVE_TYPED, useMoveTest, getShownErase, FROM, TO, NOW, file, day, wait, history, Page, matrix, helpers } from './MoveTestPanel.test-helpers';
import { describe, it, expect, vi, type Mock } from 'vitest';
import { render, fireEvent, act, within } from '@testing-library/react';
import { createCoreRow } from '@roadmap/health-core/blood-tests';
import { planBloodTestMove } from '@roadmap/health-core/record-edits';
import type { ApiLabValue } from '../lib/api-types';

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
