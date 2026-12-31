/**
 * US-83 AC5, US-80 AC5 and AC25: what a tick on a suggested supplement saves (`ticks`) and the name its "Which one?" box saves (`names`), as one
 * table from supplement-list.ts and supplement-sheet.ts. SuggestedSupplementsTableTests.swift replays it on the iPhone's own code. Made-up entries.
 * After a change: regenerate with -u, check the Swift against each changed row, then set its `tableSHA256`.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { readCode } from '../../../tests/source-code.mjs';
import { genericRow, shownSupplements, tickSave, type SupplementSaved } from './supplement-list';
import { whichOneName } from './supplement-sheet';
import type { Suggestion } from './types';

const saved = (key: string, name: string, dose: number | null = null, unit: string | null = null): SupplementSaved => ({ key, name, dose, unit });
const CHOICES = [saved('creatine', 'Creatine', 5, 'g'), saved('omega3', 'Omega-3 (EPA/DHA)', null, 'mg')];
const TICKS: { name: string; key: string; title: string; dose?: boolean; stopped?: SupplementSaved[] }[] = [
  { name: 'a new one takes the usual dose, and the list\'s name', key: 'creatine', title: 'Take creatine' },
  { name: 'one with a usual unit and no dose', key: 'omega3', title: 'Omega-3' },
  { name: 'one the search does not list takes no dose, and its title', key: 'invented', title: 'Invented' },
  { name: 'a row that offers no dose takes none', key: 'creatine', title: 'Creatine', dose: false },
  { name: 'a stopped one comes back with its name, dose and unit', key: 'creatine', title: 'Creatine', stopped: [saved('creatine', 'Brand X', 3.125, 'scoops')] },
  { name: 'a stopped one with no dose comes back with none', key: 'creatine', title: 'Creatine', stopped: [saved('creatine', 'Creatine')] },
  { name: 'a stopped one under another key is not it', key: 'creatine', title: 'Creatine', stopped: [saved('custom_creatine', 'Creatine', 3, 'g')] },
];
const NAMES: [typed: string, own: string][] = [['Brand X', 'Creatine'], ['  Brand X ', 'Creatine'], ['', 'Creatine'], [' \t', 'Creatine'], ['creatine', 'Creatine'], ['a'.repeat(120), 'Creatine']];

const table = () => ({
  ticks: TICKS.map(({ name, key, title, dose = true, stopped = [] }) => {
    const card: Suggestion = { id: 'x', category: 'supplements', priority: 'info', title, description: 'Words.' };
    const row = { ...genericRow(key, card), card: null, dose };
    const records = stopped.map((s) => ({ supplementKey: s.key, supplementName: s.name, status: 'stopped' }));
    const [shown] = shownSupplements({ rows: [row], exclusive: null, group: null, lines: [], fdaLine: null }, records).rows;
    return { name, row: shown, stopped, choices: CHOICES, saves: tickSave(shown, { stopped, choices: CHOICES }) };
  }),
  names: NAMES.map(([typed, own]) => ({ typed, own, named: whichOneName(typed, own) })),
});

it('equals the committed table', async () => {
  await expect(`${JSON.stringify(table(), null, 2)}\n`).toMatchFileSnapshot('./__fixtures__/supplement-tick-cases.json');
});

it('US-83 AC5: a stopped supplement comes back as it was, and an emptied name is the row\'s own', () => {
  const { ticks, names } = table();
  expect(ticks.map((t) => Object.values(t.saves))).toEqual([
    ['creatine', 'Creatine', 5, 'g'], ['omega3', 'Omega-3 (EPA/DHA)', null, 'mg'], ['invented', 'Invented', null, null], ['creatine', 'Creatine', null, null],
    ['creatine', 'Brand X', 3.125, 'scoops'], ['creatine', 'Creatine', null, null], ['creatine', 'Creatine', 5, 'g'],
  ]);
  expect(names.map((n) => n.named)).toEqual(['Brand X', 'Brand X', 'Creatine', 'Creatine', 'creatine', 'a'.repeat(100)]);
});

it('matches the hash the iPhone replay was checked against', () => {
  const hash = createHash('sha256').update(readFileSync(join(__dirname, '__fixtures__/supplement-tick-cases.json'))).digest('hex');
  const swift = readCode(join(__dirname, '../../../ios/HealthRoadmapTests/SuggestedSupplementsTableTests.swift'));
  expect(/static let tableSHA256 = "([0-9a-f]{64})"/.exec(swift)?.[1], 'check the Swift against each changed row, then update tableSHA256').toBe(hash);
});
