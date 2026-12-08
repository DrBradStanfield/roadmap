// The golden (record-plan.golden.json) is read at GOLDEN_NOW in New Zealand, as blood-table.golden.json is:
// pinned so CI, which runs in UTC, reads the same `today` (a forks child picks the zone up; see vitest.config.ts).
process.env.TZ = 'Pacific/Auckland';

import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GOLDEN_NOW } from './blood-table.fixtures';
import { migrateFile } from './migrate';
import { getEgfrStatus } from './calc-grades';
import { getProteinKidneyStatus } from './kidney';
import { computePlan, planPayload, type Plan } from './plan';
import { computeRecordPlan, type RecordPlan } from './record-plan';
import { baseRecord, recordGoldenRecords, recordGrid, withDocumentFields, addLabEgfr } from './record-plan.fixtures';
import type { RoadmapFile } from './roadmap-file';
import type { Suggestion } from './types';

const GOLDEN = `${__dirname}/record-plan.golden.json`;

/** The full plan's cards the record plan keeps, by id. */
const KEPT = (id: string) => ['adults-only', 'measure-waist', 'measure-bp', 'protein-target', 'fiber', 'exercise', 'sleep'].includes(id)
  || id.startsWith('supplement-') || id.startsWith('skin-');

const migrate = (raw: unknown) => migrateFile(raw, { deviceId: 'golden', now: GOLDEN_NOW.toISOString() });

/** Built once: the golden records (raw and migrated) and the grid. */
const RECORDS = recordGoldenRecords();
const MIGRATED = Object.entries(RECORDS).map(([name, raw]): [string, RoadmapFile] => [name, migrate(raw)]);
const GRID = recordGrid();

/** The full plan, or null where it refuses (no usable height). */
function fullPlan(file: RoadmapFile, now = GOLDEN_NOW, overrides?: Parameters<typeof computePlan>[2]): Plan | null {
  try {
    return computePlan(file, now, overrides);
  } catch {
    return null;
  }
}

/** What the record plan must equal in the full plan: its kept cards in order, its numbers, rows and dates. */
function fullCounterpart(plan: Plan): RecordPlan {
  const { heightCm, idealBodyWeight, proteinTarget, bmi, waistToHeightRatio, age, knownMinor } = plan.results;
  // A known minor's adult readings: null in the full plan's payload, absent here (US-07 AC6).
  const adult = knownMinor ? {} : { idealBodyWeight, proteinTarget };
  const measures = Object.fromEntries(Object.entries({ heightCm, ...adult, bmi, waistToHeightRatio, age, knownMinor }).filter(([, v]) => v !== undefined));
  return {
    generatedAt: plan.generatedAt, today: plan.today, unitSystem: plan.unitSystem, currentRows: plan.currentRows, labs: plan.labs,
    excluded: plan.excluded, ...(plan.pressureOrder ? { pressureOrder: true } : {}),
    measures: measures as RecordPlan['measures'],
    suggestions: plan.results.suggestions.filter((s: Suggestion) => KEPT(s.id)),
  };
}

describe('US-77 AC3: the record plan\'s goldens', () => {
  const golden = JSON.parse(readFileSync(GOLDEN, 'utf8')) as Record<string, unknown>;
  const records = RECORDS;
  if (process.env.RECORD_PLAN_GOLDEN === 'write') {
    writeFileSync(GOLDEN, `${JSON.stringify(Object.fromEntries(Object.entries(records).map(([name, raw]) => [name, computeRecordPlan(migrate(raw), GOLDEN_NOW)])), null, 2)}\n`);
  }

  it('covers every golden record', () => {
    expect(Object.keys(golden).sort()).toEqual(Object.keys(records).sort());
  });

  it.each(Object.entries(records))('%s: identical to its golden', (name, raw) => {
    expect(JSON.parse(JSON.stringify(computeRecordPlan(migrate(raw), GOLDEN_NOW)))).toEqual(golden[name]);
  });

  it('shows no screening or medicine card: screening is not composed yet', () => {
    for (const raw of Object.values(records)) {
      const plan = computeRecordPlan(migrate(raw), GOLDEN_NOW);
      expect(plan?.suggestions.filter((s) => s.category === 'screening' || s.category === 'medication' || !KEPT(s.id)) ?? []).toEqual([]);
    }
  });

  it('refuses where the full plan refuses: no usable height', () => {
    const noHeight = migrate(RECORDS['no-height']);
    expect(fullPlan(noHeight)).toBeNull();
    expect(computeRecordPlan(noHeight, GOLDEN_NOW)).toBeNull();
  });
});

