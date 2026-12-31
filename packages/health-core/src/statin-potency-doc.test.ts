/**
 * US-06 AC10: the plan reads a statin's strength from STATIN_POTENCY to choose the next step. The clinical document
 * (`health_roadmap_algorithm.md`, "Statin Potency Table") states the same figures: a change in one place only fails.
 */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { MAX_STATIN_POTENCY, STATIN_DRUGS, STATIN_POTENCY } from './medication-options';

const section = readFileSync(new URL('../../../health_roadmap_algorithm.md', import.meta.url), 'utf8')
  .split('### Statin Potency Table')[1].split('\n### ')[0];

it('every statin dose has the figure the clinical document gives, and the document lists no other', () => {
  const documented = [...section.matchAll(/^\| (\w+) \| (\d.*) \|$/gm)].flatMap(([, drug, cells]) =>
    cells.split(', ').map((cell) => `${drug} ${cell}`));
  const coded = Object.entries(STATIN_DRUGS).flatMap(([drug, { doses, unit }]) =>
    doses.map((dose) => `${drug} ${dose}${unit}: ${STATIN_POTENCY[drug]?.[dose]}%`));
  expect(documented).toHaveLength(16);
  expect(coded.sort()).toEqual(documented.sort());
  expect(Object.values(STATIN_POTENCY).flatMap((doses) => Object.keys(doses))).toHaveLength(16);
});

it('the maximum is the highest figure, as the document states', () => {
  expect(section).toContain(`**Max potency:** ${MAX_STATIN_POTENCY}%`);
  expect(Math.max(...Object.values(STATIN_POTENCY).flatMap((doses) => Object.values(doses)))).toBe(MAX_STATIN_POTENCY);
});
