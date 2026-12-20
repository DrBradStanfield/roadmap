/**
 * The saved-value editor every matrix shares, and what the blood-test matrix
 * does with what is typed in it: a draft, kept on the device as typed, that
 * reaches the record only when the user commits it (US-03, US-04).
 */
import type { ApiMeasurement } from '@roadmap/health-core/mappings';
import { vi, beforeEach, afterEach } from 'vitest';
import { cleanup, act } from '@testing-library/react';
import { showPage } from '../testing/matrix-gestures';
import { noteDevicePage } from '../lib/storage';

// This page's record is open, on this device: the drafts it keeps are its own (US-11 AC6).
noteDevicePage();

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  cleanup();
  showPage();
  vi.useRealTimers();
});

/** Time passes, and the promises it settles run. */
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

export const noop = () => {};
export function history(rows: Array<[string, number, string]>): ApiMeasurement[] {
  return rows.map(([metricType, value, day], i) => ({
    id: `row${i}`, metricType, value, recordedAt: `${day}T00:00:00.000Z`, createdAt: `${day}T00:00:00.000Z`, status: 'active',
  }));
}

export { wait };