describe('US-77 AC3: every kept card and number equals the full plan\'s', () => {
  const cases: Array<[string, RoadmapFile]> = [
    ...MIGRATED,
    ...GRID,
  ];

  it.each(cases)('%s', (_name, file) => {
    const full = fullPlan(file);
    const record = computeRecordPlan(file, GOLDEN_NOW);
    expect(record).toEqual(full && fullCounterpart(full));
  });

  it('with per-field units, the protein card names the weight in the unit chosen for weight', () => {
    const file = addLabEgfr(baseRecord(), 50);
    const overrides = { weight: 'conventional' as const };
    const record = computeRecordPlan(file, GOLDEN_NOW, overrides);
    expect(record).toEqual(fullCounterpart(fullPlan(file, GOLDEN_NOW, overrides)!));
    expect(record?.suggestions.find((s) => s.id === 'protein-target')?.description).toMatch(/lb/);
  });

  it('the grid reaches each protein text and both targets (so the equality above is not vacuous)', () => {
    const protein = GRID.map(([, file]) => computeRecordPlan(file, GOLDEN_NOW)?.suggestions.find((s) => s.id === 'protein-target')?.description ?? '');
    expect(protein.some((d) => d.startsWith('Dr Brad suggests'))).toBe(true);
    expect(protein.some((d) => d.includes('Dr Brad\'s plan suggests'))).toBe(true);
    expect(protein.some((d) => d.includes('Dr Brad lowers his target to'))).toBe(true);
  });

  it('an exact eGFR of 50 reads the kidney caution; a lab limit of > 45 reads the standard text', () => {
    const text = (file: RoadmapFile) => computeRecordPlan(file, GOLDEN_NOW)?.suggestions.find((s) => s.id === 'protein-target')?.description;
    expect(text(addLabEgfr(baseRecord(), 50))).toMatch(/^If you have chronic kidney disease, kidney guidelines suggest less protein\. Dr Brad's plan suggests/);
    expect(text(addLabEgfr(baseRecord(), 45, '>'))).toMatch(/^Dr Brad suggests/);
    expect(text(addLabEgfr(baseRecord(), 40))).toMatch(/Dr Brad lowers his target to/);
  });

  it('never shows an eGFR it worked out: only a lab-printed one, as a plain lab row', () => {
    for (const [name, file] of GRID) {
      const record = computeRecordPlan(file, GOLDEN_NOW);
      expect(Object.keys(record?.measures ?? {})).not.toContain('eGFR');
      const egfrRows = record?.labs.filter((lab) => lab.key === 'egfr') ?? [];
      expect(egfrRows.length, name).toBe(name.includes('lab eGFR') ? 1 : 0);
    }
  });
});

describe('US-77 AC3: one protein card for both plans', () => {
  // The rule it replaced, kept here as the oracle: 'low' below 45, else 'reduced' when the eGFR's status word is
  // the 45-59 one and the eGFR is not from a lab limit.
  const stageWordRule = (eGFR: number | undefined, fromLimit: boolean) =>
    eGFR !== undefined && eGFR < 45 ? 'low'
      : eGFR !== undefined && !fromLimit && getEgfrStatus(eGFR) === 'Mildly to Moderately Decreased' ? 'reduced' : 'standard';

  it('the threshold pick equals the stage-word pick at every eGFR from 0 to 200 by 0.25, exact and from a limit', () => {
    const cases = [undefined, Number.NaN, ...Array.from({ length: 801 }, (_, i) => i / 4)].flatMap((e) => [[e, false], [e, true]] as const);
    expect(cases.filter(([e, limit]) => getProteinKidneyStatus(e, limit) !== stageWordRule(e, limit))).toEqual([]);
    expect(new Set(cases.map(([e, limit]) => getProteinKidneyStatus(e, limit)))).toEqual(new Set(['standard', 'reduced', 'low']));
  });
});

describe('US-77 AC3: a known minor sees no adult reading', () => {
  it.each(GRID.filter(([name]) => name.startsWith('known minor')))('%s', (_name, file) => {
    const record = computeRecordPlan(file, GOLDEN_NOW)!;
    const payload = planPayload(computePlan(file, GOLDEN_NOW));
    expect(payload.profile.idealBodyWeightKg).toBeNull();
    expect(payload.profile.proteinTargetG).toBeNull();
    expect(record.measures).not.toHaveProperty('idealBodyWeight');
    expect(record.measures).not.toHaveProperty('proteinTarget');
    expect(record.measures.knownMinor).toBe(true);
    expect(record.suggestions.map((s) => s.id)).toEqual(['adults-only']);
  });

  it('an adult in the same grid does see them (the control)', () => {
    const record = computeRecordPlan(GRID.find(([name]) => name === 'man 56, no eGFR')![1], GOLDEN_NOW)!;
    expect(record.measures).toEqual(expect.objectContaining({ idealBodyWeight: expect.any(Number), proteinTarget: expect.any(Number) }));
  });
});

describe('US-77 AC4: saved document fields change nothing in the record plan', () => {
  it.each([['adult', {}], ['known minor', { birthYear: 2012 }], ['no sex', { sex: undefined }]] as const)('%s', (_who, profile) => {
    const without = computeRecordPlan(withDocumentFields(baseRecord(profile), false), GOLDEN_NOW);
    const withFields = computeRecordPlan(withDocumentFields(baseRecord(profile), true), GOLDEN_NOW);
    const noDocuments = computeRecordPlan(baseRecord(profile), GOLDEN_NOW);
    expect(withFields).toEqual(without);
    expect(withFields).toEqual(noDocuments);
  });
});

describe('US-77 AC4: the record plan never writes to its record', () => {
  const deepFreeze = <T>(value: T): T => {
    if (value && typeof value === 'object') {
      for (const child of Object.values(value)) deepFreeze(child);
      Object.freeze(value);
    }
    return value;
  };

  it.each([...MIGRATED, ...GRID.slice(0, 40)])('%s', (_name, file) => {
    const before = JSON.stringify(file);
    const frozen = deepFreeze(JSON.parse(before) as RoadmapFile);
    expect(() => computeRecordPlan(frozen, GOLDEN_NOW)).not.toThrow();
    computeRecordPlan(file, GOLDEN_NOW);
    expect(JSON.stringify(file)).toBe(before);
  });
});
