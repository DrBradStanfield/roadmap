/**
 * Generated plan inputs for the old-against-new suggestions check (A2-2, PR 0).
 * Synthetic records only. Every line is read from the threshold constants the
 * plan compares against, never copied, and probed just below, at and just
 * above. The rest: limits, demographics and units, the medication cascades'
 * answer sets, the screening answer fixtures at every age edge, clocks at
 * month and year edges, and seeded random records (mulberry32).
 */
import { calculateHealthResults, getBMICategory } from '../calculations';
import { BMI_THRESHOLDS, BMI_WEIGHT_MEDICINE_ALONE } from '../bmi-thresholds';
import { LIMIT_CUTOFFS, withRowValue, type Comparator, type LimitField } from '../lab-limits';
import { mulberry32 } from '../plan-topics.fixtures';
import { withPsaRows, type PsaRow } from './suggestion-cases-extra';
import { AGES, EDGE_NOW, FIXTURES, GOLDEN_NOW, monthsAgo } from '../screening-rules.fixtures';
import { ruleOf, type ScreeningId } from '../screening-rules';
import { POST_FOLLOWUP_INTERVALS, SCREENING_INTERVALS, type HealthResults, type MedicationInputs, type ScreeningInputs, type SuggestionInputs } from '../types';
import {
  APOB_RISK_ENHANCING, APOB_THRESHOLDS, BP_THRESHOLDS, EGFR_THRESHOLDS, HBA1C_THRESHOLDS, HDL_THRESHOLDS, LDL_THRESHOLDS,
  LIPID_TREATMENT_TARGETS, LPA_THRESHOLDS, NON_HDL_THRESHOLDS, TOTAL_CHOLESTEROL_THRESHOLDS, TRIGLYCERIDES_THRESHOLDS,
  bpTargetFor, type MetricType, type UnitSystem,
} from '../units';

/** generateSuggestions' arguments, in its order. */
export interface Case {
  name: string;
  inputs: SuggestionInputs;
  results: HealthResults;
  unitSystem?: UnitSystem;
  medications?: MedicationInputs;
  screenings?: ScreeningInputs;
  unitOverrides?: Partial<Record<MetricType, UnitSystem>>;
  now: Date;
}

const EPS = 0.001;
const OFFSETS = [-EPS, 0, EPS];
const nums = (o: object): number[] => Object.values(o).filter((v): v is number => typeof v === 'number');
const uniq = (xs: number[]): number[] => [...new Set(xs)];
const T = LIPID_TREATMENT_TARGETS;
/** isWaistToHeightElevated's line (units.ts keeps it private). */
const WHTR_LINE = 0.5;
/** A fixed clock for the cases whose answer does not turn on the date: mid-October 2026, noon, local. */
const MID_MONTH = (): Date => new Date(2026, 9, 15, 12);

type InputField = 'hba1c' | 'ldlC' | 'totalCholesterol' | 'hdlC' | 'triglycerides' | 'apoB' | 'lpa' | 'systolicBp' | 'diastolicBp';
type ResultField = 'bmi' | 'waistToHeightRatio' | 'eGFR' | 'nonHdlCholesterol' | 'age';

