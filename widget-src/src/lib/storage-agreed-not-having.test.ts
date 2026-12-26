// @vitest-environment jsdom
/** US-07 AC1l limit: the stored chat copy holds no write stamps, so only this app's checked spelling counts. */
import { afterEach, expect, it } from 'vitest';
import { buildChatContextJson } from '@roadmap/health-core/chat-context';
import { saveGuestMirror } from '../testing/guest-mirror';
import { loadGuestInputs, MIRROR_KEY } from './storage';

afterEach(() => localStorage.clear());

it('US-07 AC1l: chat says "decided" from a copy this app wrote, and "Organize" from one an older tab wrote', () => {
  const row = (screeningKey: string, value: string) => ({ id: screeningKey, screeningKey, value, updatedAt: '2026-12-24T00:00:00.000Z' });
  const rows = [row('colorectal_method', 'fit_annual'), row('colorectal_last_date', '2026-10'), row('colorectal_result', 'abnormal'), row('colorectal_followup_status', 'agreed_not_having')];
  const cards = () => (JSON.parse(buildChatContextJson(loadGuestInputs())!).currentSuggestions as Array<{ id: string; title: string }>)
    .filter((c) => c.id.startsWith('screening-colorectal')).map((c) => c.title);
  saveGuestMirror({ sex: 'female', birthYear: 1964, birthMonth: 1, heightCm: 165 }, [], [], rows);
  expect(cards()).toEqual(['Colonoscopy: decided with your doctor']);
  // The older app stores the word as the file holds it, also beside a newer abnormal result.
  localStorage.setItem(MIRROR_KEY, JSON.stringify({ ...JSON.parse(localStorage.getItem(MIRROR_KEY)!), screenings: rows }));
  expect(cards()).toEqual(['Organize colonoscopy']);
});
