// Of the lab eGFR fields, only the result in derivedValues.eGFR reaches the prompt.
import * as z from './zod';
import type { HealthInputs, HealthResults, SuggestionInputs } from './types';
import { MEDICATION_ANSWERS } from './chat-edits';
import { LIPID_TREATMENT_TARGETS, NON_HDL_THRESHOLDS, type LpaUnit, type MetricType, type UnitSystem } from './units';
import {
  healthInputSchema, healthInputSchemaAt, inRange, inputsPressureInverted, sanitizeInputs, excludedInputFields,
} from './validation';
import { MEDICATION_KEYS } from './upsert-schemas';
import { STATIN_DRUGS, statinRead } from './medication-options';
import {
  FIELD_TO_METRIC, LONGITUDINAL_FIELDS, METRIC_TO_FIELD, screeningsToInputs, withPsaMeasurement,
  type ApiMedication, type ApiScreening,
} from './mappings';
import {
  isDraftPoint, latestFromHistory, newestExactPoint, newestUsablePsa, HISTORY_CAP_PER_METRIC, ISO_DATE,
  type DatedMeasurement, type MeasurementHistoryMap,
} from './measurement-history';
import { datedPsa } from './psa-band';
import { ageOnDay, calculateAge, calculateHealthResults, isKnownMinor, missingPlanInputs } from './calculations';
import { lipidReadings } from './lipid-readings';
import { planMeasures } from './plan-measures';
import { fields, screeningRows } from './chat-payload';
import { planMedications, savedDoseMg } from './chat-edit-dose';
import { cellFromSI, cellLabel, cellToSI, recordLpaUnit, type CellUnit } from './cell-unit';
import { cellUnitFor, type UnitChoices } from './record-display-units';
import { rowText } from './record-derived-rows';
import { formatGradedValue, formatHeightDisplay } from './units-display';
import { comparatorOf, egfrAsPrinted, isComparator, isLimitField, limitOf, withoutLimit, withRowValue, LIMIT_CUTOFFS, LIMIT_LABEL_CUTOFFS, type Comparator, type LimitField } from './lab-limits';

// Send only the fields the builder reads, never a row's id, update time or lamport clock.
export type ChatContextPayload = Partial<HealthInputs> & {
  unitSystem: UnitSystem;
  medications: Array<Pick<ApiMedication, 'medicationKey' | 'drugName' | 'doseValue'> & { doseUnit?: string | null }>;
  screenings: Array<Pick<ApiScreening, 'screeningKey' | 'value'>>;
  measurementHistory?: MeasurementHistoryMap;
};

// The units chosen on this device's rows, by input field. Only the website sends them.
export type ShownUnits = { unitOverrides?: Record<string, UnitSystem>; lpaUnit?: LpaUnit };

export { chatContextOf, markChecked } from './chat-payload';

export const MINOR_CHAT_RULE =
  "When the user's health data has `profile.knownMinor: true`, the user is under 18. Don't grade their values " +
  '(LDL, BMI, blood pressure, or any other lab or measurement) against adult targets or ranges, and ' +
  "don't suggest or discuss starting a medicine for them. Say plainly that Health by Dr Brad is built for adults, and " +
  "point them to their doctor (when a parent is asking, the child's doctor).";

export const NO_PLAN_CHAT_RULE =
  "When the user's health data has saved values but no `currentSuggestions` because `missingInputs` names " +
  '`heightCm`, and no tool result this turn holds a plan, the roadmap has no plan yet. Use and mention the values ' +
  'they have saved, without grading them, ask them for the missing height (and sex, if `missingInputs` names it), ' +
  'and say in one plain sentence why: the roadmap needs height to work out the plan (BMI and waist-to-height ' +
  'ratio), and with it it can run their plan. Once they state them, propose saving them with ' +
  '`propose_profile_edit` when you have that tool (they confirm before anything is saved); they can also enter ' +
  'them in the roadmap tool.';