/** Every line each input is compared against: the constants, joined with the limit cutoffs. */
const bp = nums(BP_THRESHOLDS).concat(bpTargetFor(undefined), bpTargetFor(65));
const INPUT_LINES: Record<InputField, number[]> = {
  hba1c: uniq([...nums(HBA1C_THRESHOLDS), ...LIMIT_CUTOFFS.hba1c]),
  ldlC: uniq([...nums(LDL_THRESHOLDS), T.ldlMmol, ...LIMIT_CUTOFFS.ldlC]),
  totalCholesterol: uniq([...nums(TOTAL_CHOLESTEROL_THRESHOLDS), ...LIMIT_CUTOFFS.totalCholesterol]),
  hdlC: uniq([...nums(HDL_THRESHOLDS), ...LIMIT_CUTOFFS.hdlC]),
  triglycerides: uniq([...nums(TRIGLYCERIDES_THRESHOLDS), ...LIMIT_CUTOFFS.triglycerides]),
  apoB: uniq([...nums(APOB_THRESHOLDS), T.apobGl, APOB_RISK_ENHANCING, ...LIMIT_CUTOFFS.apoB]),
  lpa: uniq([...nums(LPA_THRESHOLDS), ...LIMIT_CUTOFFS.lpa]),
  systolicBp: uniq([...bp, ...LIMIT_CUTOFFS.systolicBp]),
  diastolicBp: uniq([...bp, ...LIMIT_CUTOFFS.diastolicBp]),
};
const RESULT_LINES: Record<ResultField, number[]> = {
  bmi: uniq([...nums(BMI_THRESHOLDS), BMI_WEIGHT_MEDICINE_ALONE]),
  waistToHeightRatio: [WHTR_LINE],
  eGFR: uniq([...nums(EGFR_THRESHOLDS), ...LIMIT_CUTOFFS.labEgfr]),
  nonHdlCholesterol: uniq([...nums(NON_HDL_THRESHOLDS), T.nonHdlMmol]),
  age: [18, 65],
};

/** Results the way the boundaries test builds them: given fields, and the BMI category from BMI and waist. */
function resultsOf(r: Partial<HealthResults>): HealthResults {
  const out: HealthResults = { heightCm: 175, idealBodyWeight: 73.8, proteinTarget: 89, suggestions: [], ...r };
  if (out.bmi !== undefined && out.bmiCategory === undefined) out.bmiCategory = getBMICategory(out.bmi, out.waistToHeightRatio);
  return out;
}

interface Background { name: string; inputs: Partial<SuggestionInputs>; results: Partial<HealthResults>; unitSystem?: UnitSystem; medications?: MedicationInputs }
const meds = (m: Record<string, unknown>): MedicationInputs => m as MedicationInputs;

/** The records each line is probed over: alone, at the weight medicine's edge, beside most cards, with no age, under an Lp(a) checklist. */
const BACKGROUNDS: Background[] = [
  { name: 'plain', inputs: { sex: 'male' }, results: { age: 45 } },
  { name: 'bmi26', inputs: { sex: 'male' }, results: { age: 45, bmi: 26 } },
  {
    name: 'rich', unitSystem: 'conventional', medications: {},
    inputs: { sex: 'female', ldlC: 3.0, systolicBp: 135, diastolicBp: 85, triglycerides: 2.0, hba1c: 40, lpa: 150, hdlC: 1.0, totalCholesterol: 6.5 },
    results: { age: 70, bmi: 32, waistToHeightRatio: 0.6, eGFR: 60 },
  },
  {
    name: 'no-age', medications: meds({ statin: { drug: 'atorvastatin', dose: 20 } }),
    inputs: { sex: 'male', ldlC: 3.0, systolicBp: 150, diastolicBp: 95 }, results: { bmi: 31, eGFR: 50 },
  },
  {
    name: 'lpa-checklist', medications: meds({ statin: { drug: 'none' }, ezetimibe: 'not_tolerated' }),
    inputs: { sex: 'male', lpa: 200, diastolicBp: 70 }, results: { age: 55, eGFR: 80 },
  },
];

function fromBackground(bg: Background, name: string, inputs: Partial<SuggestionInputs> = {}, results: Partial<HealthResults> = {}): Case {
  return {
    name: `${bg.name}: ${name}`, inputs: { heightCm: 175, ...bg.inputs, ...inputs }, results: resultsOf({ ...bg.results, ...results }),
    unitSystem: bg.unitSystem, medications: bg.medications, now: MID_MONTH(),
  };
}

