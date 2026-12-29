/**
 * US-07 AC29: the plan's card order, pinned on today's main before
 * generateSuggestions is split into one builder per domain (A2-2). For a fixed
 * list of named records, the snapshot holds each record's cards in order: id,
 * priority and category. Every card id the code can emit appears in at least
 * one record; the list of ids is read from the code (suggestions.ts, any
 * suggestions-*.ts builder the split adds, and the card tables they draw on),
 * not typed here. This test stays after the split.
 * Synthetic records only; the clock is mid-month, local, so every zone agrees.
 */
import { readCode } from '../../../tests/source-code.mjs';
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { withPsaMeasurement } from './mappings';
import { generateSuggestions } from './suggestions';
import { getBMICategory } from './calculations';
import { SCREENING_RULES } from './screening-rules';
import type { HealthResults, MedicationInputs, ScreeningInputs, Suggestion, SuggestionInputs } from './types';
import type { MetricType, UnitSystem } from './units';

const NOW = new Date(2026, 9, 15, 12);

interface Rec {
  inputs?: Partial<SuggestionInputs>;
  results?: Partial<HealthResults>;
  meds?: Record<string, unknown>;
  screenings?: ScreeningInputs;
  unitSystem?: UnitSystem;
  overrides?: Partial<Record<MetricType, UnitSystem>>;
}

function plan(r: Rec): Suggestion[] {
  const results: HealthResults = { heightCm: 175, idealBodyWeight: 73.8, proteinTarget: 89, age: 45, waistToHeightRatio: 0.45, suggestions: [], ...r.results };
  if (results.bmi !== undefined && results.bmiCategory === undefined) results.bmiCategory = getBMICategory(results.bmi, results.waistToHeightRatio);
  return generateSuggestions({ heightCm: 175, sex: 'male', ...r.inputs }, results, r.unitSystem, r.meds as MedicationInputs | undefined, r.screenings, r.overrides, NOW);
}

const BP_OK = { systolicBp: 115, diastolicBp: 75 };
const weightOn = (meds: Record<string, unknown>): Rec => ({ inputs: BP_OK, results: { bmi: 32 }, meds });
const lipidOn = (meds: Record<string, unknown>): Rec => ({ inputs: { ...BP_OK, ldlC: 3.0 }, meds });
const woman = (age: number, screenings: ScreeningInputs): Rec => ({ inputs: { sex: 'female', ...BP_OK }, results: { age }, screenings });
const man = (age: number, screenings: ScreeningInputs): Rec => ({ inputs: BP_OK, results: { age },
  screenings: withPsaMeasurement(screenings, undefined, { birthYear: NOW.getFullYear() - age }, NOW) });
const smoker = { lungSmokingHistory: 'former_smoker', lungPackYears: 25 } as const;

