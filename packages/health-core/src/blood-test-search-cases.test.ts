/**
 * US-83 AC5, US-73 AC8 and AC29: what Add blood test lists and offers, as one table from blood-test-search.ts over labSearch's own answers.
 * BloodTestSearchTableTests.swift replays it on the iPhone's own code. Made-up rows.
 * After a change: regenerate with -u, check the Swift against each changed row, then set its `tableSHA256`.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { readCode } from '../../../tests/source-code.mjs';
import { bloodTestSearch, heldBloodTests, type HeldTest } from './blood-test-search';
import { labSearch } from './lab-extraction';

const core = (key: string, label: string, unit: string): HeldTest => ({ id: key, key, core: true, label, unit });
const lab = (key: string, label: string, unit: string): HeldTest => ({ id: `lab:${key}`, key, core: false, label, unit });
/** In the order a record lists them: the core tests, PSA, then the lab's own. */
const ROWS = [
  core('ldl', 'LDL cholesterol', 'mg/dL'), core('creatinine', 'Creatinine', 'µmol/L'), core('lpa', 'Lp(a)', 'nmol/L'), core('psa', 'PSA', 'ng/mL'),
  lab('creatinine', 'Creatinine', 'g/L'), lab('ferritin', 'Ferritin', 'ng/mL'), lab('zeta marker', 'Zeta marker', 'zu/L'), lab('ldl', 'Zeta LDL', 'zu/L'), lab('psa', 'Zeta PSA', 'zu/L'),
  lab('cafe\u0301 marker', 'Cafe\u0301 marker', 'zu/L'),
];
const CASES: { name: string; typed: string; offersPsa?: boolean }[] = [
  { name: 'nothing typed lists the record\'s own', typed: '' },
  { name: 'spaces are nothing typed', typed: '  ' },
  { name: 'nothing typed, and the plan offers PSA', typed: '', offersPsa: true },
  { name: 'PSA offered is its own row', typed: 'psa', offersPsa: true },
  { name: 'PSA not offered is found by name only', typed: 'psa' },
  { name: 'a core test and a lab\'s own share a name', typed: 'creatinine' },
  { name: 'an alias finds the held row, whatever its label', typed: 'lipoprotein(a)' },
  { name: 'a catalogue test the record holds is its row', typed: ' ferr ' },
  { name: 'a catalogue test the record does not hold keeps its units', typed: 'vitamin d' },
  { name: 'a made-up test is found in other case', typed: 'ZETA MARKER' },
  { name: 'an accent stored as two characters is found when typed as one', typed: 'caf\u00E9' },
  { name: 'the search\'s matches come before those by label', typed: 'ldl' },
  { name: 'a name nothing knows is offered, trimmed', typed: '  Omega marker ' },
  { name: 'a longer name than one held is another test', typed: 'Zeta marker 2' },
];

const table = () => ({
  rows: ROWS,
  cases: CASES.map(({ name, typed, offersPsa = false }) => {
    const found = labSearch(typed);
    return { name, typed, offersPsa, found, ...bloodTestSearch(typed, heldBloodTests(ROWS, offersPsa), found) };
  }),
});

it('equals the committed table', async () => {
  await expect(`${JSON.stringify(table(), null, 1)}\n`).toMatchFileSnapshot('./__fixtures__/blood-test-search-cases.json');
});

it('US-83 AC5: PSA is listed only when the plan offers it, a held test is its own row, and only an unknown name is offered', () => {
  const said = Object.fromEntries(table().cases.map((c) => [c.name, c]));
  const rows = (name: string) => said[name].tests.map((t) => t.row);
  const plain = ['ldl', 'creatinine', 'lpa', 'lab:creatinine', 'lab:ferritin', 'lab:zeta marker', 'lab:ldl', 'lab:psa', 'lab:cafe\u0301 marker'];
  expect(rows('nothing typed lists the record\'s own')).toEqual(plain);
  expect(rows('spaces are nothing typed')).toEqual(plain);
  expect(rows('nothing typed, and the plan offers PSA')).toEqual([...plain.slice(0, 3), 'psa', ...plain.slice(3)]);
  expect(rows('PSA offered is its own row')[0]).toBe('psa');
  expect(said['PSA not offered is found by name only'].tests[0]).toEqual({ row: null, name: 'PSA', units: ['ng/mL'] });
  expect(rows('a core test and a lab\'s own share a name').filter(Boolean)).toEqual(['creatinine', 'lab:creatinine']);
  expect(rows('an alias finds the held row, whatever its label')[0]).toBe('lpa');
  expect(rows('a catalogue test the record holds is its row')[0]).toBe('lab:ferritin');
  expect(said['a catalogue test the record does not hold keeps its units'].tests[0]).toMatchObject({ row: null, units: ['nmol/L', 'ng/mL', 'µg/L'] });
  expect(said['a made-up test is found in other case'].tests).toEqual([{ row: 'lab:zeta marker', name: 'Zeta marker', units: ['zu/L'] }]);
  expect(rows('an accent stored as two characters is found when typed as one')).toEqual(['lab:cafe\u0301 marker']);
  expect([rows('the search\'s matches come before those by label')[0], rows('the search\'s matches come before those by label').at(-1)]).toEqual(['ldl', 'lab:ldl']);
  expect(Object.values(said).filter((c) => c.add !== null).map((c) => [c.add, c.tests])).toEqual([['Omega marker', []], ['Zeta marker 2', []]]);
  for (const { name, tests } of Object.values(said)) {
    const held = tests.flatMap((t) => t.row ?? []);
    expect(new Set(held).size, name).toBe(held.length);
  }
});

it('matches the hash the iPhone replay was checked against', () => {
  const hash = createHash('sha256').update(readFileSync(join(__dirname, '__fixtures__/blood-test-search-cases.json'))).digest('hex');
  const swift = readCode(join(__dirname, '../../../ios/HealthRoadmapTests/BloodTestSearchTableTests.swift'));
  expect(/static let tableSHA256 = "([0-9a-f]{64})"/.exec(swift)?.[1], 'check the Swift against each changed row, then update tableSHA256').toBe(hash);
});
