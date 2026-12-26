// The golden (record-plan.golden.json) is read at GOLDEN_NOW in New Zealand, as blood-table.golden.json is:
// pinned so CI, which runs in UTC, reads the same `today` (a forks child picks the zone up; see vitest.config.ts).
process.env.TZ = 'Pacific/Auckland';

import { RECORD_SHORTER_REASONS, recordLipidDietCard, recordLowSaltCard } from './suggestions-lifestyle-always';
import { SCOPE_AND_LIFESTYLE_EVIDENCE, SUPPLEMENT_AND_SKIN_EVIDENCE } from './evidence-general';
import { RECORD_RETINOID_TEXT, RETINOID_TEXT } from './card-wording-general';
import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GOLDEN_NOW } from './blood-table.fixtures';
import { migrateFile } from './migrate';
import { getEgfrStatus } from './calc-grades';
import { getProteinKidneyStatus } from './kidney';
import { computePlan, planPayload, type Plan } from './plan';
import { computeRecordPlan, type RecordPlan } from './record-plan';
import { RECORD_SCREENING_VIEWS } from './record-screening';
import { baseRecord, recordGoldenRecords, recordGrid, withDocumentFields, addCreatinine, addLabEgfr } from './record-plan.fixtures';
import type { RoadmapFile } from './roadmap-file';
import type { Suggestion } from './types';
import { RECORD_ALCOHOL_EVIDENCE, RECORD_SLEEP_FITNESS_EVIDENCE, recordAlcoholCards, recordFitnessCards, recordSleepCards } from './suggestions-lifestyle-always';
import { attachEvidence } from './suggestions-context';
import type { UnitSystem } from './units';

const GOLDEN = `${__dirname}/record-plan.golden.json`;

/** The full plan's cards the record plan keeps, by id; it shows its own sleep and fitness cards in place of
 *  'exercise' and 'sleep'. */
const KEPT = (id: string) => ['adults-only', 'measure-waist', 'measure-bp', 'protein-target', 'fiber', 'high-potassium', 'exercise', 'sleep'].includes(id)
  || id.startsWith('supplement-') || id.startsWith('skin-');
const RECORD_FITNESS = ['exercise-cardio', 'exercise-strength', 'exercise-movement'];
const RECORD_SLEEP = ['sleep-schedule', 'sleep-cool-room', 'sleep-dark-room', 'sleep-light-evening'];
const RECORD_OWN = [...RECORD_FITNESS, ...RECORD_SLEEP, 'reduce-alcohol', 'low-salt', 'lipid-diet'];

/** The record's own cards for the full plan's one exercise and one sleep card. */
const recordSwap = (s: Suggestion, unitSystem: UnitSystem): Suggestion[] =>
  s.id === 'exercise' ? attachEvidence(recordFitnessCards(), RECORD_SLEEP_FITNESS_EVIDENCE)
    : s.id === 'sleep' ? attachEvidence(recordSleepCards(unitSystem), RECORD_SLEEP_FITNESS_EVIDENCE) : [s];
/** The protein card without its words, which the record plan writes its own way (same grams, same kidney step). */
const proteinWordsOut = (plan: RecordPlan | null) => plan && {
  ...plan, suggestions: plan.suggestions.map((s) => (s.id === 'protein-target' ? { ...s, title: undefined, description: undefined } : s)),
};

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

/** The record plan's own alcohol card (Brad 2026-12-09): right after fiber, for every adult but one who does not drink. */
function withRecordAlcohol(cards: Suggestion[], alcohol: string | undefined): Suggestion[] {
  const at = cards.findIndex((s) => s.id === 'fiber');
  if (at < 0) return cards;
  // Low salt before fiber and the lipid diet after it (after the full plan's own potassium card, where it shows), every
  // adult, as the record plan places them (Brad 2026-12-09, 2026-12-10).
  const after = cards[at + 1]?.id === 'high-potassium' ? at + 2 : at + 1;
  return [...cards.slice(0, at), ...attachEvidence([recordLowSaltCard()], RECORD_SHORTER_REASONS), ...cards.slice(at, after),
    ...attachEvidence([recordLipidDietCard()], SCOPE_AND_LIFESTYLE_EVIDENCE),
    ...attachEvidence(recordAlcoholCards(alcohol), RECORD_ALCOHOL_EVIDENCE), ...cards.slice(after)];
}
/** The record plan without its screening cards, which follow a named authority's table, not the full plan's
 *  (record-screening.test.ts). Everything else must equal the full plan. */