/** The records, by name. Each name says what it is there to show. */
const RECORDS: Record<string, Rec> = {
  'a known minor': { results: { age: 16, knownMinor: true } },
  'nothing measured': { results: { waistToHeightRatio: undefined } },
  'a swapped blood pressure reading': { inputs: { pressureOrder: true } },
  'stage 1 blood pressure, kidneys fine': { inputs: { systolicBp: 135, diastolicBp: 85 }, results: { eGFR: 80 } },
  'stage 2 blood pressure, obese, no medicines tracked': { inputs: { systolicBp: 150, diastolicBp: 95 }, results: { bmi: 31, waistToHeightRatio: 0.6, eGFR: 60 } },
  'blood pressure crisis': { inputs: { systolicBp: 185, diastolicBp: 125 } },
  'HbA1c in the diabetes range': { inputs: { ...BP_OK, hba1c: 50 } },
  'HbA1c in the prediabetes range': { inputs: { ...BP_OK, hba1c: 40 } },
  'very high ApoB over high total cholesterol': { inputs: { ...BP_OK, apoB: 1.1, totalCholesterol: 7 } },
  'high ApoB': { inputs: { ...BP_OK, apoB: 0.8 } },
  'borderline ApoB beside high total cholesterol': { inputs: { ...BP_OK, apoB: 0.6, totalCholesterol: 6.5 } },
  'very high LDL': { inputs: { ...BP_OK, ldlC: 5.0 } },
  'high LDL': { inputs: { ...BP_OK, ldlC: 4.2 } },
  'borderline LDL beside borderline total cholesterol': { inputs: { ...BP_OK, ldlC: 3.5, totalCholesterol: 5.5 } },
  'LDL above target, below borderline': { inputs: { ...BP_OK, ldlC: 1.5 } },
  'very high non-HDL': { inputs: BP_OK, results: { nonHdlCholesterol: 6.0 } },
  'high non-HDL': { inputs: BP_OK, results: { nonHdlCholesterol: 5.0 } },
  'borderline non-HDL': { inputs: BP_OK, results: { nonHdlCholesterol: 4.5 } },
  'elevated Lp(a) with every factor and medicines answered': {
    inputs: { lpa: 150, ldlC: 3.0, systolicBp: 135, diastolicBp: 85, hba1c: 40 }, results: { bmi: 27 },
    meds: { statin: { drug: 'atorvastatin', dose: 20 }, ezetimibe: 'not_tolerated', pcsk9i: 'yes' },
  },
  'elevated Lp(a) alone, medicines not started': { inputs: { lpa: 150 }, meds: {} },
  'borderline Lp(a)': { inputs: { ...BP_OK, lpa: 100 } },
  'low HDL, a woman': { inputs: { sex: 'female', ...BP_OK, hdlC: 1.1 } },
  'very high triglycerides': { inputs: { ...BP_OK, triglycerides: 6.0 } },
  'raised triglycerides, does not drink': { inputs: { ...BP_OK, triglycerides: 2.0, alcohol: 'none' } },
  'elevated Lp(a) beside high total cholesterol': { inputs: { ...BP_OK, lpa: 150, totalCholesterol: 6.5 } },
  'low HDL beside very high triglycerides': { inputs: { ...BP_OK, hdlC: 0.9, triglycerides: 6.0 } },
  'very high LDL hides high total cholesterol': { inputs: { ...BP_OK, ldlC: 5.0, totalCholesterol: 7 } },
  'high LDL hides high total cholesterol': { inputs: { ...BP_OK, ldlC: 4.2, totalCholesterol: 6.5 } },
  'ApoB on target, LDL above it: no lipid diet (the top marker decides)': { inputs: { ...BP_OK, apoB: 0.45, ldlC: 3.0 } },
  'weight medicine, cascade not answered': weightOn({}),
  'GLP-1 with no dose': weightOn({ glp1: { drug: 'tirzepatide', dose: null } }),
  'GLP-1 at a low dose': weightOn({ glp1: { drug: 'tirzepatide', dose: 2.5 } }),
  'another GLP-1': weightOn({ glp1: { drug: 'other', dose: null } }),
  'no GLP-1: SGLT2 inhibitor next': weightOn({ glp1: { drug: 'no', dose: null } }),
  'no GLP-1, no SGLT2 inhibitor: weight steps complete': weightOn({ glp1: { drug: 'no', dose: null }, sglt2i: { drug: 'no', dose: null } }),
  'statin, cascade not answered': lipidOn({}),
  'statin not tolerated: PCSK9 inhibitor': lipidOn({ statin: { drug: 'not_tolerated', dose: null } }),
  'statin not tolerated, on a PCSK9 inhibitor: ezetimibe': lipidOn({ statin: { drug: 'not_tolerated', dose: null }, pcsk9i: 'yes' }),
  'statin not tolerated, on both: bempedoic acid': lipidOn({ statin: { drug: 'not_tolerated', dose: null }, ezetimibe: 'yes', pcsk9i: 'yes' }),
  'statin with no dose': lipidOn({ statin: { drug: 'atorvastatin', dose: null }, ezetimibe: 'yes' }),
  'statin at a low dose': lipidOn({ statin: { drug: 'atorvastatin', dose: 20 }, ezetimibe: 'yes' }),
  'statin at its top dose': lipidOn({ statin: { drug: 'atorvastatin', dose: 80 }, ezetimibe: 'yes' }),
  'both cascades, high blood pressure between them': {
    inputs: { ldlC: 3.0, hba1c: 45, systolicBp: 135, diastolicBp: 85 }, results: { bmi: 32, eGFR: 70 }, meds: {},
  },
  'both cascades, no birth year': {
    inputs: { ldlC: 3.0, hba1c: 45, systolicBp: 135, diastolicBp: 85 }, results: { age: undefined, bmi: 32, eGFR: 70 }, meds: {},
  },
  'lipid cascade only, no birth year': { inputs: { ldlC: 3.0, systolicBp: 135, diastolicBp: 85 }, results: { age: undefined }, meds: {} },
  'US units, ApoB and HbA1c in SI': {
    inputs: { sex: 'female', ...BP_OK, apoB: 0.8, hba1c: 40, hdlC: 1.1 }, results: { age: 55 }, unitSystem: 'conventional', overrides: { apob: 'si', hba1c: 'si' },
  },
  'man of 50, no screening answered': man(50, {}),
  'woman of 50, no screening answered': woman(50, {}),
  'woman of 30, no screening answered': woman(30, {}),
  'colorectal: FIT overdue': man(50, { colorectalMethod: 'fit_annual', colorectalLastDate: '2025-01', colorectalResult: 'normal' }),
  'colorectal: FIT up to date': man(50, { colorectalMethod: 'fit_annual', colorectalLastDate: '2026-04', colorectalResult: 'normal' }),
  'colorectal: abnormal FIT, follow-up not organized': man(50, { colorectalMethod: 'fit_annual', colorectalLastDate: '2026-04', colorectalResult: 'abnormal' }),
  'breast: overdue, up to date elsewhere': woman(50, { breastFrequency: 'annual', breastLastDate: '2025-01', breastResult: 'normal' }),
  'breast: up to date': woman(50, { breastFrequency: 'annual', breastLastDate: '2026-04' }),
  'breast: abnormal, follow-up scheduled': woman(50, { breastFrequency: 'annual', breastLastDate: '2026-04', breastResult: 'abnormal', breastFollowupStatus: 'scheduled' }),
  'cervical: overdue': woman(30, { cervicalMethod: 'pap_every_3yr', cervicalLastDate: '2022-01', cervicalResult: 'normal' }),
  'cervical: up to date': woman(30, { cervicalMethod: 'hpv_every_5yr', cervicalLastDate: '2026-04' }),
  'cervical: abnormal, follow-up completed': woman(30, { cervicalMethod: 'hpv_every_5yr', cervicalLastDate: '2025-04', cervicalResult: 'abnormal', cervicalFollowupStatus: 'completed', cervicalFollowupDate: '2025-06' }),
  'lung: smoker, not started': man(60, { ...smoker }),
  'lung: overdue': man(60, { ...smoker, lungScreening: 'annual_ldct', lungLastDate: '2025-01', lungResult: 'normal' }),
  'lung: up to date': man(60, { ...smoker, lungScreening: 'annual_ldct', lungLastDate: '2026-04' }),
  'lung: abnormal CT, under 20 pack-years': man(60, { lungSmokingHistory: 'former_smoker', lungPackYears: 10, lungScreening: 'annual_ldct', lungLastDate: '2026-04', lungResult: 'abnormal' }),
  'prostate: PSA raised, no discussion': man(55, { prostateLastDate: '2026-09', prostatePsaValue: 4.5 }),
  'prostate: screening, overdue': man(55, { prostateDiscussion: 'will_screen', prostateLastDate: '2024-01', prostatePsaValue: 2 }),
  'prostate: screening, up to date': man(55, { prostateDiscussion: 'will_screen', prostateLastDate: '2026-04', prostatePsaValue: 2 }),
  'prostate: raised PSA dated, repeat test': man(55, { prostateLastDate: '2026-04', prostatePsaValue: 4.5 }),
  'endometrial: bleeding to report': woman(50, { endometrialAbnormalBleeding: 'yes_need_to_report' }),
  'DEXA: overdue': woman(60, { dexaScreening: 'dexa_scan', dexaLastDate: '2020-01', dexaResult: 'normal' }),
  'DEXA: up to date': woman(60, { dexaScreening: 'dexa_scan', dexaLastDate: '2026-04', dexaResult: 'osteopenia' }),
  'a test chosen in each screening, no dates': woman(60, { ...smoker, colorectalMethod: 'colonoscopy_10yr', breastFrequency: 'annual', cervicalMethod: 'hpv_every_5yr', lungScreening: 'annual_ldct', dexaScreening: 'dexa_scan' }),
  'DEXA: osteoporosis, follow-up not organized': woman(60, { dexaScreening: 'dexa_scan', dexaLastDate: '2026-04', dexaResult: 'osteoporosis' }),
};