/** Each line, just below, at and just above, over every background. */
export function thresholdCases(): Case[] {
  const out: Case[] = [];
  for (const bg of BACKGROUNDS) {
    for (const [field, lines] of Object.entries(INPUT_LINES)) for (const line of lines) for (const d of OFFSETS) {
      out.push(fromBackground(bg, `${field}=${line + d}`, { [field]: line + d }));
    }
    for (const [field, lines] of Object.entries(RESULT_LINES)) for (const line of lines) for (const d of OFFSETS) {
      out.push(fromBackground(bg, `results.${field}=${line + d}`, {}, { [field]: line + d }));
    }
  }
  return out;
}

const LIMIT_FIELDS: LimitField[] = ['hba1c', 'ldlC', 'totalCholesterol', 'hdlC', 'triglycerides', 'apoB', 'lpa', 'systolicBp', 'diastolicBp', 'labEgfr'];
const COMPARATORS: Comparator[] = ['<', '<=', '>', '>='];

/** Each lab printed as a limit, either way, at and beside every cutoff it is graded against, and each lab left out. */
export function limitCases(): Case[] {
  const out: Case[] = [];
  const bgs = [...BACKGROUNDS, { name: 'g3a', inputs: { sex: 'female' as const }, results: { age: 50, eGFR: 50 } }];
  for (const bg of bgs) {
    for (const field of LIMIT_FIELDS) {
      const { [field]: _gone, ...without } = { heightCm: 175, ...bg.inputs } as Record<string, unknown>;
      out.push(fromBackground({ ...bg, inputs: without as Partial<SuggestionInputs> }, `${field} absent`));
      for (const comparator of COMPARATORS) for (const line of LIMIT_CUTOFFS[field]) for (const d of OFFSETS) {
        const inputs = withRowValue({ heightCm: 175, ...bg.inputs } as SuggestionInputs, field, line + d, comparator);
        out.push(fromBackground({ ...bg, inputs }, `${field} ${comparator} ${line + d}`));
      }
    }
  }
  return out;
}

const METRICS: MetricType[] = ['hba1c', 'ldl', 'hdl', 'total_cholesterol', 'triglycerides', 'apob', 'lpa', 'weight', 'systolic_bp', 'diastolic_bp'];
const flip = (u: UnitSystem): UnitSystem => (u === 'si' ? 'conventional' : 'si');

/** Sex, age (known, unknown, a known minor), unit system and each per-metric override, crossed with the blood pressure's shapes. */
export function demographicCases(): Case[] {
  const out: Case[] = [];
  const bps: Array<[string, Partial<SuggestionInputs>]> = [
    ['bp both', { systolicBp: 142, diastolicBp: 88 }], ['bp sys only', { systolicBp: 142 }], ['bp dia only', { diastolicBp: 88 }],
    ['bp none', {}], ['bp swapped', { pressureOrder: true }],
  ];
  const ages: Array<[string, Partial<HealthResults>]> = [['45', { age: 45 }], ['70', { age: 70 }], ['unknown', {}], ['minor', { age: 16, knownMinor: true }]];
  let i = 0;
  for (const sex of ['male', 'female', undefined] as const) for (const [ageName, age] of ages) for (const us of ['si', 'conventional', undefined] as const) {
    const overrides: Array<[string, Partial<Record<MetricType, UnitSystem>> | undefined]> = [
      ['none', undefined], ...METRICS.map((m): [string, Partial<Record<MetricType, UnitSystem>>] => [m, { [m]: flip(us ?? 'si') }]),
      ['all', Object.fromEntries(METRICS.map((m) => [m, flip(us ?? 'si')]))],
    ];
    for (const [oName, unitOverrides] of overrides) for (const [bpName, bpInputs] of bps) {
      i++;
      out.push({
        name: `sex=${sex} age=${ageName} us=${us} override=${oName} ${bpName}`,
        inputs: {
          heightCm: 175, sex, ldlC: 4.2, hba1c: 42, hdlC: 1.0, totalCholesterol: 6.4, triglycerides: 2.0, lpa: 130, ...bpInputs,
          ...(i % 2 ? { apoB: 0.9 } : {}), alcohol: (['none', 'drinks', undefined] as const)[i % 3],
        },
        results: resultsOf({ ...age, bmi: 29, waistToHeightRatio: 0.55, eGFR: 55, ...(i % 4 === 0 ? { nonHdlCholesterol: 5.0 } : {}) }),
        unitSystem: us, unitOverrides, medications: i % 2 ? {} : undefined, now: MID_MONTH(),
      });
    }
  }
  return out;
}

