/**
 * More generated inputs for the old-against-new suggestions check (US-07 AC29),
 * for the shapes review found missing: saved PSA rows (as the plan maps them,
 * `planPsa` then `withPsaMeasurement`), raised-before and printed limits, and
 * clocks a month either side of the 3-month repeat; each tier card with a unit
 * override that differs from the global unit; every listed GLP-1 and statin at
 * no dose and each listed dose; undated DEXA results; and the small shapes no
 * other section fixes (an outdated lab eGFR, half a protein target, an unknown
 * screening method). Synthetic records only.
 */
import { getBMICategory } from '../calculations';
import { withRowValue } from '../lab-limits';
import { withPsaMeasurement } from '../mappings';
import { planPsa } from '../measurement-history';
import { GLP1_DRUGS, STATIN_DRUGS } from '../medication-options';
import type { HealthResults, MedicationInputs, ScreeningInputs, SuggestionInputs } from '../types';
import {
  APOB_THRESHOLDS, HBA1C_THRESHOLDS, HDL_THRESHOLDS, LDL_THRESHOLDS, LPA_THRESHOLDS, NON_HDL_THRESHOLDS, TOTAL_CHOLESTEROL_THRESHOLDS,
  TRIGLYCERIDES_THRESHOLDS, type MetricType, type UnitSystem,
} from '../units';
import type { Case } from './suggestion-cases';

/** A saved PSA row: value, day, and the lab's comparator when it printed a limit. */
export type PsaRow = [value: number, day: string, comparator?: '<' | '<=' | '>' | '>='];

/** The screening answers the plan computes from, given saved PSA rows: the same mapping plan-from-inputs.ts runs. */
export function withPsaRows(s: ScreeningInputs, rows: readonly PsaRow[], now: Date): ScreeningInputs {
  if (!rows.length) return s;
  const measured = rows.map(([value, day, comparator], i) => ({
    id: `psa-${i}`, metricType: 'psa', value, recordedAt: day, createdAt: `${day}T08:00:00Z`, ...(comparator ? { comparator } : {}),
  }));
  return withPsaMeasurement(s, planPsa(measured, now, s));
}

