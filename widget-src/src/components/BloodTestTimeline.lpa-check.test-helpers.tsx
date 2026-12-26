/**
 * US-05 AC3: the Lp(a) check. From 2026-09-07 (6 September in US time zones)
 * until the fix went live, the
 * US-units Lp(a) field was labelled mg/L and read at 0.24 nmol/L per mg/L, so
 * a US lab's mg/dL number typed there is stored 10x low (156 mg/dL stored as
 * 37.44 nmol/L, Normal; it is 390, Elevated). The matrix asks, and the user
 * answers with a number and its unit, so a row that was stored right (a
 * connector's Quest 120 nmol/L) has an honest answer that writes nothing.
 * US-04 AC1: an answer is a correction, as a click-to-correct makes one.
 */
import { vi, beforeEach, afterEach, type Mock } from 'vitest';
import { render, cleanup, fireEvent, act, within } from '@testing-library/react';
import type { MutableRefObject } from 'react';
import type { ApiMeasurement } from '@roadmap/health-core/mappings';
import type { UnitSystem } from '@roadmap/health-core/units';
import { BloodTestTimeline, type BloodTestPrefillFn } from './BloodTestTimeline';
import { formatShortDate } from '../lib/constants';
import { turnFrom } from '../testing/matrix-gestures';
import { noteDevicePage } from '../lib/storage';

// This page's record is open, on this device: the drafts and Lp(a) answers it keeps are its own (US-11 AC6).
noteDevicePage();

const { trackProductEvent } = vi.hoisted(() => ({ trackProductEvent: vi.fn() }));
vi.mock('../lib/server-api', async (original) => ({ ...(await original<typeof import('../lib/server-api')>()), trackProductEvent }));

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  trackProductEvent.mockClear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** Time passes, and the promises it settles run. */
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
/** After an answer, every answer button rests this long (US-05 AC3: a double click answers once). */
const REST = 600;
/** What an empty live region holds, so the theme never hides it. */
const NBSP = '\u00a0';

const typedRow = (over: Partial<ApiMeasurement> = {}): ApiMeasurement => ({
  id: 'row0', metricType: 'lpa', value: 37.44, recordedAt: '2026-09-18T00:00:00.000Z',
  createdAt: '2026-09-20T04:00:00.000Z', source: 'manual', status: 'active', ...over,
});
const copy = (stored: number, recordedAt = '2026-09-18T00:00:00.000Z') =>
  `Please check this Lp(a) result from ${formatShortDate(recordedAt)}. It is saved as ${stored} nmol/L. `
  + 'Between 6 September and 13 October this box was labelled mg/L, so a number copied from a lab report '
  + 'may have been saved wrongly. What does your lab report say?';
const NOTE = 'You can also correct any value by clicking it in All results as a table.';
const RANGE_NOTE = 'This tool records Lp(a) up to 300 mg/dL (750 nmol/L). If your report shows a higher number, '
  + 'that result is very high: please discuss it with your doctor.';
const NEITHER = 'Neither of these (keep as saved)';
/** The mg/L answer: a correction at today's 0.25 nmol/L per mg/L (clinical ruling R2). */
const mgL = (typed: number, saves: number) => `My report says ${typed} mg/L (saves ${saves} nmol/L)`;
/** Above 300 mg/dL the mg/dL answer saves the record's ceiling, 750 nmol/L (clinical ruling R3). */
const capped = (typed: number) => `My report says ${typed} mg/dL (saves 750 nmol/L, the highest value this tool records)`;
const WAIT = 'Finish editing the Lp(a) value first.';
/** What the status region says once an answer took effect, naming the result's day. */
const SAVED = (recordedAt = '2026-09-18T00:00:00.000Z') => `Saved the result from ${formatShortDate(recordedAt)}.`;
const KEPT = (recordedAt = '2026-09-18T00:00:00.000Z') => `Kept the result from ${formatShortDate(recordedAt)} as saved.`;

function matrix(rows: ApiMeasurement[] = [typedRow()], unitSystem: UnitSystem = 'conventional', onSaveBatch: Mock = vi.fn().mockResolvedValue(new Map())) {
  const onCorrectValue: Mock = vi.fn().mockResolvedValue('ok');
  const prefillRef: MutableRefObject<BloodTestPrefillFn | null> = { current: null };
  const page = (recorded: ApiMeasurement[]) => (
    <BloodTestTimeline bloodTestHistory={recorded} unitSystem={unitSystem} unitOverrides={{}} onToggleFieldUnit={turnFrom(unitSystem)}
      onSaveBatch={onSaveBatch} onCorrectValue={onCorrectValue}
      isSaving={false} hasApiResponse prefillRef={prefillRef}/>
  );
  const view = render(page(rows));
  const notices = () => Array.from(view.container.querySelectorAll<HTMLElement>('.lpa-check'));
  const buttons = (i = 0) => within(notices()[i]).getAllByRole('button') as HTMLButtonElement[];
  const labels = (i = 0) => buttons(i).map((b) => b.textContent);
  const answer = async (label: RegExp | string, i = 0) => {
    fireEvent.click(within(notices()[i]).getByRole('button', { name: label }));
    await wait(0);
  };
  const answers = () => trackProductEvent.mock.calls.filter(([name]) => name === 'lpa_check_answered').map(([, meta]) => meta);
  const lpaCells = () => Array.from(view.container.querySelectorAll<HTMLElement>('[data-metric="lpa"] .bt-cell-clickable'));
  const status = () => view.container.querySelector('.lpa-check-status')!;
  return { view, notices, buttons, labels, answer, answers, lpaCells, status, onCorrectValue, prefillRef, showHistory: (recorded: ApiMeasurement[]) => view.rerender(page(recorded)) };
}

export { trackProductEvent, wait, REST, NBSP, typedRow, copy, NOTE, RANGE_NOTE, NEITHER, mgL, capped, WAIT, SAVED, KEPT, matrix };