// The medication cascades' explicit answer sets (medication-cascades.golden.ts), crossed field by field.
const drug = (name: string, doses: Array<number | null | undefined>) => doses.map((dose) => (dose === undefined ? { drug: name } : { drug: name, dose }));
const answers = (...values: string[]) => [undefined, '', ...values];
const WEIGHT_SET: Record<string, unknown[]> = {
  glp1: [undefined, { drug: '' }, { drug: 'none', dose: null }, { drug: 'no', dose: null }, { drug: 'not_tolerated', dose: null }, { drug: 'other', dose: null },
    ...drug('tirzepatide', [null, undefined, 2.5, 15]), ...drug('semaglutide_injection', [1, 2.4]), ...drug('liraglutide', [null, 1.8])],
  glp1Escalation: answers('not_yet', 'not_tolerated', 'yes'),
  sglt2i: [undefined, { drug: 'none', dose: null }, { drug: 'no', dose: null }, ...drug('empagliflozin', [10, null])],
  metformin: [undefined, 'none', 'no', 'xr_1000'],
};
const LIPID_SET: Record<string, unknown[]> = {
  statin: [undefined, { drug: '' }, { drug: 'none', dose: null }, { drug: 'not_tolerated', dose: null }, { drug: 'tier_1', dose: null },
    ...drug('atorvastatin', [null, 20, 80]), ...drug('rosuvastatin', [40])],
  ezetimibe: answers('yes', 'not_tolerated', 'ezetimibe'),
  statinEscalation: [undefined, 'not_tolerated', 'yes'],
  bempedoicAcid: [undefined, 'bempedoic_acid'],
  pcsk9i: [undefined, 'not_yet', 'yes', 'no', 'not_tolerated'],
};
function combinations(fields: Record<string, unknown[]>): Array<Record<string, unknown>> {
  return Object.entries(fields).reduce<Array<Record<string, unknown>>>((rows, [field, values]) =>
    rows.flatMap((row) => values.map((v) => (v === undefined ? row : { ...row, [field]: v }))), [{}]);
}

/** Each cascade's answer set: on its own trigger, with both triggers and cards between them, and with no age. */
export function medicationCases(): Case[] {
  const weightOn = { inputs: { heightCm: 178, sex: 'male' as const }, results: { age: 46, bmi: 32 } };
  const lipidOn = { inputs: { heightCm: 178, sex: 'male' as const, ldlC: 3.0 }, results: { age: 46, bmi: 22 } };
  const both = { inputs: { heightCm: 178, sex: 'female' as const, ldlC: 3.0, hba1c: 45, systolicBp: 135, diastolicBp: 85, lpa: 140 }, results: { age: 58, bmi: 32, eGFR: 70 } };
  const out: Case[] = [];
  const add = (set: string, rows: Array<Record<string, unknown>>, ctx: { inputs: Partial<SuggestionInputs>; results: Partial<HealthResults> }, ctxName: string, noAge = false) => {
    rows.forEach((m, i) => out.push({
      name: `${set} #${i} on ${ctxName}${noAge ? ', no age' : ''}`,
      inputs: { heightCm: 178, ...ctx.inputs }, results: resultsOf({ ...ctx.results, ...(noAge ? { age: undefined } : {}) }),
      medications: meds(m), now: MID_MONTH(),
    }));
  };
  const weight = combinations(WEIGHT_SET), lipid = combinations(LIPID_SET);
  add('weight', weight, weightOn, 'weight trigger');
  add('lipid', lipid, lipidOn, 'lipid trigger');
  add('weight', weight, both, 'both triggers');
  add('lipid', lipid, both, 'both triggers');
  add('weight', weight.filter((_, i) => i % 3 === 0), both, 'both triggers', true);
  add('lipid', lipid.filter((_, i) => i % 3 === 0), both, 'both triggers', true);
  return out;
}

