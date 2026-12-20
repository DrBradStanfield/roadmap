/**
 * US-04 AC5: a saved blood test's date header moves the whole test to the day
 * it was really drawn. Picking a day writes nothing; a panel names every value
 * that moves and asks about each clash; only Move writes. The page owns one
 * move for both matrices, composed here as InputPanel composes it.
 */
import { vi, beforeEach, afterEach, type Mock } from 'vitest';
import { render, cleanup, fireEvent, act, within } from '@testing-library/react';
import { bloodTestRows, createCoreRow } from '@roadmap/health-core/blood-tests';
import { createEmptyFile, type RoadmapFile } from '@roadmap/health-core/roadmap-file';
import { planBloodTestMove } from '@roadmap/health-core/record-edits';
import type { ApiMeasurement } from '@roadmap/health-core/mappings';
import type { ApiLabValue } from '../lib/api-types';
import { turnFrom } from '../testing/matrix-gestures';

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
      isSaving={false} hasApiResponse/>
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

export { BatchDateCell, SAVE_ERRORS, MOVE_CHANGED, MOVE_LPA, MOVE_TYPED, useMoveTest, getShownErase, FROM, TO, NOW, file, day, wait, history, Page, matrix, helpers };
