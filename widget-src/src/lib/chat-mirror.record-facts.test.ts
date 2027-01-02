// @vitest-environment jsdom
// US-07 AC39a: the browser copy and the bubble's chat hold no lab facts. Synthetic data only.
import { afterEach, expect, it } from 'vitest';
import { createLabValue } from '@roadmap/health-core/roadmap-file';
import type { ApiLabValue } from './api-types';
import { mirrorOf, NO_RECORD } from './chat-mirror';
import { loadGuestInputs, MIRROR_KEY, noteClearedFor, noteDevicePage, saveToLocalStorage } from './storage';

afterEach(() => localStorage.clear());

it('the copy keeps the mark, and neither the potassium nor its day', () => {
  noteDevicePage();
  noteClearedFor('local', '[0,null]');
  const labRows = [createLabValue({ id: 'k', metricName: 'Potassium', value: 5.87, unit: 'mmol/L', recordedAt: '2026-08-03', createdAt: '2026-08-03T00:00:00.000Z' })] as unknown as ApiLabValue[];
  saveToLocalStorage('[0,null]', mirrorOf({ ...NO_RECORD, profile: { sex: 'male', heightCm: 178, birthYear: 1960 }, labRows }, new Date('2026-09-01')));
  const copy = localStorage.getItem(MIRROR_KEY)!;
  expect(JSON.parse(copy).highPotassium).toBe(true);
  expect(loadGuestInputs()).toMatchObject({ highPotassium: true });
  for (const text of [copy, JSON.stringify(loadGuestInputs())]) expect(text).not.toMatch(/labFacts|5\.87|2026-08-03/);
});
