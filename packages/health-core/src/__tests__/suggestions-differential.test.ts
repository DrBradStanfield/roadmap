/**
 * US-07 AC29 (A2-2 PR 0): while generateSuggestions is split into one card
 * builder per domain, the live function must return exactly what the frozen
 * copy of the old one returns: the whole array after withEvidence, compared as
 * JSON, so order, ids and every field count. The inputs are generated
 * (suggestion-cases.ts, suggestion-cases-extra.ts), not exhaustive. Each call
 * gets its own deep-frozen clone of the case, checked unchanged afterwards, and
 * every exported object or array of the 13 shared modules (the evidence table,
 * thresholds, card tables, screening rules) is deep-frozen at load, so a builder
 * that writes to what it is given, or to shared module state, fails here
 * instead of hiding. The date-dependent sections run in UTC, Los
 * Angeles and Auckland in one process (a forks child re-reads TZ). Each section
 * asserts its exact case count. The frozen copy and this test go in the split's
 * last PR.
 *
 * Skipped inside the weekly mutation run: every worker Stryker forks carries
 * STRYKER_MUTATOR_WORKER (@stryker-mutator/core 10.1.1, child-process-proxy.js),
 * and there the frozen copy would kill nearly every suggestions.ts mutant and
 * hide what the real tests miss.
 */
import { afterEach, describe, expect, it } from 'vitest';
import * as types from '../types';
import * as evidence from '../evidence';
import * as bpTier from '../bp-tier';
import * as bmiThresholds from '../bmi-thresholds';
import * as screeningRules from '../screening-rules';
import * as colonoscopySchedule from '../colonoscopy-schedule';
import * as psaSchedule from '../psa-schedule';
import * as medicationCascades from '../medication-cascades';
import * as calculations from '../calculations';
import * as cardWording from '../card-wording';
import * as labLimits from '../lab-limits';
import * as units from '../units';
import * as unitsDisplay from '../units-display';
import { generateSuggestions } from '../suggestions';
import { EDGE_NOW } from '../screening-rules.fixtures';
import { generateSuggestions as frozenSuggestions } from './suggestions-frozen';
import {
  demographicCases, edgeNowCases, limitCases, medicationCases, randomCases, screeningCases, thresholdCases, type Case,
} from './suggestion-cases';
import { extraMedicationCases, extraShapeCases, psaCases, unitTierCases } from './suggestion-cases-extra';

/** Random records per seed, and the seeds: enough to reach rare joins, within the file's time budget. */
const RANDOM_PER_SEED = 2000;
const SEEDS = [20261204, 7];
const ZONES = ['UTC', 'America/Los_Angeles', 'Pacific/Auckland'];
/** Stryker's worker processes, and only they, carry this variable. */
const UNDER_MUTATION_RUN = process.env.STRYKER_MUTATOR_WORKER !== undefined;

/** Freeze an object graph in place (a Date is left as it is: its time is checked after the call instead). */
function deepFreeze<T>(value: T, seen = new Set<object>()): T {
  if (value && typeof value === 'object' && !(value instanceof Date) && !seen.has(value)) {
    seen.add(value);
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v, seen);
  }
  return value;
}

/** The live modules the frozen copy shares (freeze-suggestions.ts SHARED_MODULES), by name. */
const SHARED = {
  types, evidence, 'bp-tier': bpTier, 'bmi-thresholds': bmiThresholds, 'screening-rules': screeningRules,
  'colonoscopy-schedule': colonoscopySchedule, 'psa-schedule': psaSchedule, 'medication-cascades': medicationCascades,
  calculations, 'card-wording': cardWording, 'lab-limits': labLimits, units, 'units-display': unitsDisplay,
};
/** Every exported object or array constant of those modules, deep-frozen for this file's process (test setup only). */
const FROZEN_TABLES = Object.entries(SHARED).flatMap(([name, ns]) => Object.entries(ns)
  .filter(([, v]) => v !== null && typeof v === 'object')
  .map(([key, v]) => {
    deepFreeze(v);
    return `${name}.${key}`;
  }));

/** One call on its own frozen clone of the case; the clone must come back as it went in. */
function run(f: typeof generateSuggestions, c: Case): string {
  const own = deepFreeze(structuredClone(c));
  const before = JSON.stringify(own), time = own.now.getTime();
  const out = JSON.stringify(f(own.inputs, own.results, own.unitSystem, own.medications, own.screenings, own.unitOverrides, own.now));
  if (JSON.stringify(own) !== before || own.now.getTime() !== time) throw new Error(`${c.name}: the call changed its inputs`);
  return out;
}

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
/** Every case compared, and exactly as many as the section is meant to build. */
const expectSame = (cases: Case[], count: number) => {
  expect(cases.length, 'the section built a different number of cases: a generator changed').toBe(count);
  const bad = mismatches(cases);
  expect(bad.length, `${bad.length} of ${cases.length} differ:\n${bad.slice(0, 20).join('\n')}`).toBe(0);
};

const startZone = process.env.TZ;
afterEach(() => {
  if (startZone === undefined) delete process.env.TZ;
  else process.env.TZ = startZone;
});

describe.skipIf(UNDER_MUTATION_RUN)('US-07 AC29: the live plan matches the frozen plan, card for card', () => {
  it('the shared modules\' tables are frozen, the evidence table among them', () => {
    expect(FROZEN_TABLES).toContain('evidence.SUGGESTION_EVIDENCE');
    expect(FROZEN_TABLES.length, 'exported tables of the 13 shared modules (US-07 AC29 states this number)').toBe(50);
    for (const t of FROZEN_TABLES) {
      const [name, key] = t.split('.');
      expect(Object.isFrozen((SHARED as Record<string, Record<string, unknown>>)[name][key]), t).toBe(true);
    }
  });
  it('every threshold, just below, at and just above, over five records', () => expectSame(thresholdCases(), 735));
  it('every lab printed as a limit, either way, at and beside its cutoffs, and each lab left out', () => expectSame(limitCases(), 2148));
  it('sex, known and unknown age, a known minor, both unit systems, each per-metric override, half and swapped blood pressure', () => expectSame(demographicCases(), 2160));
  it('each tier of each marker, in each unit system, with its own unit overridden the other way', () => expectSame(unitTierCases(), 594));
  it('the weight and lipid medicine answer sets, alone, together and with no age', () => expectSame(medicationCases(), 6417));
  it('every listed GLP-1 and statin at no dose and each listed dose, and the statin-intolerant answers', () => expectSame(extraMedicationCases(), 1444));
  it('saved PSA rows, raised-before, printed limits, and a month either side of the repeat', () => expectSame(psaCases(), 856));
  it('undated DEXA results, an unknown method, an outdated lab eGFR, half a protein target, BMI 27', () => expectSame(extraShapeCases(), 145));
  it('every screening answer fixture at every age edge', () => expectSame(screeningCases(), 10594));

  for (const zone of ZONES) {
    it(`${zone}: clocks at month and year edges, and a quarter of the screening fixtures on the clock edge`, () => {
      process.env.TZ = zone;
      expectSame([...edgeNowCases(), ...screeningCases(EDGE_NOW).filter((_, i) => i % 4 === 0)], 3267);
    });
    it(`${zone}: saved PSA rows and the repeat's due date`, () => {
      process.env.TZ = zone;
      expectSame(psaCases(), 856);
    });
    it(`${zone}: seeded random records`, () => {
      process.env.TZ = zone;
      for (const seed of SEEDS) expectSame(randomCases(RANDOM_PER_SEED, seed), RANDOM_PER_SEED);
    });
  }
});