export const NO_SEX_CHAT_RULE =
  "When the user's health data has `missingInputs` naming `sex`, the plan has no ideal body weight, protein target, " +
  'calculated eGFR (it needs sex, age and creatinine), HDL verdict or sex-specific screening: never work them out ' +
  'yourself or assume a sex; say they need sex, and ask for it, unless a tool result this turn gives the sex; then ' +
  'use that plan. Once they state it, propose saving it with `propose_profile_edit` when you have that tool; they ' +
  'can also enter it in the roadmap tool.';

export const LIMIT_AS_PRINTED_RULE =
  'A value written with a symbol ("> 60", "< 5": in `latestValues`, in `derivedValues.eGFR`, or a `measurementHistory` ' +
  'point with a `comparator`) is a lab limit, not the number: say it as printed, never as an exact value, and never ' +
  'grade it yourself.';

export const LIMIT_CHAT_RULE =
  `${LIMIT_AS_PRINTED_RULE} When no card grades it, the roadmap could not grade it against its cutoff: say so plainly.`;

// To prevent prompt injection, allowlist or bound client text and drop unknown keys.
function recordOf(payload: unknown, now = new Date()) {
  const schema = healthInputSchemaAt(now);
  const raw = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;
  // Re-grade client limits. Ignore any number the client sent alongside a limit.
  const { limits, outOfRange } = limitsOf(raw.limits);
  const { limits: _sent, ...sent } = raw;
  let sanitized = sanitizeInputs(sent as Partial<HealthInputs>, schema);
  const { history: measurementHistory } = historyOf(raw.measurementHistory);
  const psa = measurementHistory.psa?.at(-1);
  for (const [field, limit] of Object.entries(limits)) {
    const line = field === 'psa' && psa?.value === limit.bound && psa.comparator === limit.comparator
      ? datedPsa({ ...psa, recordedAt: psa.date }, sanitized)?.line : undefined;
    sanitized = withRowValue(sanitized, field as LimitField, limit.bound, limit.comparator, line);
  }
  // An out-of-range bound rules out the number beside it too.
  for (const field of outOfRange) delete sanitized[field];
  // The snapshot pair is one day's reading. Judge it together.
  const pressure = inputsPressureInverted(sanitized);
  if (pressure) {
    delete sanitized.systolicBp;
    delete sanitized.diastolicBp;
    const { limits } = withoutLimit(withoutLimit(sanitized.limits, 'systolicBp').limits, 'diastolicBp');
    if (limits) sanitized.limits = limits; else delete sanitized.limits;
  }
  const parsed = schema.safeParse(sanitized);
  // Always flag known minors, plan or not, to block adult grading.
  const knownMinor = isKnownMinor(sanitized.birthYear, sanitized.birthMonth, now);

  const regraded = sanitized.limits;
  const inputs: Partial<HealthInputs> = {
    ...(parsed.success ? parsed.data : z.partial(schema).parse(sanitized)),
    ...(regraded ? { limits: regraded } : {}),
  };
  const excludedFields = [...new Set([
    ...excludedInputFields(raw as Partial<HealthInputs>, schema), ...outOfRange, ...(pressure ? ['systolicBp', 'diastolicBp'] : []),
  ])];
  const unitSystem: UnitSystem = raw.unitSystem === 'conventional' ? 'conventional' : 'si';
  const chosen = fields(raw.unitOverrides);
  const unitChoices: UnitChoices = Object.fromEntries(LONGITUDINAL_FIELDS.flatMap(field =>
    (chosen[field] === 'si' || chosen[field] === 'conventional' ? [[FIELD_TO_METRIC[field], chosen[field]]] : [])));
  // A client that names no Lp(a) unit gets the unit system's, as the row does.
  const lpaUnit = recordLpaUnit(raw.lpaUnit, unitSystem);
  const unitOf = (metric: MetricType) => cellUnitFor({ profile: { unitSystem, lpaUnit } }, metric, unitChoices);
  const medicationRowsOnRecord = medicationRows(raw.medications);
  const screenings = screeningsToInputs(screeningRows(raw.screenings), now);
  // The plan reads unlisted names and doses. This is safe only while no suggestion title carries a drug name.
  // An empty name means unanswered. A dose sent with no unit is in mg.
  const medications = planMedications(medicationRowsOnRecord.flatMap(r => (r.drugName === '' ? [] : [
    { ...r, drugName: r.listed ? r.drugName : UNLISTED },
  ])), savedDoseMg);
  for (const m of [medications.statin, medications.glp1, medications.sglt2i]) {
    if (m?.dose != null && !(m.dose > 0 && m.dose <= MAX_DOSE)) m.dose = null;
  }
  const hasHistory = Object.keys(measurementHistory).length > 0;
  const empty = !knownMinor && !hasHistory && excludedFields.length === 0
    && [inputs, medications, screenings].every(o => Object.values(o).every(v => v === undefined));
  return {
    raw, inputs, schemaPassed: parsed.success, pressure, knownMinor, excludedFields, unitSystem, unitChoices, unitOf,
    medicationRowsOnRecord, medications, screenings, measurementHistory, hasHistory, empty,
  };
}