const FIXTURE_RULE: Record<string, ScreeningId> = { colonoscopy: 'colorectal' };

/**
 * Every screening answer fixture at every age edge, its saved PSA rows mapped as the plan maps them.
 * A row for one sex runs at that sex. DEXA's ages
 * differ by sex, so it runs at each sex and none; the other rows for both sexes take one sex per age
 * in turn, and no sex at every third age.
 */
export function screeningCases(now: Date = GOLDEN_NOW): Case[] {
  const out: Case[] = [];
  for (const [type, fixtures] of Object.entries(FIXTURES)) {
    const ruleSex = ruleOf(FIXTURE_RULE[type] ?? (type as ScreeningId)).sex;
    AGES.forEach((age, i) => {
      const sexes = ruleSex ? [ruleSex] : type === 'dexa' ? (['male', 'female', undefined] as const)
        : [i % 2 ? 'female' as const : 'male' as const, ...(i % 3 === 0 ? [undefined] : [])];
      for (const f of fixtures) for (const sex of sexes) {
        const rows: PsaRow[] = f.psaRows ?? (f.psaRow === undefined ? [] : [[f.psaRow, '2026-04-10']]);
        out.push({ name: `${f.name} age=${age} sex=${sex}`, inputs: { heightCm: 170, sex }, results: resultsOf({ age }), screenings: withPsaRows(f.s, rows, now), now });
      }
    });
  }
  return out;
}

/** The anchor months the edge clocks sit on (months after October 2026): October 2026, and January 2027 (a year edge). */
const ANCHORS = [0, 3];
const localMonthStart = (monthsAfterOct2026: number) => new Date(2026, 9 + monthsAfterOct2026, 1);