const nums = (o: object): number[] => Object.values(o).filter((v): v is number => typeof v === 'number');
const flip = (u: UnitSystem): UnitSystem => (u === 'si' ? 'conventional' : 'si');
const MID_MONTH = (): Date => new Date(2026, 9, 15, 12);
const meds = (m: Record<string, unknown>): MedicationInputs => m as MedicationInputs;
function resultsOf(r: Partial<HealthResults>): HealthResults {
  const out: HealthResults = { heightCm: 175, idealBodyWeight: 73.8, proteinTarget: 89, suggestions: [], ...r };
  if (out.bmi !== undefined && out.bmiCategory === undefined) out.bmiCategory = getBMICategory(out.bmi, out.waistToHeightRatio);
  return out;
}
/** A local day `months` before mid-October 2026, on day `day` (YYYY-MM-DD). */
const dayBefore = (months: number, day = 15) => {
  const d = new Date(2026, 9 - months, day);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Prostate: every discussion answer, with and without a dated answer and value, over saved PSA rows of each kind. */
export function psaCases(): Case[] {
  const out: Case[] = [];
  const RAISED: PsaRow = [4.5, '2026-03-10'];
  const ROWS: Array<[string, PsaRow[]]> = [
    ['no rows', []], ['raised row', [RAISED]], ['raised then < 5', [RAISED, [5, '2026-06-10', '<']]],
    ['raised then < 3', [RAISED, [3, '2026-06-10', '<']]], ['raised then <= 4', [RAISED, [4, '2026-06-10', '<=']]],
    ['> 100', [[100, '2026-06-10', '>']]], ['normal row', [[2.0, '2026-06-10']]], ['raised then normal', [RAISED, [2.0, '2026-06-10']]],
    ['< 0.1', [[0.1, '2026-06-10', '<']]], ['>= 4.0', [[4.0, '2026-06-10', '>=']]],
  ];
  const discussions = [undefined, 'not_yet', 'elected_not_to', 'will_screen'] as const;
  for (const now of [new Date('2026-10-01T12:00:00Z'), MID_MONTH()]) {
    for (const d of discussions) for (const last of [undefined, '2026-04', '2026-08']) for (const value of [undefined, 2, 4.5]) for (const [rowsName, rows] of ROWS) {
      const s: ScreeningInputs = { ...(d ? { prostateDiscussion: d } : {}), ...(last ? { prostateLastDate: last } : {}), ...(value !== undefined ? { prostatePsaValue: value } : {}) };
      out.push({ name: `psa ${d} last=${last} value=${value} ${rowsName} now=${now.toISOString()}`, inputs: { heightCm: 175, sex: 'male' }, results: resultsOf({ age: 55 }), screenings: withPsaRows(s, rows, now), now });
    }
    // The answer as a newer file holds it: raised before, with no value or a value below 4.0, and a printed limit.
    for (const d of discussions) for (const value of [undefined, 2]) for (const last of [undefined, '2026-04', '2026-08']) {
      const s: ScreeningInputs = { ...(d ? { prostateDiscussion: d } : {}), prostatePsaRaisedBefore: true, ...(last ? { prostateLastDate: last } : {}), ...(value !== undefined ? { prostatePsaValue: value } : {}) };
      out.push({ name: `psa raised-before ${d} value=${value} last=${last}`, inputs: { heightCm: 175, sex: 'male' }, results: resultsOf({ age: 55 }), screenings: s, now });
      out.push({ name: `psa limit < 5 ${d} last=${last}`, inputs: { heightCm: 175, sex: 'male' }, results: resultsOf({ age: 55 }), screenings: { ...s, prostatePsaLimit: { comparator: '<', bound: 5 } }, now });
    }
  }
  // A raised PSA 2, 3 and 4 months before the clock, and a day either side of 3: the repeat card's due date, a month either side.
  for (const d of discussions) for (const [months, day] of [[2, 15], [3, 14], [3, 15], [3, 16], [4, 15]] as const) for (const viaRow of [true, false]) {
    const now = MID_MONTH();
    const date = dayBefore(months, day);
    const base: ScreeningInputs = d ? { prostateDiscussion: d } : {};
    const s = viaRow ? withPsaRows(base, [[4.1, date]], now) : { ...base, prostatePsaValue: 4.1, prostateLastDate: date.slice(0, 7) };
    out.push({ name: `psa 4.1 at ${date} ${d} ${viaRow ? 'row' : 'answer'}`, inputs: { heightCm: 175, sex: 'male' }, results: resultsOf({ age: 60 }), screenings: s, now });
  }
  return out;
}

/** Each marker's tier values: under its lowest line, then 3% over each line. */
const tiers = (lines: number[]) => [Math.min(...lines) * 0.9, ...lines.map((l) => l * 1.03)];
const MARKERS: Array<[string, MetricType, 'inputs' | 'results', number[]]> = [
  ['apoB', 'apob', 'inputs', tiers(nums(APOB_THRESHOLDS))],
  ['ldlC', 'ldl', 'inputs', tiers(nums(LDL_THRESHOLDS))],
  ['nonHdlCholesterol', 'ldl', 'results', tiers(nums(NON_HDL_THRESHOLDS))],
  ['hba1c', 'hba1c', 'inputs', tiers(nums(HBA1C_THRESHOLDS))],
  ['totalCholesterol', 'total_cholesterol', 'inputs', tiers(nums(TOTAL_CHOLESTEROL_THRESHOLDS))],
  ['hdlC', 'hdl', 'inputs', tiers(nums(HDL_THRESHOLDS)).map((v) => v * 0.9)],
  ['triglycerides', 'triglycerides', 'inputs', tiers(nums(TRIGLYCERIDES_THRESHOLDS))],
  ['lpa', 'lpa', 'inputs', tiers(nums(LPA_THRESHOLDS))],
];
const ALL_METRICS: MetricType[] = ['hba1c', 'ldl', 'hdl', 'total_cholesterol', 'triglycerides', 'apob', 'lpa', 'weight'];

/** Each tier of each marker alone, in each unit system, with its own metric overridden the other way, and with every other metric overridden. */
export function unitTierCases(): Case[] {
  const out: Case[] = [];
  for (const [field, metric, where, values] of MARKERS) for (const v of values) for (const global of ['si', 'conventional'] as const) {
    const overrides: Array<[string, Partial<Record<MetricType, UnitSystem>> | undefined]> = [
      ['none', undefined], ['own', { [metric]: flip(global) }],
      ['others', Object.fromEntries(ALL_METRICS.filter((m) => m !== metric).map((m) => [m, flip(global)]))],
    ];
    for (const [oName, unitOverrides] of overrides) for (const [bgName, extra, medications] of [
      ['alone', {}, undefined], ['with medicines', {}, {}], ['beside an Lp(a) checklist', { lpa: 150 }, {}],
    ] as const) for (const sex of field === 'hdlC' ? (['male', 'female'] as const) : (['male'] as const)) {
      const inputs: SuggestionInputs = { heightCm: 175, sex, systolicBp: 115, diastolicBp: 75, ...extra, ...(where === 'inputs' ? { [field]: v } : {}) };
      out.push({
        name: `${field}=${v} ${global} override=${oName} ${bgName} ${sex}`, inputs, unitSystem: global, unitOverrides,
        results: resultsOf({ age: 55, waistToHeightRatio: 0.45, ...(where === 'results' ? { [field]: v } : {}) }), medications, now: MID_MONTH(),
      });
    }
  }
  return out;
}

const dosesOf = (table: Record<string, { doses: number[] }>) =>
  Object.entries(table).flatMap(([drug, { doses }]) => [{ drug }, { drug, dose: null }, { drug, dose: 0 }, ...doses.map((dose) => ({ drug, dose }))]);

/** Every listed GLP-1 and statin with no dose and each listed dose, against the next answers, on each trigger, and with no age. */
export function extraMedicationCases(): Case[] {
  const out: Case[] = [];
  const weightOn = { inputs: { heightCm: 178, sex: 'male' as const }, results: { age: 46, bmi: 32 } };
  const lipidOn = { inputs: { heightCm: 178, sex: 'male' as const, ldlC: 3.0 }, results: { age: 46, bmi: 22 } };
  const both = { inputs: { heightCm: 178, sex: 'female' as const, ldlC: 3.0, systolicBp: 135, diastolicBp: 85 }, results: { age: 58, bmi: 32, eGFR: 70 } };
  const add = (name: string, m: Record<string, unknown>, ctx: typeof weightOn | typeof lipidOn | typeof both, noAge = false) => out.push({
    name, inputs: { ...ctx.inputs }, results: resultsOf({ ...ctx.results, ...(noAge ? { age: undefined } : {}) }), medications: meds(m), now: MID_MONTH(),
  });
  for (const glp1 of dosesOf(GLP1_DRUGS)) for (const glp1Escalation of [undefined, 'not_yet', 'not_tolerated']) for (const sglt2i of [undefined, { drug: 'no', dose: null }]) {
    const m = { glp1, ...(glp1Escalation ? { glp1Escalation } : {}), ...(sglt2i ? { sglt2i } : {}) };
    add(`glp1 ${JSON.stringify(m)} weight`, m, weightOn);
    add(`glp1 ${JSON.stringify(m)} both`, m, both);
  }
  for (const statin of dosesOf(STATIN_DRUGS)) for (const ezetimibe of [undefined, 'yes', 'not_tolerated', 'no', 'not_yet']) for (const statinEscalation of [undefined, 'not_yet', 'not_tolerated']) {
    const m = { statin, ...(ezetimibe ? { ezetimibe } : {}), ...(statinEscalation ? { statinEscalation } : {}) };
    add(`statin ${JSON.stringify(m)} lipid`, m, lipidOn);
    add(`statin ${JSON.stringify(m)} both`, m, both);
  }
  for (const bempedoicAcid of [undefined, 'not_yet', 'bempedoic_acid', 'bempedoic_acid_ezetimibe', 'none', 'not_tolerated']) for (const ezetimibe of [undefined, 'yes', 'no', 'not_yet', 'not_tolerated']) for (const pcsk9i of [undefined, 'yes', 'no', 'not_yet', 'not_tolerated']) {
    const m = { statin: { drug: 'not_tolerated', dose: null }, ...(bempedoicAcid ? { bempedoicAcid } : {}), ...(ezetimibe ? { ezetimibe } : {}), ...(pcsk9i ? { pcsk9i } : {}) };
    add(`statin not tolerated ${JSON.stringify(m)} lipid`, m, lipidOn);
  }
  // No age with only one cascade on: where the add-birth-year card stands when nothing else moves it.
  for (const m of [{}, { statin: { drug: 'atorvastatin', dose: 20 } }]) add(`lipid only, no age ${JSON.stringify(m)}`, m, lipidOn, true);
  for (const m of [{}, { glp1: { drug: 'no', dose: null } }]) add(`weight only, no age ${JSON.stringify(m)}`, m, weightOn, true);
  return out;
}

/** Undated DEXA results, cancer results answered with no last date, an unknown screening method, an outdated lab eGFR, half a protein target, part pack-years,
 *  half a blood pressure as a limit beside a part-mmHg other half, and BMI 27. */
export function extraShapeCases(): Case[] {
  const out: Case[] = [];
  const now = MID_MONTH();
  for (const dexaResult of ['osteoporosis', 'osteopenia', 'normal', 'awaiting'] as const) for (const dexaFollowupStatus of [undefined, 'not_organized', 'scheduled', 'completed'] as const) {
    for (const [sex, age] of [['female', 50], ['female', 65], ['male', 60], ['male', 72]] as const) {
      const s: ScreeningInputs = { dexaScreening: 'dexa_scan', dexaResult, ...(dexaFollowupStatus ? { dexaFollowupStatus } : {}) };
      out.push({ name: `undated dexa ${dexaResult} fu=${dexaFollowupStatus} ${sex}${age}`, inputs: { heightCm: 170, sex }, results: resultsOf({ age }), screenings: s, now });
    }
  }
  for (const status of [undefined, 'scheduled', 'completed'] as const) {
    const s = { colorectalMethod: 'unlisted', colorectalLastDate: '2026-04', colorectalResult: 'abnormal', ...(status ? { colorectalFollowupStatus: status, colorectalFollowupDate: '2026-06' } : {}),
      cervicalMethod: 'unlisted', cervicalLastDate: '2026-04', cervicalResult: 'abnormal', ...(status ? { cervicalFollowupStatus: status, cervicalFollowupDate: '2026-06' } : {}) } as unknown as ScreeningInputs; // an unlisted method: not a type the form writes
    out.push({ name: `unknown method fu=${status}`, inputs: { heightCm: 170, sex: 'female' }, results: resultsOf({ age: 50 }), screenings: s, now });
  }
  const base: SuggestionInputs = { heightCm: 175, sex: 'male', systolicBp: 135, diastolicBp: 85 };
  for (const eGFR of [44, 45, 50, 60, 80]) for (const labEgfrOutdated of [undefined, true] as const) {
    out.push({ name: `eGFR ${eGFR} outdated=${labEgfrOutdated}`, inputs: { ...base, ...(labEgfrOutdated ? { labEgfrOutdated } : {}) }, results: resultsOf({ age: 50, eGFR }), now });
  }
  // A result answered with no last date, on each cancer row, with each follow-up state: no follow-up or due card yet.
  const undated: Array<[string, 'male' | 'female', number, (result: string, status?: string) => ScreeningInputs]> = [
    ['colorectal', 'male', 50, (r, f) => ({ colorectalMethod: 'fit_annual', colorectalResult: r, ...(f ? { colorectalFollowupStatus: f } : {}) }) as ScreeningInputs],
    ['breast', 'female', 50, (r, f) => ({ breastFrequency: 'annual', breastResult: r, ...(f ? { breastFollowupStatus: f } : {}) }) as ScreeningInputs],
    ['cervical', 'female', 30, (r, f) => ({ cervicalMethod: 'hpv_every_5yr', cervicalResult: r, ...(f ? { cervicalFollowupStatus: f } : {}) }) as ScreeningInputs],
    ['lung', 'male', 60, (r, f) => ({ lungSmokingHistory: 'former_smoker', lungPackYears: 25, lungScreening: 'annual_ldct', lungResult: r, ...(f ? { lungFollowupStatus: f } : {}) }) as ScreeningInputs],
  ];
  for (const [row, sex, age, make] of undated) for (const result of ['abnormal', 'normal', 'awaiting']) for (const status of [undefined, 'not_organized', 'scheduled', 'completed']) {
    out.push({ name: `undated ${row} ${result} fu=${status}`, inputs: { heightCm: 170, sex }, results: resultsOf({ age }), screenings: make(result, status), now });
  }
  out.push({ name: 'ideal weight with no protein target', inputs: base, results: resultsOf({ age: 50, proteinTarget: undefined }), now });
  out.push({ name: 'protein target with no ideal weight', inputs: base, results: resultsOf({ age: 50, idealBodyWeight: undefined }), now });
  // Pack-years and blood pressure need not be whole numbers: each card prints them as given.
  for (const lungPackYears of [20.5, 25.5]) for (const lungScreening of [undefined, 'not_yet_started', 'annual_ldct'] as const) {
    const s: ScreeningInputs = { lungSmokingHistory: 'former_smoker', lungPackYears, ...(lungScreening ? { lungScreening } : {}), ...(lungScreening === 'annual_ldct' ? { lungLastDate: '2026-04', lungResult: 'abnormal' } : {}) };
    out.push({ name: `lung ${lungPackYears} pack-years ${lungScreening}`, inputs: { heightCm: 170, sex: 'male' }, results: resultsOf({ age: 60 }), screenings: s, now });
  }
  // Bounds that decide nothing (no graded value) and ones that do.
  const halfLimits = [['systolicBp', 'diastolicBp', 85.5, [['<', 200], ['>', 100], ['<', 130]]], ['diastolicBp', 'systolicBp', 142.5, [['<', 130], ['>', 50], ['>', 80]]]] as const;
  for (const [limited, exact, value, bounds] of halfLimits) for (const [comparator, bound] of bounds) {
    const inputs = withRowValue({ heightCm: 175, sex: 'male', lpa: 150, [exact]: value } as SuggestionInputs, limited, bound, comparator);
    out.push({ name: `Lp(a) checklist, ${limited} ${comparator} ${bound}, ${exact} ${value}`, inputs, results: resultsOf({ age: 50 }), now });
  }
  for (const bmi of [26.9, 27, 27.1]) for (const hba1c of [undefined, 40]) {
    out.push({ name: `bmi ${bmi} hba1c ${hba1c}`, inputs: { heightCm: 175, sex: 'male', ...(hba1c ? { hba1c } : {}) }, results: resultsOf({ age: 50, bmi }), now });
  }
  return out;
}
