/**
 * US-07 AC29 (A2-2 PR 0): while generateSuggestions is split into one card
 * builder per domain, the live function must return exactly what the frozen
 * copy of the old one returns: the whole array after withEvidence, compared as
 * JSON, so order, ids and every field count. The inputs are generated
 * (suggestion-cases.ts), not exhaustive. The date-dependent sections run in
 * UTC, Los Angeles and Auckland in one process (a forks child re-reads TZ).
 * The frozen copy and this test go in the split's last PR.
 *
 * Skipped inside the weekly mutation run: every worker Stryker forks carries
 * STRYKER_MUTATOR_WORKER (@stryker-mutator/core 10.1.1, child-process-proxy.js),
 * and there the frozen copy would kill nearly every suggestions.ts mutant and
 * hide what the real tests miss. Anywhere else the last test checks every case ran.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { generateSuggestions } from '../suggestions';
import { EDGE_NOW } from '../screening-rules.fixtures';
import { generateSuggestions as frozenSuggestions } from './suggestions-frozen';
import {
  demographicCases, edgeNowCases, limitCases, medicationCases, randomCases, screeningCases, thresholdCases, type Case,
} from './suggestion-cases';

/** Random records per seed, and the seeds: enough to reach rare joins, within the file's time budget. */
const RANDOM_PER_SEED = 2000;
const SEEDS = [20261204, 7];
const ZONES = ['UTC', 'America/Los_Angeles', 'Pacific/Auckland'];
/** Stryker's worker processes, and only they, carry this variable. */
const UNDER_MUTATION_RUN = process.env.STRYKER_MUTATOR_WORKER !== undefined;
let compared = 0;

const run = (f: typeof generateSuggestions, c: Case) =>
  JSON.stringify(f(c.inputs, c.results, c.unitSystem, c.medications, c.screenings, c.unitOverrides, c.now));

/** The cases where the two disagree, each with the first differing card, so a failure names what moved. */
function mismatches(cases: Case[]): string[] {
  const out: string[] = [];
  for (const c of cases) {
    const [live, old] = [run(generateSuggestions, c), run(frozenSuggestions, c)];
    if (live === old) continue;
    const [a, b] = [JSON.parse(live) as Array<{ id: string }>, JSON.parse(old) as Array<{ id: string }>];
    const at = a.findIndex((s, i) => JSON.stringify(s) !== JSON.stringify(b[i]));
    out.push(`${c.name}: card ${at === -1 ? b.length : at}: live ${JSON.stringify(a[at]?.id ?? a.length)} vs frozen ${JSON.stringify(b[at === -1 ? a.length : at]?.id ?? b.length)}`);
  }
  return out;
}
const expectSame = (cases: Case[]) => {
  expect(cases.length, 'a section built no cases').toBeGreaterThan(0);
  compared += cases.length;
  const bad = mismatches(cases);
  expect(bad.length, `${bad.length} of ${cases.length} differ:\n${bad.slice(0, 20).join('\n')}`).toBe(0);
};

const startZone = process.env.TZ;
afterAll(() => {
  if (startZone === undefined) delete process.env.TZ;
  else process.env.TZ = startZone;
});

describe.skipIf(UNDER_MUTATION_RUN)('US-07 AC29: the live plan matches the frozen plan, card for card', () => {
  it('every threshold, just below, at and just above, over five records', () => expectSame(thresholdCases()));
  it('every lab printed as a limit, either way, at and beside its cutoffs, and each lab left out', () => expectSame(limitCases()));
  it('sex, known and unknown age, a known minor, both unit systems, each per-metric override, half and swapped blood pressure', () => expectSame(demographicCases()));
  it('the weight and lipid medicine answer sets, alone, together and with no age', () => expectSame(medicationCases()));

  it('every screening answer fixture at every age edge', () => expectSame(screeningCases()));

  for (const zone of ZONES) {
    it(`${zone}: clocks at month and year edges, and a quarter of the screening fixtures on the clock edge`, () => {
      process.env.TZ = zone;
      expectSame([...edgeNowCases(), ...screeningCases(EDGE_NOW).filter((_, i) => i % 4 === 0)]);
    });
    it(`${zone}: seeded random records`, () => {
      process.env.TZ = zone;
      for (const seed of SEEDS) expectSame(randomCases(RANDOM_PER_SEED, seed));
    });
  }

  it('compared every case: no section was skipped or empty', () => expect(compared).toBeGreaterThan(40_000));
});