/** Clocks at a month or year edge (1 ms before, on, 1 ms after), with last dates due exactly then, and birthdays on the edge. */
export function edgeNowCases(): Case[] {
  const out: Case[] = [];
  const routine: Array<[string, string, (last: string) => ScreeningInputs, number?]> = [
    ['other', 'm50', (l) => ({ colorectalMethod: 'other', colorectalLastDate: l, colorectalResult: 'normal' })],
    ['other', 'f30', (l) => ({ cervicalMethod: 'other', cervicalLastDate: l, cervicalResult: 'normal' })],
    ['will_screen', 'm55', (l) => ({ prostateDiscussion: 'will_screen', prostateLastDate: l, prostatePsaValue: 2.0 }), 24],
    ['will_screen', 'm55', (l) => ({ prostateDiscussion: 'will_screen', prostateLastDate: l, prostatePsaValue: 4.5 }), 3],
    ['fit_annual', 'm50', (l) => ({ colorectalMethod: 'fit_annual', colorectalLastDate: l, colorectalResult: 'normal' })],
    ['colonoscopy_10yr', 'm50', (l) => ({ colorectalMethod: 'colonoscopy_10yr', colorectalLastDate: l, colorectalResult: 'normal' })],
    ['annual', 'f50', (l) => ({ breastFrequency: 'annual', breastLastDate: l, breastResult: 'normal' })],
    ['biennial', 'f50', (l) => ({ breastFrequency: 'biennial', breastLastDate: l, breastResult: 'normal' })],
    ['hpv_every_5yr', 'f30', (l) => ({ cervicalMethod: 'hpv_every_5yr', cervicalLastDate: l, cervicalResult: 'normal' })],
    ['pap_every_3yr', 'f30', (l) => ({ cervicalMethod: 'pap_every_3yr', cervicalLastDate: l, cervicalResult: 'normal' })],
    ['annual_ldct', 'm60', (l) => ({ lungSmokingHistory: 'former_smoker', lungPackYears: 25, lungScreening: 'annual_ldct', lungLastDate: l, lungResult: 'normal' })],
    ['will_screen', 'm55', (l) => ({ prostateDiscussion: 'will_screen', prostateLastDate: l })],
    ['dexa_normal', 'f60', (l) => ({ dexaScreening: 'dexa_scan', dexaLastDate: l, dexaResult: 'normal' })],
    ['dexa_osteopenia', 'f60', (l) => ({ dexaScreening: 'dexa_scan', dexaLastDate: l, dexaResult: 'osteopenia' })],
    ['dexa_scan', 'f60', (l) => ({ dexaScreening: 'dexa_scan', dexaLastDate: l })],
  ];
  const profile = (p: string) => ({ sex: p[0] === 'm' ? 'male' as const : 'female' as const, age: Number(p.slice(1)) });
  for (const k of ANCHORS) {
    const edge = localMonthStart(k).getTime();
    for (const now of [new Date(edge - 1), new Date(edge), new Date(edge + 1)]) {
      for (const [key, p, make, months] of routine) {
        const interval = months ?? SCREENING_INTERVALS[key];
        for (const n of [interval - 1, interval, interval + 1]) {
          const { sex, age } = profile(p);
          out.push({ name: `${key} last=${monthsAgo(n - k)} now=${now.toISOString()}`, inputs: { heightCm: 170, sex }, results: resultsOf({ age }), screenings: make(monthsAgo(n - k)), now });
        }
      }
      // After an abnormal result and a completed follow-up, each post-follow-up interval from the follow-up's month.
      for (const [key, months] of Object.entries(POST_FOLLOWUP_INTERVALS)) {
        const [type, ...rest] = key.split('_');
        const method = rest.join('_');
        const sex = type === 'prostate' ? 'male' as const : 'female' as const;
        const fu = monthsAgo(months - k);
        const s = (type === 'dexa'
          ? { dexaScreening: 'dexa_scan', dexaLastDate: monthsAgo(months - k + 2), dexaResult: method === 'dexa_scan' ? 'osteoporosis' : method, dexaFollowupStatus: 'completed', dexaFollowupDate: fu }
          : { [`${type}${type === 'breast' ? 'Frequency' : type === 'lung' ? 'Screening' : 'Method'}`]: method, [`${type}LastDate`]: monthsAgo(months - k + 2), [`${type}Result`]: 'abnormal',
            [`${type}FollowupStatus`]: 'completed', [`${type}FollowupDate`]: fu, lungSmokingHistory: 'current_smoker', lungPackYears: 30 }) as ScreeningInputs;
        out.push({ name: `post ${key} fu=${fu} now=${now.toISOString()}`, inputs: { heightCm: 170, sex }, results: resultsOf({ age: 62 }), screenings: s, now });
      }
      // Birthdays on the edge: the screening age reads the birth month against the clock's UTC month.
      for (const birthMonth of [1, 9, 10, 12]) for (const age of [44, 45, 49, 50, 74, 75]) {
        const birthYear = 2026 + (k === 3 ? 1 : 0) - age;
        for (const sex of ['male', 'female'] as const) {
          out.push({ name: `born ${birthYear}-${birthMonth} ${sex} now=${now.toISOString()}`, inputs: { heightCm: 170, sex, birthYear, birthMonth }, results: resultsOf({ age }), screenings: {}, now });
        }
      }
    }
  }
  return out;
}

/** The clocks the random records pick from: the golden runs' two, mid-month, and each edge. */
const NOWS = (): Date[] => [GOLDEN_NOW, EDGE_NOW, MID_MONTH(), ...ANCHORS.map(localMonthStart)];