const SRC = (file: string) => readCode(new URL(file, import.meta.url));
const quoted = (text: string) => [...text.matchAll(/'([a-z0-9-]+)'/g)].map((m) => m[1]);
const literalIds = (file: string) => [...SRC(file).matchAll(/\bid: '([a-z0-9-]+)'/g)].map((m) => m[1]);
const unionOf = (name: string) => quoted(SRC('./medication-cascades.ts').match(new RegExp(`export type ${name} = ([^;]+);`))![1]);

/** The plan's card code: suggestions.ts and, once the split lands, every suggestions-*.ts builder beside it. */
const PLAN_FILES = readdirSync(new URL('.', import.meta.url)).filter((f) => /^suggestions(-[a-z-]+)?\.ts$/.test(f)).map((f) => `./${f}`);
const PLAN = PLAN_FILES.map(SRC).join('\n');

/** Every id the code can emit: the plan files' literal ids and REDUCE_ALCOHOL_ID's value, each cascade step as its
 *  card id, each screening row's start, overdue, up-to-date and follow-up cards, and the PSA and colonoscopy tables' ids. */
function emittableIds(): string[] {
  const ids = [
    ...PLAN_FILES.flatMap(literalIds),
    PLAN.match(/export const REDUCE_ALCOHOL_ID = '([a-z0-9-]+)'/)![1],
    ...unionOf('WeightStep').map((s) => `weight-med-${s}`),
    ...unionOf('LipidStep').map((s) => `med-${s}`),
    ...SCREENING_RULES.flatMap((r) => [
      `screening-${r.id}`,
      ...(r.cards.overdue ? [`screening-${r.id}-overdue`] : []),
      ...(r.cards.upToDate ? [`screening-${r.id}-upcoming`] : []),
      ...(r.choice.options.some((o) => 'testName' in o) ? [`screening-${r.id}-date`] : []),
      ...(r.result?.options.some((o) => 'followup' in o && o.followup) ? [`screening-${r.id}-followup`] : []),
    ]),
    ...literalIds('./psa-schedule.ts'),
    ...[...SRC('./screening-bleeding.ts').matchAll(/_ID = '([a-z0-9-]+)'/g)].map((m) => m[1]),
    ...[...SRC('./bp-crisis.ts').matchAll(/_ID = '([a-z0-9-]+)'/g)].map((m) => m[1]),
    ...literalIds('./colonoscopy-schedule.ts'),
  ];
  // The templates the code fills in, so the list cannot miss a family by reading only literals.
  expect(PLAN).toContain('id: `weight-med-${step}`');
  expect(PLAN).toContain('id: `med-${step}`');
  expect(PLAN).toContain('id: `screening-${r.id}`');
  return [...new Set(ids)].sort();
}

