import { readCode } from '../../../tests/source-code.mjs';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { emptied, turnOn, writeDays } from './apple-health-file';
import { appleHealthCards } from './apple-health-view';
import { localDay } from './merge';
import { recentTrend } from './recent-trend';

const now = new Date(2026, 3, 1, 12);
const at = now.toISOString();
const day = localDay(now);
const on = turnOn(emptied('[0,null]'), 'A', '[0,null]');

function generate() {
  const numbers = (['restingHeartRate', 'steps'] as const).flatMap(key =>
    (key === 'steps' ? [0, 999.49, 999.5, 12344.5, 12345.6] : [60.49, 60.5, 61.5, 61.6]).map(value => {
      const [card] = appleHealthCards({ [day]: { at, g: 1, w: 'A', n: 1, [key]: value } }, null, now);
      return { key, value, text: card.latest.text };
    }));
  const durations = [0, 45, 59.5, 60, 480, 545].map(minutes => {
    const sleep = { asleep: minutes, start: at, end: at };
    const saved = writeDays(on, 'A', { days: { [day]: { sleep } } }, at)!;
    return { minutes, text: appleHealthCards(saved.days, null, now)[0]?.latest.text ?? null };
  });
  const counts = [0, 1, 2, 8];
  const trends = counts.flatMap(inside => counts.map(outside => {
    const ages = [...Array.from({ length: inside }, (_, i) => i === 1 ? 29 : i),
      ...Array.from({ length: outside }, (_, i) => 30 + i)].sort((a, b) => b - a);
    const rows = ages.map(age => ({ age, day: localDay(new Date(2026, 3, 1 - age, 12)) }));
    return { ages, selected: recentTrend(rows.reverse(), now).map(r => r.age) };
  }));
  return { numbers, durations, trends };
}

it('US-56 AC6, AC9, AC14 and US-81 AC8 share the card cases', async () => {
  const table = generate();
  expect(table.durations.map(row => row.text)).toEqual([null, '45 min', '1 hr', '1 hr', '8 hr', '9 hr 5 min']);
  await expect(JSON.stringify(table, null, 2) + '\n').toMatchFileSnapshot('./__fixtures__/apple-health-display-cases.json');
});

it('pins the cases replayed by AppleHealthDisplayTableTests', () => {
  const hash = createHash('sha256').update(readFileSync(join(__dirname, '__fixtures__/apple-health-display-cases.json'))).digest('hex');
  const swift = readCode(join(__dirname, '../../../ios/HealthRoadmapTests/AppleHealthDisplayTableTests.swift'));
  expect(swift).toContain(`static let tableSHA256 = "${hash}"`);
});