const withoutScreening = (plan: RecordPlan | null) => plan && { ...plan, suggestions: plan.suggestions.filter((s) => s.category !== 'screening') };

/** What the record plan must equal in the full plan: its kept cards in order, its numbers, rows and dates. */
function fullCounterpart(plan: Plan): RecordPlan {
  const { heightCm, idealBodyWeight, proteinTarget, bmi, waistToHeightRatio, age, knownMinor, nonHdlCholesterol } = plan.results;
  // A known minor's adult readings: null in the full plan's payload, absent here (US-07 AC6).
  const adult = knownMinor ? {} : { idealBodyWeight, proteinTarget };
  const measures = Object.fromEntries(Object.entries({ heightCm, ...adult, bmi, waistToHeightRatio, age, knownMinor, nonHdlCholesterol }).filter(([, v]) => v !== undefined));
  return {
    generatedAt: plan.generatedAt, today: plan.today, unitSystem: plan.unitSystem, currentRows: plan.currentRows, labs: plan.labs,
    excluded: plan.excluded, ...(plan.pressureOrder ? { pressureOrder: true } : {}),
    measures: measures as RecordPlan['measures'],
    suggestions: withRecordAlcohol(plan.results.suggestions.filter((s: Suggestion) => KEPT(s.id)), plan.inputs.alcohol)
      .flatMap((s) => recordSwap(s, plan.unitSystem))
      // The record's blood pressure prompt has no goal sentence (Brad 2026-12-10).
      .map((s) => (s.id === 'measure-bp' ? { ...s, description: s.description.replace(' Dr Brad aims for below 120/80 (130/80 if you\'re frail).', ''), ...RECORD_SHORTER_REASONS['measure-bp'] } : s))
      // The record's retinoid card names no prescription medicine (US-77 AC8).
      .map((s) => (s.id === 'skin-retinoid' ? { ...s, description: RECORD_RETINOID_TEXT, reason: s.reason?.replace(' A randomised trial found Adapalene 0.3% comparable in efficacy to Tretinoin 0.05% for treating photoaging, with a similar safety profile.', ''), references: s.references?.filter((r) => !r.label.startsWith('Bagatin')) } : s)),
    screeningViews: RECORD_SCREENING_VIEWS,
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

  it('low salt, fiber, the lipid diet, then alcohol, for every adult whatever the values; a "does not drink" answer leaves alcohol out', () => {
    for (const [name, file] of [...MIGRATED, ...GRID]) {
      const ids = computeRecordPlan(file, GOLDEN_NOW)?.suggestions.map((s) => s.id) ?? [];
      if (!ids.includes('fiber')) continue;
      const none = file.profile.alcohol === 'none';
      const after = ids.indexOf('lipid-diet');
      expect(ids.slice(ids.indexOf('fiber') - 1, after + 1).filter((id) => id !== 'high-potassium'), name).toEqual(['low-salt', 'fiber', 'lipid-diet']);
      expect(ids[after + 1] === 'reduce-alcohol', name).toBe(!none);
    }
    const sober = baseRecord({ alcohol: 'none' });
    expect(computeRecordPlan(sober, GOLDEN_NOW)?.suggestions.map((s) => s.id)).not.toContain('reduce-alcohol');
    const card = computeRecordPlan(baseRecord(), GOLDEN_NOW)?.suggestions.find((s) => s.id === 'reduce-alcohol');
    expect(card?.description).not.toMatch(/triglycer|weight|blood pressure/i);
  });

  it('shows no medicine card, and no card but a kept one, the record alcohol card or a record screening card', () => {
    for (const raw of Object.values(records)) {
      const plan = computeRecordPlan(migrate(raw), GOLDEN_NOW);
      expect(plan?.suggestions.filter((s) => s.category === 'medication' || (s.category !== 'screening' && !(KEPT(s.id) || RECORD_OWN.includes(s.id)))) ?? []).toEqual([]);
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
    expect(proteinWordsOut(withoutScreening(record))).toEqual(full && proteinWordsOut(fullCounterpart(full)));
  });

  it('with per-field units, the protein card names the weight in the unit chosen for weight', () => {
    const file = addLabEgfr(baseRecord(), 50);
    const overrides = { weight: 'conventional' as const };
    const record = computeRecordPlan(file, GOLDEN_NOW, overrides);
    expect(proteinWordsOut(withoutScreening(record))).toEqual(proteinWordsOut(fullCounterpart(fullPlan(file, GOLDEN_NOW, overrides)!)));
    expect(record?.suggestions.find((s) => s.id === 'protein-target')?.description).toMatch(/lb/);
  });

  it('the grid reaches each protein text (so the equality above is not vacuous)', () => {
    const protein = GRID.map(([, file]) => computeRecordPlan(file, GOLDEN_NOW)?.suggestions.find((s) => s.id === 'protein-target')?.description ?? '');
    expect(protein.some((d) => d.startsWith('About 1.2 g of protein per kg'))).toBe(true);
    expect(protein.some((d) => d.includes('protein needs are often lower'))).toBe(true);
    expect(protein.some((d) => d.startsWith('A lower amount for'))).toBe(true);
  });

  it('the record protein card per kidney band: same grams as the full plan, its own words; the full plan\'s words stay', () => {
    const card = (file: RoadmapFile) => computeRecordPlan(file, GOLDEN_NOW)?.suggestions.find((s) => s.id === 'protein-target');
    const fullCard = (file: RoadmapFile) => fullPlan(file)?.results.suggestions.find((s) => s.id === 'protein-target');
    const cases: Array<[RoadmapFile, RegExp, RegExp]> = [
      [baseRecord(), /^About 1\.2 g of protein per kg of ideal body weight a day supports muscle\. For an ideal body weight of [\d.]+ ?kg, that is about (\d+)g a day\.$/, /^Dr Brad suggests/],
      [addLabEgfr(baseRecord(), 45, '>'), /^About 1\.2 g of protein per kg of ideal body weight a day supports muscle\. For an ideal body weight of [\d.]+ ?kg, that is about (\d+)g a day\.$/, /^Dr Brad suggests/],
      [addLabEgfr(baseRecord(), 50), /^About (\d+)g of protein a day \(based on [\d.]+ ?kg\)\. With lower kidney function, protein needs are often lower\. Ask your doctor what amount is right for you\.$/, /Dr Brad's plan suggests/],
      [addLabEgfr(baseRecord(), 40), /^A lower amount for [\d.]+ ?kg is about (\d+)g of protein a day\. With lower kidney function, guidelines often suggest less protein\. Ask your doctor what amount is right for you\.$/, /Dr Brad lowers his target to/],
    ];
    for (const [file, recordText, fullText] of cases) {
      const record = card(file)!;
      const full = fullCard(file)!;
      const grams = Number(record.description.match(recordText)?.[1]);
      expect(record.title).toBe(`Daily protein: ${grams}g`);
      expect(full.title).toBe(`Daily protein target: ${grams}g`);
      expect(full.description).toMatch(fullText);
      expect(`${record.title} ${record.description}`).not.toMatch(/Dr Brad|target|reference/);
    }
    // The grams step down below 45 only: 1.0 g/kg there, 1.2 g/kg at 45 to 59 and above.
    const grams = (file: RoadmapFile) => Number(card(file)!.title.match(/(\d+)g$/)?.[1]);
    expect(grams(addLabEgfr(baseRecord(), 50))).toBe(grams(baseRecord()));
    expect(grams(addLabEgfr(baseRecord(), 40))).toBeLessThan(grams(baseRecord()));
  });

  it('US-77 AC50: strength has its own reason and five sources in order', () => {
    const cards = computeRecordPlan(baseRecord(), GOLDEN_NOW)!.suggestions;
    const cardio = cards.find(s => s.id === 'exercise-cardio')!;
    const strength = cards.find(s => s.id === 'exercise-strength')!;
    expect(strength.reason).not.toBe(cardio.reason);
    expect(cardio.reason).toBe(fullPlan(baseRecord())!.results.suggestions.find(s => s.id === 'exercise')!
      .reason!.replace(', plus muscle-strengthening activity on 2 or more days a week', ''));
    expect(strength.references?.map(ref => ref.label.split(' – ')[0])).toEqual([
      'Bull 2020', 'Piercy 2018', 'Currier 2023', 'Liu 2009', 'Momma 2022',
    ]);
  });

  it('every adult gets the same sleep and fitness cards, in order, whatever the values; the room temperature follows the units', () => {
    let adults = 0;
    for (const [name, file] of [...MIGRATED, ...GRID]) {
      const plan = computeRecordPlan(file, GOLDEN_NOW);
      if (!plan || plan.measures.knownMinor) continue;
      adults++;
      const own = plan.suggestions.filter((s) => s.category === 'sleep' || s.category === 'exercise');
      expect(own.map((s) => s.id), name).toEqual([...RECORD_FITNESS, ...RECORD_SLEEP]);
      expect(own, name).toEqual(attachEvidence([...recordFitnessCards(), ...recordSleepCards(plan.unitSystem)], RECORD_SLEEP_FITNESS_EVIDENCE));
      const cool = own.find((s) => s.id === 'sleep-cool-room')!.description;
      expect(cool, name).toMatch(plan.unitSystem === 'conventional' ? /64 to 68 °F/ : /18 to 20 °C/);
    }
    expect(adults).toBeGreaterThan(10);
    const us = computeRecordPlan(baseRecord({ unitSystem: 'conventional' }), GOLDEN_NOW)!;
    expect(us.suggestions.find((s) => s.id === 'sleep-cool-room')?.description).toBe('Around 64 to 68 °F.');
    const si = computeRecordPlan(baseRecord(), GOLDEN_NOW)!;
    expect(si.suggestions.find((s) => s.id === 'sleep-cool-room')?.description).toBe('Around 18 to 20 °C.');
  });

  // A safety withhold kept in the record (Brad 2026-12-10, pending his confirmation): potassium advice only with a
  // current eGFR of 45 or more, exactly as the full plan gates it; unknown or outdated, withheld in both.
  it.each([
    ['lab eGFR 46', addLabEgfr(baseRecord(), 46), true],
    ['lab eGFR 45', addLabEgfr(baseRecord(), 45), true],
    ['lab eGFR 44', addLabEgfr(baseRecord(), 44), false],
    ['eGFR unknown', baseRecord(), false],
    // A newer creatinine outdates the lab's eGFR: both plans read the one worked out from it (104 here).
    ['lab eGFR 40 outdated by a newer creatinine', addCreatinine(addLabEgfr(baseRecord(), 40), 70), true],
    ['a creatinine alone, eGFR worked out below 45', addCreatinine(baseRecord(), 200), false],
  ] as const)('the potassium card follows the full plan\'s gate: %s', (_name, file, shown) => {
    const has = (ids: string[] | undefined) => ids?.includes('high-potassium');
    expect(has(computeRecordPlan(file, GOLDEN_NOW)?.suggestions.map((s) => s.id))).toBe(shown);
    expect(has(fullPlan(file)?.results.suggestions.map((s) => s.id))).toBe(shown);
  });

  // US-77 AC15: the full plan's abnormal-uterine-bleeding card, raised by a symptom answer, stays on the web only.
  it('the bleeding card shows on the full plan when the person says there is bleeding to report, never on the record (US-77 AC15)', () => {
    const woman = (answer: string) => ({ ...baseRecord({ sex: 'female', birthYear: 1975 }), screenings: { ...baseRecord().screenings, endometrialAbnormalBleeding: answer } }) as RoadmapFile;
    const pick = (ss: Suggestion[] | undefined) => ss?.find((x) => x.id === 'screening-endometrial-bleeding');
    expect(pick(fullPlan(woman('yes_need_to_report'))!.results.suggestions)).toMatchObject({ priority: 'urgent', title: 'Report abnormal uterine bleeding' });
    for (const answer of ['yes_need_to_report', 'no', 'yes_reported']) {
      expect(pick(computeRecordPlan(woman(answer), GOLDEN_NOW)?.suggestions), answer).toBeUndefined();
    }
  });

  it('the record retinoid card names no prescription medicine: the full plan\'s words less "or Tretinoin" and its prescription sentence (US-77 AC8)', () => {
    expect(RECORD_RETINOID_TEXT).toBe(RETINOID_TEXT.replace(' or Tretinoin', '').replace(' Tretinoin needs a prescription.', ''));
    expect(RECORD_RETINOID_TEXT).not.toMatch(/tretinoin|prescription/i);
    const record = computeRecordPlan(baseRecord(), GOLDEN_NOW)?.suggestions.find((s) => s.id === 'skin-retinoid');
    expect(record?.description).toBe(RECORD_RETINOID_TEXT);
    // The whole card, its reason, references and tags included, names neither (US-77 AC8).
    expect(JSON.stringify(record)).not.toMatch(/tretinoin|prescription/i);
    expect(record?.reason).toBe(SUPPLEMENT_AND_SKIN_EVIDENCE['skin-retinoid'].reason.replace(' A randomised trial found Adapalene 0.3% comparable in efficacy to Tretinoin 0.05% for treating photoaging, with a similar safety profile.', ''));
    expect(record?.references).toEqual(SUPPLEMENT_AND_SKIN_EVIDENCE['skin-retinoid'].references.filter((r) => !r.label.startsWith('Bagatin')));
    expect(record?.references?.length).toBeGreaterThan(0);
    // The full plan keeps its reason and references.
    const full = fullPlan(baseRecord())?.results.suggestions.find((s) => s.id === 'skin-retinoid');
    expect(full?.reason).toBe(SUPPLEMENT_AND_SKIN_EVIDENCE['skin-retinoid'].reason);
    expect(full?.references).toEqual(SUPPLEMENT_AND_SKIN_EVIDENCE['skin-retinoid'].references);
    expect(fullPlan(baseRecord())?.results.suggestions.find((s) => s.id === 'skin-retinoid')?.description).toBe(RETINOID_TEXT);
    // skin-advanced is the full plan's, word for word.
    const advanced = (ss: Suggestion[] | undefined) => ss?.find((s) => s.id === 'skin-advanced');
    expect(advanced(computeRecordPlan(baseRecord(), GOLDEN_NOW)?.suggestions)).toEqual(advanced(fullPlan(baseRecord())?.results.suggestions));
  });

  it('the record low-salt reason keeps only the sodium paragraph: the card shows no salt-substitute line (US-77 AC8)', () => {
    const full = SCOPE_AND_LIFESTYLE_EVIDENCE['low-salt'].reason;
    const record = computeRecordPlan(baseRecord(), GOLDEN_NOW)?.suggestions.find((s) => s.id === 'low-salt')?.reason;
    expect(full).toContain('salt substitute');
    expect(record).toBe(full.split('\n\n')[0]);
    expect(record).not.toMatch(/eGFR|substitute|plan/i);
  });

  it('the record blood pressure prompt\'s reason carries no target: the goal paragraph is left out (US-77 AC8)', () => {
    const file = { ...baseRecord(), measurements: baseRecord().measurements.filter((m) => m.metricType === 'weight') };
    const record = computeRecordPlan(file, GOLDEN_NOW)?.suggestions.find((s) => s.id === 'measure-bp')?.reason;
    const full = fullPlan(file)?.results.suggestions.find((s) => s.id === 'measure-bp')?.reason;
    expect(full).toContain('This plan aims for <120/80 mmHg');
    expect(record).toBe(full!.split('\n\n')[0]);
    expect(record).not.toMatch(/aims for|plan/i);
  });

  it('the record blood pressure prompt has no goal sentence; the full plan\'s keeps it', () => {
    const file = { ...baseRecord(), measurements: baseRecord().measurements.filter((m) => m.metricType === 'weight') };
    const record = computeRecordPlan(file, GOLDEN_NOW)?.suggestions.find((s) => s.id === 'measure-bp')?.description;
    const full = fullPlan(file)?.results.suggestions.find((s) => s.id === 'measure-bp')?.description;
    expect(full).toBe(`${record} Dr Brad aims for below 120/80 (130/80 if you're frail).`);
    expect(record).toMatch(/then add your reading\.$/);
  });

  it('the full plan still shows its one exercise and one sleep card, and none of the record\'s', () => {
    const ids = fullPlan(baseRecord())!.results.suggestions.map((s) => s.id);
    expect(ids).toEqual(expect.arrayContaining(['exercise', 'sleep']));
    expect(ids.filter((id) => RECORD_FITNESS.includes(id) || RECORD_SLEEP.includes(id))).toEqual([]);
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
