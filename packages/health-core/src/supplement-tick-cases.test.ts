/**
 * US-83 AC5, US-80 AC5, AC25 and AC31: what a tick on a suggested supplement saves (`ticks`) and the name its "Which one?" box saves (`names`), as one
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
const TICKS: { name: string; key: string; title: string; dose?: boolean; stopped?: SupplementSaved[]; changed?: string[] }[] = [
  { name: 'a new one takes the usual dose, and the list\'s name', key: 'creatine', title: 'Take creatine' },
  { name: 'one with a usual unit and no dose', key: 'omega3', title: 'Omega-3' },
  { name: 'one the search does not list takes no dose, and its title', key: 'invented', title: 'Invented' },
  { name: 'a row that offers no dose takes none', key: 'creatine', title: 'Creatine', dose: false },
  { name: 'a stopped one comes back with its name, dose and unit', key: 'creatine', title: 'Creatine', stopped: [saved('creatine', 'Brand X', 3.125, 'scoops')] },
  { name: 'a stopped one with no dose comes back with none', key: 'creatine', title: 'Creatine', stopped: [saved('creatine', 'Creatine')] },
  { name: 'one added by typing its name comes back under its own key', key: 'creatine', title: 'Creatine', stopped: [saved('custom_creatine', 'Creatine', 3, 'g')] },
  { name: 'typed as the row\'s title, in other case and spacing', key: 'omega3', title: 'Omega-3', stopped: [saved('custom_omega_3', ' OMEGA-3 ', 1000, 'mg')] },
  { name: 'typed with no dose comes back with none', key: 'creatine', title: 'Creatine', stopped: [saved('custom_creatine', 'Creatine')] },
  { name: 'of several, the one changed last', key: 'creatine', title: 'Creatine', changed: ['2026-02-01T00:00:00.000Z', '2026-04-01T00:00:00.000Z', '2026-03-01T00:00:00.000Z'],
    stopped: [saved('creatine', 'Brand X', 5, 'g'), saved('custom_creatine_2', 'creatine', 4, 'g'), saved('custom_creatine', 'Creatine', 3, 'g')] },
  { name: 'the row\'s own, when it changed last', key: 'creatine', title: 'Creatine', changed: ['2026-02-01T00:00:00.000Z', '2026-03-01T00:00:00.000Z'],
    stopped: [saved('custom_creatine', 'Creatine', 3, 'g'), saved('creatine', 'Brand X', 5, 'g')] },
  { name: 'another name is not it', key: 'creatine', title: 'Creatine', stopped: [saved('custom_creatine_hcl', 'Creatine HCl', 3, 'g')] },
  { name: 'another listed supplement given the name is not it', key: 'creatine', title: 'Creatine', stopped: [saved('omega3', 'Creatine', 3, 'g')] },
];
const NAMES: [typed: string, own: string][] = [['Brand X', 'Creatine'], ['  Brand X ', 'Creatine'], ['', 'Creatine'], [' \t', 'Creatine'], ['creatine', 'Creatine'], ['a'.repeat(120), 'Creatine']];

const table = () => ({
  ticks: TICKS.map(({ name, key, title, dose = true, stopped = [], changed = [] }) => {
    const card: Suggestion = { id: 'x', category: 'supplements', priority: 'info', title, description: 'Words.' };
    const row = { ...genericRow(key, card), card: null, dose };
    const records = stopped.map((s, i) => ({ supplementKey: s.key, supplementName: s.name, status: 'stopped', updatedAt: changed[i] }));
    const [shown] = shownSupplements({ rows: [row], exclusive: null, group: null, lines: [], fdaLine: null }, records).rows;
    return { name, row: shown, stopped, choices: CHOICES, saves: tickSave(shown, { stopped, choices: CHOICES }) };
  }),
  names: NAMES.map(([typed, own]) => ({ typed, own, named: whichOneName(typed, own) })),
});

it('equals the committed table', async () => {
  await expect(`${JSON.stringify(table(), null, 2)}\n`).toMatchFileSnapshot('./__fixtures__/supplement-tick-cases.json');
});

it('US-83 AC5, US-80 AC31: a stopped supplement comes back as it was, and an emptied name is the row\'s own', () => {
  const { ticks, names } = table();
  expect(ticks.map((t) => Object.values(t.saves))).toEqual([
    ['creatine', 'Creatine', 5, 'g'], ['omega3', 'Omega-3 (EPA/DHA)', null, 'mg'], ['invented', 'Invented', null, null], ['creatine', 'Creatine', null, null],
    ['creatine', 'Brand X', 3.125, 'scoops'], ['creatine', 'Creatine', null, null],
    ['custom_creatine', 'Creatine', 3, 'g'], ['custom_omega_3', ' OMEGA-3 ', 1000, 'mg'], ['custom_creatine', 'Creatine', null, null],
    ['custom_creatine_2', 'creatine', 4, 'g'], ['creatine', 'Brand X', 5, 'g'], ['creatine', 'Creatine', 5, 'g'], ['creatine', 'Creatine', 5, 'g'],
  ]);
  expect(names.map((n) => n.named)).toEqual(['Brand X', 'Brand X', 'Creatine', 'Creatine', 'creatine', 'a'.repeat(100)]);
});

it('matches the hash the iPhone replay was checked against', () => {
  const hash = createHash('sha256').update(readFileSync(join(__dirname, '__fixtures__/supplement-tick-cases.json'))).digest('hex');
  const swift = readCode(join(__dirname, '../../../ios/HealthRoadmapTests/SuggestedSupplementsTableTests.swift'));
  expect(/static let tableSHA256 = "([0-9a-f]{64})"/.exec(swift)?.[1], 'check the Swift against each changed row, then update tableSHA256').toBe(hash);
});