/** `n` random records from `seed`: values near the lines, limits, units, medicines and screening answers, with results calculated as the app does. */
export function randomCases(n: number, seed: number): Case[] {
  const r = mulberry32(seed);
  const pick = <V>(xs: readonly V[]): V => xs[Math.floor(r() * xs.length)];
  const coin = (p: number) => r() < p;
  const near = (lines: number[]) => {
    const line = pick(lines);
    return coin(0.5) ? line + pick(OFFSETS) : Math.max(0.01, line * (0.6 + r() * 0.8));
  };
  const allFixtures = Object.values(FIXTURES).flat();
  const nows = NOWS();
  const out: Case[] = [];
  for (let i = 0; i < n; i++) {
    let inputs: SuggestionInputs = { heightCm: 150 + Math.round(r() * 45), sex: pick(['male', 'female', undefined] as const) };
    if (coin(0.85)) inputs.birthYear = 2026 - (14 + Math.floor(r() * 80));
    if (coin(0.3)) inputs.birthMonth = 1 + Math.floor(r() * 12);
    if (coin(0.8)) inputs.weightKg = 45 + r() * 80;
    if (coin(0.6)) inputs.waistCm = 60 + r() * 70;
    for (const [field, lines] of Object.entries(INPUT_LINES) as Array<[InputField, number[]]>) {
      if (field === 'systolicBp' || field === 'diastolicBp' || !coin(0.6)) continue;
      inputs = coin(0.1) ? withRowValue(inputs, field, pick(LIMIT_CUTOFFS[field]) + pick(OFFSETS), pick(COMPARATORS)) : { ...inputs, [field]: near(lines) };
    }
    const bpShape = r();
    if (bpShape < 0.7) inputs = { ...inputs, systolicBp: Math.round(near(INPUT_LINES.systolicBp)), diastolicBp: Math.round(near(INPUT_LINES.diastolicBp)) };
    else if (bpShape < 0.8) inputs = coin(0.5) ? { ...inputs, systolicBp: Math.round(near(INPUT_LINES.systolicBp)) } : { ...inputs, diastolicBp: Math.round(near(INPUT_LINES.diastolicBp)) };
    else if (bpShape < 0.85) inputs = { ...inputs, pressureOrder: true };
    const half = pick(['systolicBp', 'diastolicBp'] as const);
    if (coin(0.15)) inputs = withRowValue(inputs, half, pick(LIMIT_CUTOFFS[half]), pick(COMPARATORS));
    if (coin(0.4)) inputs.creatinine = 50 + r() * 150;
    if (coin(0.15)) inputs = withRowValue(inputs, 'labEgfr', near(RESULT_LINES.eGFR), coin(0.3) ? pick(COMPARATORS) : null);
    if (coin(0.1)) inputs.labEgfrOutdated = true;
    if (coin(0.6)) inputs.alcohol = pick(['none', 'drinks'] as const);
    const unitSystem = pick(['si', 'conventional', undefined] as const);
    const unitOverrides = coin(0.3) ? Object.fromEntries(METRICS.filter(() => coin(0.3)).map((m) => [m, pick(['si', 'conventional'] as const)])) : undefined;
    const medicationShape = r();
    const medications = medicationShape < 0.3 ? undefined : medicationShape < 0.45 ? {}
      : meds(Object.fromEntries(Object.entries({ ...WEIGHT_SET, ...LIPID_SET }).flatMap(([f, values]) => {
        const v = pick(values);
        return v === undefined ? [] : [[f, v]];
      })));
    const screenings = coin(0.3) ? undefined : coin(0.2) ? {} : Object.assign({}, ...Array.from({ length: 1 + Math.floor(r() * 3) }, () => pick(allFixtures).s)) as ScreeningInputs;
    const now = pick(nows);
    const results = calculateHealthResults(inputs, unitSystem, medications, screenings, unitOverrides, now);
    if (coin(0.1)) delete results.age;
    if (coin(0.03)) results.knownMinor = true;
    out.push({ name: `random seed=${seed} #${i}`, inputs, results: { ...results, suggestions: [] }, unitSystem, medications, screenings, unitOverrides, now });
  }
  return out;
}