type RecordParts = ReturnType<typeof recordOf>;

type DerivedValues = { [K in 'bmi' | 'bmiCategory' | 'waistToHeightRatio' | 'nonHdlCholesterol']?: HealthResults[K] | undefined } & { eGFR?: number | string | undefined };

// The plan judges the exact value. Where the row's rounding would put it on the other side of a line, give the saved
// value itself, never a shorter one: a save that gets it back must know it as the value it holds (restatesHeld).
function judgedText(key: string, metric: MetricType, row: { value: number; comparator?: Comparator }, unit: CellUnit): string {
  const text = rowText(metric, row, unit);
  const field = METRIC_TO_FIELD[metric];
  if (comparatorOf(row).comparator || !isLimitField(field)) return text;
  const nonHdl = key === 'nonHdlCholesterol';
  const lines = nonHdl ? Object.values(NON_HDL_THRESHOLDS) : [...LIMIT_CUTOFFS[field], ...LIMIT_LABEL_CUTOFFS[field]];
  const sameSide = (shown: number) => lines.every(line => (cellToSI(metric, shown, unit) >= line) === (row.value >= line));
  if (sameSide(Number(text))) return text;
  // An LDL at its target reads as on its card: 1.4 mmol/L is 55 mg/dL there, beside "below 55".
  const target = LIPID_TREATMENT_TARGETS.ldlMmol;
  if (metric === 'ldl' && !nonHdl && unit === 'conventional' && row.value >= target) {
    const card = formatGradedValue(metric, row.value, unit, target);
    if (card !== text) return card;
  }
  const exact = cellFromSI(metric, row.value, unit);
  const clean = Number(exact.toPrecision(12)); // without a unit round trip's float noise
  return String(sameSide(clean) ? clean : exact);
}

