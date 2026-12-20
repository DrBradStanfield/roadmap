/**
 * US-05 AC2: Lp(a)'s field takes three units, nmol/L, mg/dL and mg/L, on one
 * control. The unit chosen is kept in the record; with none chosen the field
 * opens in the country's unit, or in the unit the old build's toggle chose.
 */
import { vi, beforeEach, afterEach, type Mock } from 'vitest';
import { render, cleanup, fireEvent, act, within } from '@testing-library/react';
import { localDay } from '@roadmap/health-core/merge';
import type { ApiMeasurement } from '@roadmap/health-core/mappings';
import type { UnitSystem } from '@roadmap/health-core/units';
import type { MutableRefObject } from 'react';
import { BloodTestTimeline, type BloodTestPrefillFn } from './BloodTestTimeline';
import { press, pressMouse, releaseMouse, showPage } from '../testing/matrix-gestures';
import { noteDevicePage } from '../lib/storage';
import type { SaveTask } from '../lib/matrix-save';
import { REMOTE_CHANGED_EVENT } from '../storage/roadmap-store';

// This page's record is open, on this device: the drafts it keeps are its own (US-11 AC6).
noteDevicePage();

// The record's profile.lpaUnit, in memory: what RoadmapStore keeps (its own suite).
const record = vi.hoisted(() => ({ lpaUnit: undefined as string | undefined, set: [] as string[] }));
vi.mock('../lib/roadmap-data', async (original) => ({
  ...(await original<typeof import('../lib/roadmap-data')>()),
  getLpaUnit: () => record.lpaUnit,
  setLpaUnit: (unit: string) => { record.lpaUnit = unit; record.set.push(unit); },
}));
const { trackProductEvent } = vi.hoisted(() => ({ trackProductEvent: vi.fn() }));
vi.mock('../lib/server-api', async (original) => ({ ...(await original<typeof import('../lib/server-api')>()), trackProductEvent }));

const LEGACY_KEY = 'health_roadmap_unit_overrides';
const UNCLEAR = 'Re-enter this value: its unit is unclear after an update.';
// Read at assertion time, not module load: a run that crosses local midnight stamps rows with the new day.
const localToday = () => localDay(new Date());

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  record.lpaUnit = undefined;
  record.set = [];
  trackProductEvent.mockClear();
});
afterEach(() => {
  cleanup();
  showPage();
  vi.useRealTimers();
});

const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

function history(rows: Array<[string, number, string]>): ApiMeasurement[] {
  return rows.map(([metricType, value, day], i) => ({
    id: `row${i}`, metricType, value, recordedAt: `${day}T00:00:00.000Z`, createdAt: `${day}T00:00:00.000Z`, status: 'active',
  }));
}

function matrix({ unitSystem = 'si' as UnitSystem, rows = [] as ApiMeasurement[] } = {}) {
  const onSaveBatch: Mock = vi.fn().mockResolvedValue(new Map());
  const onToggleFieldUnit = vi.fn();
  const onCorrectValue: Mock = vi.fn().mockResolvedValue('ok');
  const prefillRef: MutableRefObject<BloodTestPrefillFn | null> = { current: null };
  const view = render(
    <>
      <BloodTestTimeline bloodTestHistory={rows} unitSystem={unitSystem} unitOverrides={{}} onToggleFieldUnit={onToggleFieldUnit}
        onSaveBatch={onSaveBatch} onCorrectValue={onCorrectValue} isSaving={false} hasApiResponse prefillRef={prefillRef}/>
      <button type="button">Elsewhere</button>
    </>,
  );
  const row = (label: string) => Array.from(view.container.querySelectorAll('.bt-row'))
    .find((r) => r.querySelector('.bt-name-label')?.textContent === label) as HTMLElement;
  const lpa = () => row('Lp(a)');
  const draft = () => lpa().querySelector('.bt-cell-draft input') as HTMLInputElement;
  const units = () => within(lpa()).getAllByRole('radio').map((b) => b.textContent);
  const active = () => within(lpa()).getByRole('radio', { checked: true }).textContent;
  const choose = (unit: string) => fireEvent.click(within(lpa()).getByRole('radio', { name: unit }));
  const hint = () => lpa().querySelector('.bt-ref-label')?.textContent;
  const tick = () => draft().closest('.bt-cell-value')!.querySelector('.bt-status-tick')?.className.replace('bt-status-tick ', '');
  /** Into the matrix, and out: the gesture that commits the draft (US-03 AC5). */
  const leave = async () => { press(draft()); press(view.getByRole('button', { name: 'Elsewhere' })); await wait(0); };
  const sent = (call = 0) => onSaveBatch.mock.calls[call][0] as SaveTask[];
  /** Another device's choice of unit, merged in: the page re-reads the record. */
  const remote = (unit: string) => {
    record.lpaUnit = unit;
    act(() => { window.dispatchEvent(new Event(REMOTE_CHANGED_EVENT)); });
  };
  /** A click on a unit of the control, as a mouse makes it: the press, the release, the click. */
  const clickUnit = (unit: string) => {
    pressMouse(within(lpa()).getByRole('radio', { name: unit }));
    releaseMouse(within(lpa()).getByRole('radio', { name: unit }));
  };
  return { view, row, lpa, draft, units, active, choose, hint, tick, leave, sent, remote, clickUnit, onSaveBatch, onCorrectValue, onToggleFieldUnit, prefillRef };
}

export { record, trackProductEvent, LEGACY_KEY, UNCLEAR, localToday, wait, history, matrix };
