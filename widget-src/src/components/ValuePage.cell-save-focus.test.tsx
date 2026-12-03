// @vitest-environment jsdom
/**
 * US-04 AC7 (lead H411): after Enter saves a value corrected in place on its value page, the
 * keyboard focus is on that day's value, not the page body. The record is read again before
 * the correction answers (HealthTool's handleCorrectValue), so the day's row is new by then.
 * The vitals and blood-test grids share the editor (ValueCell): one grid case is here too.
 *
 * jsdom does not drop the focus from a field that becomes disabled, as a browser does, so a test
 * here starts with the focus still in the disabled editor; one test drops it to the body by hand.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import type { ApiMeasurement } from '@roadmap/health-core/mappings';
import type { CorrectStatus } from '../storage/roadmap-store';

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
// The chart is not under test: a stand-in, so no chart library loads.
vi.mock('./HistoryPanel', () => ({ TimeSeriesChart: () => null, MixedUnitsNote: () => null }));

import { ValuePage } from './ValuePage';
import { StartingInfoVitals } from './StartingInfoVitals';

afterEach(cleanup);

const weight = (id: string, value: number, day: string, status: 'active' | 'entered-in-error' = 'active'): ApiMeasurement =>
  ({ id, metricType: 'weight', value, recordedAt: `${day}T00:00:00.000Z`, createdAt: `${day}T00:00:00.000Z`, status });
const DAYS = ['2026-08-02', '2026-08-01'];
const before = [weight('w2', 80, DAYS[0]), weight('w1', 82, DAYS[1])];
// The correction appends a new row and flips the old one (FHIR): the day's id changes.
const after = [weight('w2', 80, DAYS[0]), weight('w1', 82, DAYS[1], 'entered-in-error'), weight('w1b', 81, DAYS[1])];

function weightPage() {
  let reread = () => {};
  let answer: (status: CorrectStatus) => void = () => {};
  const onCorrect = vi.fn(() => new Promise<CorrectStatus>((resolve) => { answer = resolve; }));
  const props = (history: ApiMeasurement[]) => ({
    tiles: [], onOpen: () => {}, subject: { kind: 'core' as const, metric: 'weight' as const }, history, labValues: [],
    ctx: { grading: { sex: 'male' as const }, plan: null, unitOf: () => 'si' as const }, onSave: vi.fn(), onCorrect,
    onClose: () => {}, dirtyRef: { current: false },
  });
  const view = render(<ValuePage {...props(before)}/>);
  reread = () => view.rerender(<ValuePage {...props(after)}/>);
  const rows = () => [...view.container.querySelectorAll('.md-history-row')] as HTMLLIElement[];
  /** The older day's value opened, 81 typed, Enter. */
  const enterOnOlderDay = () => {
    fireEvent.click(rows()[1].querySelector('.bt-cell-clickable')!);
    const input = rows()[1].querySelector('.bt-cell-correcting input') as HTMLInputElement;
    expect(document.activeElement).toBe(input);
    fireEvent.change(input, { target: { value: '81' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onCorrect).toHaveBeenCalledWith('w1', 81, expect.any(String));
    return input;
  };
  /** The page re-reads the record, then the correction answers, as HealthTool does. */
  const lands = (status: CorrectStatus) => act(async () => { if (status === 'ok') reread(); answer(status); });
  return { view, rows, enterOnOlderDay, lands };
}

describe('US-04 AC7 (H411): the focus after Enter saves a value corrected on its value page', () => {
  it('an ok save puts the focus on that day\'s value, which the record\'s new row now shows', async () => {
    const p = weightPage();
    p.enterOnOlderDay();
    await p.lands('ok');
    const cell = p.rows()[1].querySelector('.bt-cell-clickable');
    expect(cell?.textContent).toContain('81');
    expect(document.activeElement).toBe(cell);
  });

  it('a focus the browser dropped to the page body as the editor was disabled comes back too', async () => {
    const p = weightPage();
    p.enterOnOlderDay();
    // A browser's focus fixup, which jsdom does not do: jsdom drops the focus to the body when the
    // focused element leaves the page, so the focus visits a stand-in that leaves.
    const standIn = document.body.appendChild(document.createElement('button'));
    standIn.focus();
    standIn.remove();
    expect(document.activeElement).toBe(document.body);
    await p.lands('ok');
    expect(document.activeElement).toBe(p.rows()[1].querySelector('.bt-cell-clickable'));
  });

  it('a focus the person moved elsewhere during the save stays there', async () => {
    const p = weightPage();
    p.enterOnOlderDay();
    const other = p.rows()[0].querySelector('.bt-cell-clickable') as HTMLButtonElement;
    other.focus();
    await p.lands('ok');
    expect(document.activeElement).toBe(other);
  });

  it('a refused save keeps the editor open, as before (jsdom keeps the focus in it; a browser drops it as the editor is disabled)', async () => {
    const p = weightPage();
    const input = p.enterOnOlderDay();
    await p.lands('error');
    expect(p.rows()[1].querySelector('.bt-cell-correcting input')).toBe(input);
    expect(document.activeElement).toBe(input);
  });
});

describe('US-04 AC7 (H411): the same in the vitals grid', () => {
  it('an ok Enter save in the grid puts the focus on the corrected cell', async () => {
    let answer: (status: CorrectStatus) => void = () => {};
    const onCorrectValue = vi.fn(() => new Promise<CorrectStatus>((resolve) => { answer = resolve; }));
    const grid = (history: ApiMeasurement[]) => (
      <StartingInfoVitals vitalsHistory={history} unitSystem="si" onSave={vi.fn()} onCorrectValue={onCorrectValue} formStage={4}
        plan={{ age: 50, idealBodyWeight: 73, heightCm: 178 }} unitOverrides={{}} onToggleFieldUnit={() => {}}/>
    );
    const view = render(grid([weight('w1', 82, DAYS[1])]));
    const weightRow = () => [...view.container.querySelectorAll('.bt-row')]
      .find((r) => r.querySelector('.bt-name-label')?.textContent === 'Weight')!;
    fireEvent.click(weightRow().querySelector('.bt-cell-clickable')!);
    const input = weightRow().querySelector('.bt-cell-correcting input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '81' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onCorrectValue).toHaveBeenCalledWith('w1', 81, expect.any(String));
    await act(async () => { view.rerender(grid([weight('w1', 82, DAYS[1], 'entered-in-error'), weight('w1b', 81, DAYS[1])])); answer('ok'); });
    const cell = weightRow().querySelector('.bt-cell-clickable');
    expect(cell?.textContent).toContain('81');
    expect(document.activeElement).toBe(cell);
  });
});
