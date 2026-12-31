// @vitest-environment jsdom
// US-07 AC39: the browser copy the chat reads carries the high potassium mark. Synthetic data only.
import { afterEach, expect, it } from 'vitest';
import { chatContextForServer } from '@roadmap/health-core/chat-payload';
import { createLabValue } from '@roadmap/health-core/roadmap-file';
import type { ApiLabValue } from './api-types';
import { mirrorOf, NO_RECORD } from './chat-mirror';
import { loadGuestInputs, MIRROR_KEY } from './storage';
import { saveGuestMirror } from '../testing/guest-mirror';

afterEach(() => localStorage.clear());

function chatInputs(potassium: unknown) {
  saveGuestMirror({ sex: 'male', heightCm: 178, birthYear: 1960, birthMonth: 1, unitSystem: 'si' }, [], [], []);
  const stored = JSON.parse(localStorage.getItem(MIRROR_KEY)!);
  localStorage.setItem(MIRROR_KEY, JSON.stringify({ ...stored, highPotassium: potassium }));
  return chatContextForServer(loadGuestInputs()!) as { labEgfrOutdated?: true };
}
const copied = (value: number) => mirrorOf({ ...NO_RECORD, labRows: [createLabValue({
  id: 'k', metricName: 'Potassium', value, unit: 'mmol/L', recordedAt: '2026-08-01', createdAt: '2026-08-01T00:00:00.000Z' }) as unknown as ApiLabValue] }, new Date('2026-09-01')).highPotassium;

it.each([[5.4, undefined], [5.5, true]])('a potassium of %s: the chat is told %s', (value, mark) => {
  expect(chatInputs(copied(value)).labEgfrOutdated).toBe(mark);
});

it('only a literal true counts', () => {
  expect(chatInputs('yes').labEgfrOutdated).toBeUndefined();
});
