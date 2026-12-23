import { expect, it } from 'vitest';
import { appleHealthCards } from './apple-health-view';
import { vo2MaxBandsFor } from './vo2max-bands';

it('US-81 AC8 orders the iPhone cards, dates each separately and uses the newest update instant', () => {
  const at = '2026-04-01T11:00:00Z';
  const base = { at, g: 1, w: 'A', n: 1 };
  const cards = appleHealthCards({
    '2026-03-29': { ...base, steps: 12345.6, sleep: { asleep: 0, inBed: 60, start: at, end: at } },
    '2026-03-31': { ...base, at: '2026-04-01T12:00:00+02:00', steps: 0, restingHeartRate: 60.5 },
    '2026-03-30': { ...base, vo2Max: 33.05, sleep: { asleep: 452, start: at, end: at } },
  }, vo2MaxBandsFor('female', 45), new Date(at));
  expect(cards.map(c => [c.topic, c.title, c.latest.day, c.latest.text, c.updated])).toEqual([
    ['sleep', 'Sleep', '2026-03-30', '7 hr 32 min', at],
    ['fitness', 'VO2 max', '2026-03-30', '33.0 mL/kg/min', at],
    ['fitness', 'Resting Heart Rate', '2026-03-31', '61 bpm', at],
    ['fitness', 'Steps', '2026-03-31', '0 steps', at],
  ]);
  expect(cards[1].position?.label).toBe('High');
  expect(cards[0].rows[1].text).toBe('1 hr in bed');
  expect(cards[3].rows.map(r => r.text)).toEqual(['0 steps', '12,346 steps']);
  expect(appleHealthCards({}, null, new Date(at))).toEqual([]);
});
