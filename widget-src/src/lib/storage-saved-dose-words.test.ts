// @vitest-environment jsdom
/** US-67 AC11: the blog bubble and the chatbot embed read the browser's copy of the record; a weekly dose keeps its word there too. Synthetic data only. */
import { afterEach, expect, it, vi } from 'vitest';
import { buildRecordChatContextJson } from '@roadmap/health-core/chat-context';

vi.mock('./roadmap-data', () => ({
  getEraseIdentity: () => '[0,null]', loadLabValues: async () => [], loadAllHistorySync: () => [], loadLatestMeasurements: async () => null,
}));

import { mirrorRecord } from '../hooks/useRecordReads';
import { loadGuestInputs, noteClearedFor, noteDevicePage } from './storage';

afterEach(() => localStorage.clear());

it.each([['mg weekly', { statin: '80 mg weekly' }], ["mg weekly with Zoe's tea", { statin: '80 (unit not listed)' }], ['mg', undefined]])('atorvastatin 80 "%s"', async (doseUnit, words) => {
  noteDevicePage();
  noteClearedFor('local', '[0,null]');
  await mirrorRecord({
    inputs: { sex: 'male', heightCm: 178, birthYear: 1962, birthMonth: 1, unitSystem: 'si' }, previousMeasurements: [], supplements: [], screenings: [],
    medications: [{ id: 'm', medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 80, doseUnit, updatedAt: '2026-01-01T00:00:00.000Z' }],
  } as never);
  expect(JSON.stringify(loadGuestInputs())).not.toContain('Zoe');
  expect(JSON.parse(buildRecordChatContextJson(loadGuestInputs())!).medications.dosesAsSaved).toEqual(words);
});
