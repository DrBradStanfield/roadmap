// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { localDay } from '@roadmap/health-core/merge';
import type { ApiMeasurement } from '@roadmap/health-core/mappings';
import { routeTasksToSaves, slotOf, type Refused, type SaveTask } from '../lib/matrix-save';
import { dropDraftsOnScreen, noteDevicePage } from '../lib/storage';
import { BACKEND_KEY } from '../storage/web-record-host';
import { StartingInfoVitals } from './StartingInfoVitals';

afterEach(() => { cleanup(); localStorage.clear(); });

const day = localDay(new Date());
const change = (input: HTMLInputElement, value: string) => fireEvent.change(input, { target: { value } });
const enter = (input: HTMLInputElement) => fireEvent.keyDown(input, { key: 'Enter' });

function grid() {
  noteDevicePage();
  let resolve!: (answer: Refused) => void;
  const pending = new Promise<Refused>(r => { resolve = r; });
  const save = vi.fn<(tasks: SaveTask[]) => Promise<Refused>>().mockReturnValueOnce(pending).mockResolvedValue(new Map());
  const page = (rows: ApiMeasurement[]) => <StartingInfoVitals vitalsHistory={rows} unitSystem="si"
    onSave={save} onCorrectValue={vi.fn()} formStage={4} unitOverrides={{}} onToggleFieldUnit={vi.fn()}/>;
  const view = render(page([]));
  const [weight, waist] = view.container.querySelectorAll<HTMLInputElement>('.bt-row .bt-cell-draft input:not([type=date])');
  change(weight, '81');
  const finish = (answer: Refused = new Map()) => act(async () => resolve(answer));
  return { save, weight, waist, finish, reload: (rows: ApiMeasurement[]) => view.rerender(page(rows)) };
}

it('US-03 AC3 AC5 clears only the unchanged cell and flags the filled weight slot', async () => {
  const { weight, waist, finish, save, reload } = grid();
  change(waist, '90');
  enter(weight);
  expect(save.mock.calls[0][0]).toHaveLength(2);
  change(weight, '82');
  const rows: ApiMeasurement[] = [{ id: 'written', metricType: 'weight', value: 81, recordedAt: day, createdAt: day, status: 'active' }];
  reload(rows);
  await finish();
  expect(waist.value).toBe('');
  expect(weight.value === '82').toBe(true);
  expect(weight.getAttribute('aria-invalid')).toBe('true');
  await act(async () => { enter(weight); });
  const insert = vi.fn(), correct = vi.fn().mockResolvedValue('ok');
  await routeTasksToSaves(save.mock.calls[1][0], rows, insert, correct, vi.fn());
  expect(correct).not.toHaveBeenCalled();
  expect(insert).not.toHaveBeenCalled();
});

it('US-03 AC4 a refusal leaves a cleared cell empty without an error', async () => {
  const { weight, finish } = grid();
  enter(weight);
  change(weight, '');
  await finish(new Map([[slotOf(day, 'weight'), 'error']]));
  expect(weight.value).toBe('');
  expect(weight.getAttribute('aria-invalid')).not.toBe('true');
});

it.each(['erase', 'account'])('US-11 AC6 ignores the old reply after %s', async mode => {
  const { weight, finish } = grid();
  enter(weight);
  if (mode === 'erase') {
    act(dropDraftsOnScreen);
    expect(weight.value).toBe('');
    change(weight, '82');
  } else localStorage.setItem(BACKEND_KEY, 'dropbox');
  await finish();
  expect(weight.value).toBe(mode === 'erase' ? '82' : '81');
});

it.each(['72', '106'])('US-62 AC25b matrix weight waits for a decimal after %s', whole => {
  vi.useFakeTimers();
  try {
    const rested = vi.fn();
    const view = render(<StartingInfoVitals vitalsHistory={[]} unitSystem="si" rested={rested}
      onSave={vi.fn()} onCorrectValue={vi.fn()} formStage={4} unitOverrides={{}} onToggleFieldUnit={vi.fn()}/>);
    const weight = view.container.querySelector<HTMLInputElement>('.bt-row .bt-cell-draft input:not([type=date])')!;
    act(() => weight.focus());
    const tick = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
    change(weight, whole);
    tick(799);
    expect(rested).not.toHaveBeenCalled();
    change(weight, whole + '.');
    tick(801);
    expect(rested).not.toHaveBeenCalled();
    change(weight, whole + '.5');
    tick(32);
    expect(rested).toHaveBeenCalledTimes(1);
    change(weight, whole);
    tick(799);
    expect(rested).toHaveBeenCalledTimes(1);
    tick(1);
    expect(rested).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});