function contextJson(r: RecordParts, age: number | undefined, derivedValues: DerivedValues | undefined, plan: {
  missingInputs?: string[]; currentSuggestions?: Array<{ id: string; category: string; priority: string; title: string; description?: string | undefined }>;
} = {}): string {
  const { inputs, unitSystem, knownMinor, excludedFields, measurementHistory, hasHistory } = r;
  // The payload is SI. Print each number in the unit of the person's own results row, and name it.
  const units: Record<string, string> = {};
  const shown = (key: string, metric: string, row: { value: number; comparator?: Comparator }) => {
    const unit = r.unitOf(metric as MetricType);
    units[key] = cellLabel(metric as MetricType, unit);
    return judgedText(key, metric as MetricType, row, unit);
  };
  const shownNumber = (...args: Parameters<typeof shown>) => Number(shown(...args).replace(/^\D+/, ''));
  // Clients select the latest value by clinical date.
  const latestValues: Record<string, string> = {};
  const setLatest = (field: string, row: { value: number; comparator?: Comparator }) => {
    const metric = FIELD_TO_METRIC[field];
    if (metric === undefined) throw new Error('Latest field needs a metric');
    const key = field === 'weightKg' || field === 'waistCm' ? metric : field; // no key names a unit
    latestValues[key] ??= shown(key, metric, row);
  };
  for (const field of LONGITUDINAL_FIELDS) {
    const limit = limitOf(inputs, field);
    // Show a limit as printed, never as the plan's representative.
    if (limit) setLatest(field, { value: limit.bound, comparator: limit.comparator });
    else if (typeof inputs[field] === 'number') setLatest(field, { value: inputs[field] });
  }
  // Unsaved snapshot values take precedence over history.
  // Never fill excluded fields or missing BP halves from history.
  for (const [field, value] of Object.entries(latestFromHistory(measurementHistory))) {
    if (excludedFields.includes(field) || field === 'systolicBp' || field === 'diastolicBp') continue;
    setLatest(field, { value });
  }
  const nonHdl = derivedValues?.nonHdlCholesterol;
  const derived = derivedValues && { ...derivedValues, ...(nonHdl !== undefined && { nonHdlCholesterol: shownNumber('nonHdlCholesterol', 'ldl', { value: nonHdl }) }) };
  if (derived?.eGFR !== undefined) units.eGFR = 'mL/min/1.73m²';
  // Chronological per metric. The plan reads raisedBefore, the model never sees it.
  const history = Object.fromEntries(Object.entries(measurementHistory).map(([metric, points]) =>
    [metric, points.map(({ raisedBefore: _, ...p }) => ({ ...p, value: shownNumber(metric, metric, p) }))]));

  return JSON.stringify({
    profile: {
      sex: inputs.sex, age, height: inputs.heightCm && formatHeightDisplay(inputs.heightCm, unitSystem), unitSystem,
      ...(knownMinor ? { knownMinor: true } : {}),
      ...(inputs.alcohol ? { alcohol: inputs.alcohol === 'none' ? 'does not drink' : 'drinks' } : {}),
    },
    latestValues,
    units,
    ...(derived ? { derivedValues: derived } : {}),
    ...(plan.missingInputs ? { missingInputs: plan.missingInputs } : {}),
    // Field names only, so the model doesn't read an excluded value as never entered.
    ...(excludedFields.length > 0 ? { excludedFields } : {}),
    ...(hasHistory ? { measurementHistory: history } : {}),
    medications: r.medications,
    screenings: r.screenings,
    ...(plan.currentSuggestions ? { currentSuggestions: plan.currentSuggestions } : {}),
  }, null, 2);
}

const ageOf = (r: RecordParts, measured: { age?: number } | null, ageDay?: string) => measured
  ? measured.age
  : r.knownMinor || r.inputs.birthYear === undefined ? undefined
  : ageDay ? ageOnDay(r.inputs.birthYear, r.inputs.birthMonth, ageDay) : calculateAge(r.inputs.birthYear, r.inputs.birthMonth ?? 1);

// Live chat gets the record and plain arithmetic only. Never include suggestions, grades, categories or missing inputs.
export function buildRecordChatContextJson(payload: unknown): string | null {
  const r = recordOf(payload);
  const { inputs } = r;
  if (r.empty) return null;
  // Use age on the creatinine's day for eGFR.
  const creatinineDay = creatinineDayOf(inputs.creatinine, r.raw.measurementHistory);
  const measured = r.schemaPassed
    ? planMeasures({ ...inputs, ...(creatinineDay ? { creatinineDay } : {}) } as SuggestionInputs, new Date())
    : null;
  // Keep a known minor's raw numbers. Omit adult readings.
  const adult = measured?.knownMinor ? undefined : measured;
  const { nonHdl } = lipidReadings(inputs, r.measurementHistory);
  return contextJson(r, ageOf(r, measured), measured ? {
    bmi: measured.bmi, waistToHeightRatio: measured.waistToHeightRatio, nonHdlCholesterol: nonHdl, eGFR: egfrAsPrinted(inputs, adult),
  } : undefined);
}