// Pin the invariant supplement block once. Its position stays in every record snapshot.
const supplementCards: Suggestion[] = JSON.parse(readFileSync(new URL('./__fixtures__/supplement-cards.json', import.meta.url), 'utf8'));
function order(cards: Suggestion[]) {
  const rows = cards.map((c) => `${c.id} ${c.priority} ${c.category}`);
  const first = cards.findIndex(c => c.category === 'supplements');
  if (first !== -1) {
    expect(cards.slice(first, first + supplementCards.length)).toEqual(supplementCards);
    rows.splice(first, supplementCards.length, 'supplement-cards.json');
  }
  return rows;
}

describe('US-07 AC29: the plan\'s card order, record by record', () => {
  const plans = Object.fromEntries(Object.entries(RECORDS).map(([name, r]) => [name, plan(r)]));

  it('each record\'s cards, in order, with priority and category', () => {
    expect(Object.fromEntries(Object.entries(plans).map(([name, s]) => [name, order(s)]))).toMatchSnapshot();
  });

  it('every card id the code can emit shows in at least one record, and no record shows an id outside that list', () => {
    const emittable = emittableIds();
    const shown = new Set(Object.values(plans).flatMap((s) => s.map((c) => c.id)));
    // The record plan's own split sleep and exercise cards (suggestions-lifestyle-always.ts) live beside the full plan's.
    const recordOnly = new Set(['exercise-cardio', 'exercise-strength', 'exercise-movement', 'sleep-cool-room', 'sleep-dark-room', 'sleep-light-evening', 'sleep-schedule']);
    expect(emittable.filter((id) => !shown.has(id) && !recordOnly.has(id)), 'ids no record reaches').toEqual([]);
    expect([...shown].filter((id) => !emittable.includes(id)).sort(), 'ids missing from the list read from the code').toEqual([]);
    expect(emittable.length, "the list read from the code is not empty").toBeGreaterThan(80);
  });
});