export function buildChatContextJson(payload: unknown, statedCreatinineDay?: string,
  run?: { now: Date; ageDay?: string; statedAge?: boolean; statedReadings?: MeasurementHistoryMap }): string | null {
  const instant = run?.now ?? new Date();
  const r = recordOf(payload, instant);
  const { inputs, unitSystem, medications, screenings, measurementHistory } = r;
  // A day's points arrive in plan order. The later point wins a tie.
  const psaPoints = (measurementHistory.psa ?? []).map((p, i) => ({
    id: String(i).padStart(4, '0'), metricType: 'psa', value: p.value, recordedAt: p.date, ...comparatorOf(p),
    // Use the full record's flag, never infer it from this trimmed series.
    ...(p.raisedBefore && { raisedBefore: true as const }),
  }));
  const planScreenings = withPsaMeasurement(screenings, newestUsablePsa(psaPoints, instant), inputs, instant);
  // A left-out pair turns the blood pressure prompt into "check your reading".
  const creatinineDay = statedCreatinineDay ?? creatinineDayOf(inputs.creatinine, r.raw.measurementHistory);
  const planInputs = r.schemaPassed ? {
    ...inputs, ...(r.pressure ? { pressureOrder: true as const } : {}), ...(creatinineDay ? { creatinineDay } : {}),
  } as SuggestionInputs : null;
  // Stated dates apply to this calculation only. Never put them in saved history.
  const lipidHistory = { ...measurementHistory };
  for (const [metric, points] of Object.entries(run?.statedReadings ?? {})) {
    lipidHistory[metric] = [...(lipidHistory[metric] ?? []), ...points];
  }
  const options = { ...run, lipidHistory };
  const results = planInputs
    ? calculateHealthResults(planInputs, unitSystem, planMedications(r.medicationRowsOnRecord, savedDoseMg), planScreenings, r.unitChoices, instant, options)
    : null;
  if (!results && r.empty) return null;
  // Build descriptions with the prompt's medications so no unlisted name or out-of-range dose reaches the prompt.
  const descriptions = new Map(planInputs
    ? calculateHealthResults(planInputs, unitSystem, medications, planScreenings, r.unitChoices, instant, options).suggestions.map(s => [s.id, s.description])
    : []);
  const adult = results?.knownMinor ? undefined : results;

  return contextJson(r, ageOf(r, results, run?.ageDay), results ? {
    bmi: results.bmi,
    bmiCategory: adult?.bmiCategory,
    waistToHeightRatio: results.waistToHeightRatio,
    nonHdlCholesterol: results.nonHdlCholesterol,
    eGFR: egfrAsPrinted(inputs, adult),
  } : undefined, {
    ...(results || !r.knownMinor ? { missingInputs: missingPlanInputs(inputs) } : {}),
    ...(results ? {
      currentSuggestions: results.suggestions.map(s => ({
        id: s.id,
        category: s.category,
        priority: s.priority,
        title: s.title,
        description: descriptions.get(s.id),
      })),
    } : {}),
  });
}

// Ezetimibe and PCSK9i rows with a dose carry the FHIR drug name.
const DRUG_NAMES: ReadonlyMap<string, ReadonlySet<string>> = new Map(MEDICATION_KEYS.map((key) => [key, new Set([
  ...MEDICATION_ANSWERS[key].map(o => o.value), ...(key === 'ezetimibe' || key === 'pcsk9i' ? [key] : []),
  ...(key === 'statin' ? Object.keys(STATIN_DRUGS) : []),
])]));

// Largest dose in mg the prompt shows.
const MAX_DOSE = 1000;

const own = (obj: object, key: string) => Object.prototype.hasOwnProperty.call(obj, key);

const UNLISTED_NAME = /^[A-Za-z0-9 .\/-]{0,40}$/;
// Keep this token out of all option lists. "other" is the listed GLP-1 answer that suggests a switch.
const UNLISTED = 'unlisted';

type MedicationRow = Pick<ApiMedication, 'medicationKey' | 'drugName' | 'doseValue'> & { doseUnit: string | null; listed: boolean };

function medicationRows(raw: unknown): MedicationRow[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((row) => {
    const { medicationKey, drugName: saved, doseValue, doseUnit } = fields(row);
    const names = typeof medicationKey === 'string' ? DRUG_NAMES.get(medicationKey) : undefined;
    if (typeof medicationKey !== 'string' || !names) return [];
    if (typeof saved !== 'string') return [];
    const drugName = medicationKey === 'statin' ? statinRead(saved) : saved;
    const listed = names.has(drugName);
    const bounded = UNLISTED_NAME.test(drugName);
    const dose = typeof doseValue === 'number' && Number.isFinite(doseValue) ? doseValue : null;
    return [{ medicationKey, drugName: listed || bounded ? drugName : UNLISTED, doseValue: dose, doseUnit: typeof doseUnit === 'string' ? doseUnit : null, listed }];
  });
}

const HISTORY_CAP_TOTAL = 400;

// Never trust the client's graded flag.
function limitsOf(raw: unknown): { limits: Partial<Record<LimitField, { comparator: Comparator; bound: number }>>; outOfRange: LimitField[] } {
  const limits: Partial<Record<LimitField, { comparator: Comparator; bound: number }>> = {};
  const outOfRange: LimitField[] = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { limits, outOfRange };
  for (const [field, entry] of Object.entries(raw as Record<string, unknown>)) {
    const { comparator, bound } = fields(entry);
    if (!isLimitField(field) || !isComparator(comparator) || typeof bound !== 'number' || !Number.isFinite(bound)) continue;
    if (inRange(field, bound)) limits[field] = { comparator, bound };
    else outOfRange.push(field);
  }
  return { limits, outOfRange };
}

// Without a matching day, the plan uses today's age and runRoadmap keeps the lab eGFR.
export function creatinineDayOf(creatinine: number | undefined, rawHistory: unknown): string | undefined {
  const { history, creatinineDraft: draft } = historyOf(rawHistory);
  if (draft && draft.value === creatinine) return draft.date;
  const newest = newestExactPoint(history.creatinine);
  return newest && newest.value === creatinine ? newest.date : undefined;
}

function historyOf(raw: unknown): { history: MeasurementHistoryMap; creatinineDraft?: DatedMeasurement } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { history: {} };
  const shape = healthInputSchema.shape as Record<string, { safeParse: (v: unknown) => { success: boolean } }>;
  const out: MeasurementHistoryMap = {};
  let creatinineDraft: DatedMeasurement | undefined;
  let total = 0;
  for (const [metric, series] of Object.entries(raw as Record<string, unknown>)) {
    if (!own(METRIC_TO_FIELD, metric) || !Array.isArray(series)) continue;
    const field = METRIC_TO_FIELD[metric];
    const schema = field && shape[field];
    if (!schema) throw new Error('History metric needs a field schema');
    const clean: DatedMeasurement[] = [];
    for (const entry of series) {
      const { date, value, comparator, raisedBefore } = fields(entry);
      const valid = typeof date === 'string' && ISO_DATE.test(date) && typeof value === 'number' && schema.safeParse(value).success;
      // Draft points never enter saved history or count toward its caps. Only exact draft creatinine lends its day.
      if (isDraftPoint(entry)) {
        if (valid && metric === 'creatinine' && comparator === undefined) creatinineDraft = { date, value };
        continue;
      }
      if (clean.length >= HISTORY_CAP_PER_METRIC || total >= HISTORY_CAP_TOTAL) continue;
      if (valid && (comparator === undefined || isComparator(comparator))) {
        clean.push({ date, value, ...comparatorOf({ comparator }), ...(metric === 'psa' && raisedBefore === true && { raisedBefore }) });
        total++;
      }
    }
    if (clean.length > 0) out[metric] = clean;
  }
  return { history: out, ...(creatinineDraft ? { creatinineDraft } : {}) };
}
