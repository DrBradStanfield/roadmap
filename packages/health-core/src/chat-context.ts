/**
 * The chat's context: one builder on each side, so every chat reads the
 * same rows the widget does (US-15 AC11).
 *
 * `chatContextOf` is what a client sends: the widget, the chatbot embed and
 * the blog bubble all build it here. Two builders turn a payload into the
 * JSON the model reads. `buildRecordChatContextJson` is the live chat's
 * (the Shopify server, for the web and the iPhone): the record and plain
 * arithmetic, never the plan (US-15 AC110). `buildChatContextJson` adds the
 * plan: the Pages BYOK chat runs it on the user's own file, and runRoadmap
 * on stated values.
 *
 * Both share one anti-injection boundary (`recordOf`). No client
 * text reaches the prompt unless it is allowlisted or bounded:
 *   - profile.sex, profile.heightCm: the input schema (enum, optional since
 *     US-07 AC8; ranged number);
 *     profile.age is computed; profile.knownMinor is computed, true or absent
 *     (US-07 AC6); profile.unitSystem is 'si' or 'conventional';
 *     profile.alcohol (US-60) is 'does not drink' or 'drinks' from the
 *     schema's two answers, absent when not answered.
 *     A known minor with no usable height still gets a context, with
 *     no plan: profile.knownMinor and whatever passed the schema below, and
 *     no profile.age, missingInputs or currentSuggestions (US-07 AC6). Anyone
 *     else with no plan gets what is saved, profile.age and missingInputs
 *     (heightCm and the rest), with no derivedValues or
 *     currentSuggestions (US-15 AC36). No sex is a plan without its
 *     sex-dependent parts, and missingInputs names sex (US-07 AC8).
 *   - latestValues: the longitudinal fields that pass the input schema, or
 *     the newest history point, printed from numbers; units: each of those
 *     fields' SI unit, from FIELD_UNITS.
 *   - labEgfr, labEgfrDate, labEgfrOutdated (US-07 AC7, AC8): the input schema (ranged number;
 *     YYYY-MM-DD; true or absent); the plan reads them, and only derivedValues.eGFR prints.
 *   - the creatinine's day (US-07 AC7) is never read from the payload: it is the
 *     date of the creatinine point marked `draft` (chatContextOf's unsaved draft)
 *     when that point holds the creatinine sent, else the newest saved point's
 *     when it does, else today; runRoadmap passes a stated value's own.
 *   - limits (US-12 AC20): input-schema field names, the four comparator
 *     codes and finite bounds only; each is graded again here, and its
 *     latestValues entry prints "> 1.5", never a number the client sent.
 *   - excludedFields: input-schema field names only, never their values.
 *   - measurementHistory: metric keys on METRIC_TO_FIELD, YYYY-MM-DD dates,
 *     values that pass their field's schema, HISTORY_CAP_PER_METRIC points a
 *     metric and HISTORY_CAP_TOTAL in all; saved points only (a draft point
 *     lends the creatinine's day, then is dropped). A PSA point's
 *     `raisedBefore` passes only as `true` (US-06 AC21 item 6): the client
 *     worked it out from the full record, and the plan takes it as sent; the
 *     model-facing JSON drops it (the Repeat card states it). It is derived,
 *     one boolean ("an earlier PSA was 4.0 or above"); no earlier PSA value
 *     or date is sent for it.
 *   - medications: medicationsToInputs over rows whose key is a MEDICATION_KEY.
 *     A drug name on that key's list (the form's own options) passes; an
 *     empty name drops its key, a non-string name its row (medicationsToInputs
 *     skips it too); any other name is UNLISTED here. A dose is a
 *     finite number in (0, MAX_DOSE] or null. The plan reads an unlisted name
 *     as the widget does, if it is within UNLISTED_NAME, and any other name
 *     as UNLISTED; it reads any finite dose as the widget does. Neither an
 *     unlisted name nor an out-of-range dose appears in this JSON.
 *   - screenings: screeningsToInputs over rows whose key is a SCREENING_KEY;
 *     a number goes on whole for screeningsToInputs to read as the plan
 *     does (US-15 AC90), and screeningsToInputs keeps a
 *     date only if it is a real calendar date (a "last done" date no later
 *     than this month) and an option only if it is listed, as it does for
 *     the widget's plan.
 *   - derivedValues in the record context: bmi, waistToHeightRatio,
 *     nonHdlCholesterol and eGFR, the plan's own arithmetic (plan-measures.ts)
 *     with no category or grade; eGFR withheld for a known minor, as below.
 * The plan context adds:
 *   - currentSuggestions: the plan computed from the above, each card with
 *     the description the user sees (US-15 AC31). The cards are code text;
 *     the record text they can print is the statin's name and dose (the
 *     Lp(a) checklist, the switch card) and the pack-years number (the lung
 *     card, a parsed number: US-15 AC90), so the descriptions come from the
 *     same plan run over the medications shown here, and a card that run
 *     lacks has none. derivedValues: the plan's own numbers and BMI category,
 *     withheld for a known minor as plan.ts withholds them; missingInputs:
 *     the plan's gating field names it lacks.
 * Every other key is dropped.
 */
import * as z from './zod';
import type { HealthInputs, HealthResults, SuggestionInputs } from './types';
import { MEDICATION_ANSWERS } from './chat-edits';
import type { UnitSystem } from './units';
import {
  healthInputSchema, healthInputSchemaAt, inRange, inputsPressureInverted, sanitizeInputs, excludedInputFields,
} from './validation';
import { MEDICATION_KEYS } from './upsert-schemas';
import {
  FIELD_UNITS, LONGITUDINAL_FIELDS, METRIC_TO_FIELD, medicationsToInputs, screeningsToInputs, withPsaMeasurement,
  type ApiMedication, type ApiScreening, rawDose,
} from './mappings';
import {
  isDraftPoint, latestFromHistory, newestExactPoint, newestUsablePsa, HISTORY_CAP_PER_METRIC, ISO_DATE,
  type DatedMeasurement, type MeasurementHistoryMap,
} from './measurement-history';
import { ageOnDay, calculateAge, calculateHealthResults, isKnownMinor, missingPlanInputs } from './calculations';
import { nonHdlCholesterol, planMeasures } from './plan-measures';
import { fields, screeningRows } from './chat-payload';
import { comparatorOf, egfrAsPrinted, isComparator, isLimitField, limitOf, limitSIText, withoutLimit, withRowValue, type Comparator, type LimitField } from './lab-limits';

/** What a client sends as the chat's context. A row carries only the fields
 *  the builder reads: never its id, update time or lamport clock. */
export type ChatContextPayload = Partial<HealthInputs> & {
  unitSystem: UnitSystem;
  medications: Array<Pick<ApiMedication, 'medicationKey' | 'drugName' | 'doseValue'>>;
  screenings: Array<Pick<ApiScreening, 'screeningKey' | 'value'>>;
  /** Dated series per metric; omitted when there is none. */
  measurementHistory?: MeasurementHistoryMap;
};

// The client's payload builder lives in its own file, so a client can build it without the plan engine this
// file's builder runs; its importers read it here too.
export { chatContextOf } from './chat-payload';

/**
 * The rule every chat's prompt carries for `profile.knownMinor` (US-07 AC6).
 * One text, so the website chat and the Pages chat say the same thing.
 */
export const MINOR_CHAT_RULE =
  "When the user's health data has `profile.knownMinor: true`, the user is under 18. Don't grade their values " +
  '(LDL, BMI, blood pressure, or any other lab or measurement) against adult targets or ranges, and ' +
  "don't suggest or discuss starting a medicine for them. Say plainly that Health by Dr Brad is built for adults, and " +
  "point them to their doctor (when a parent is asking, the child's doctor).";

/**
 * The rule the Pages chat's prompt carries for a context with values and no plan
 * (US-15 AC36): no usable height. The live chat has no plan, so not this rule (US-15 AC110). Verdicts come only from the plan (AC31), so
 * the model grades nothing and asks for what the plan needs. A plan without
 * sex has its own rule, NO_SEX_CHAT_RULE (US-07 AC8).
 * Once stated, the chat proposes saving them where it has the tool (US-16 AC2).
 */
export const NO_PLAN_CHAT_RULE =
  "When the user's health data has saved values but no `currentSuggestions` because `missingInputs` names " +
  '`heightCm`, and no tool result this turn holds a plan, the roadmap has no plan yet. Use and mention the values ' +
  'they have saved, without grading them, ask them for the missing height (and sex, if `missingInputs` names it), ' +
  'and say in one plain sentence why: the roadmap needs height to work out the plan (BMI and waist-to-height ' +
  'ratio), and with it it can run their plan. Once they state them, propose saving them with ' +
  '`propose_profile_edit` when you have that tool (they confirm before anything is saved); they can also enter ' +
  'them in the roadmap tool.';

/**
 * The rule the Pages chat's prompt carries for a plan without sex (US-07 AC8):
 * the plan has cards, but none of the parts that need sex, and the model must
 * not fill them in. A plan run_roadmap computed this turn from a stated sex wins
 * (US-15 AC33), as it does over NO_PLAN_CHAT_RULE.
 */
export const NO_SEX_CHAT_RULE =
  "When the user's health data has `missingInputs` naming `sex`, the plan has no ideal body weight, protein target, " +
  'calculated eGFR (it needs sex, age and creatinine), HDL verdict or sex-specific screening: never work them out ' +
  'yourself or assume a sex; say they need sex, and ask for it, unless a tool result this turn gives the sex; then ' +
  'use that plan. Once they state it, propose saving it with `propose_profile_edit` when you have that tool; they ' +
  'can also enter it in the roadmap tool.';

/**
 * The rule every chat's prompt carries for a lab result printed as a limit
 * (US-12 AC20): the context says it as printed, and the model must too.
 */
export const LIMIT_AS_PRINTED_RULE =
  'A value written with a symbol ("> 60", "< 5": in `latestValues`, in `derivedValues.eGFR`, or a `measurementHistory` ' +
  'point with a `comparator`) is a lab limit, not the number: say it as printed, never as an exact value, and never ' +
  'grade it yourself.';

/** The Pages chat's, which has the plan's cards: the same rule, and what no card means. */
export const LIMIT_CHAT_RULE =
  `${LIMIT_AS_PRINTED_RULE} When no card grades it, the roadmap could not grade it against its cutoff: say so plainly.`;

/**
 * The record both contexts print, sanitized once: the anti-injection boundary
 * in the header. Nothing here runs the plan.
 */
function recordOf(payload: unknown, now = new Date()) {
  const schema = healthInputSchemaAt(now);
  const raw = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;
  // Sanitize per field first: one out-of-range number must cost its own field,
  // not collapse the whole context to "no data entered". The snapshot is read
  // from parsed.data, so Zod's key stripping stands between an unknown field
  // and the model.
  // US-12 AC20: a limit the client names is graded again here, by the plan's
  // own rule, never taken as sent: its field holds the representative only
  // when the bound decides, whatever number the client put there.
  const { limits, outOfRange } = limitsOf(raw.limits);
  const { limits: _sent, ...sent } = raw;
  let sanitized = sanitizeInputs(sent as Partial<HealthInputs>, schema);
  for (const [field, limit] of Object.entries(limits)) sanitized = withRowValue(sanitized, field as LimitField, limit.bound, limit.comparator);
  // A refused limit leaves its field out entirely: a number sent beside it is no value either.
  for (const field of outOfRange) delete sanitized[field];
  // Saved points only from here on: a draft creatinine point lends its day and nothing else (US-07 AC7).
  const { history: measurementHistory } = historyOf(raw.measurementHistory);
  // US-02 AC8: a blood pressure the wrong way up is no blood pressure, for the
  // plan and for latestValues alike. The snapshot's pair is one day's reading,
  // the plan's own (US-07 AC30), so it is judged as one.
  const pressure = inputsPressureInverted(sanitized);
  if (pressure) {
    delete sanitized.systolicBp;
    delete sanitized.diastolicBp;
    // ...and their limits, if printed as limits (US-12 AC20).
    const { limits } = withoutLimit(withoutLimit(sanitized.limits, 'systolicBp').limits, 'diastolicBp');
    if (limits) sanitized.limits = limits; else delete sanitized.limits;
  }
  const parsed = schema.safeParse(sanitized);
  // US-07 AC6: a known minor's context always says so, plan or not, so no chat
  // grades their values against adult targets.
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
  const medicationRowsOnRecord = medicationRows(raw.medications);
  const screenings = screeningsToInputs(screeningRows(raw.screenings), now);
  // An unlisted drug name must never reach the prompt, so it reads UNLISTED
  // here, and a dose shows only within (0, MAX_DOSE]. The plan
  // (buildChatContextJson) uses the name and dose themselves, which is safe only while no suggestion title
  // carries a drug name: chat-context.test.ts pins that. An empty name is
  // "not answered" to the plan, so the prompt leaves its key out.
  // rawDose: the client already sent each dose in mg (chat-payload.ts chatContextOf, US-67 AC9).
  const medications = medicationsToInputs(medicationRowsOnRecord.flatMap(r => (r.drugName === '' ? [] : [
    { ...r, drugName: r.listed ? r.drugName : UNLISTED },
  ])), rawDose);
  for (const m of [medications.statin, medications.glp1, medications.sglt2i]) {
    if (m?.dose != null && !(m.dose > 0 && m.dose <= MAX_DOSE)) m.dose = null;
  }
  const hasHistory = Object.keys(measurementHistory).length > 0;
  // US-15 AC36: nothing saved is the empty form, which the callers send as '{}'.
  const empty = !knownMinor && !hasHistory && excludedFields.length === 0
    && [inputs, medications, screenings].every(o => Object.values(o).every(v => v === undefined));
  return {
    raw, inputs, schemaPassed: parsed.success, pressure, knownMinor, excludedFields, unitSystem,
    medicationRowsOnRecord, medications, screenings, measurementHistory, hasHistory, empty,
  };
}

type RecordParts = ReturnType<typeof recordOf>;

/** The plan's numbers the model may read. A record-only context leaves out the BMI category (US-15 AC110). */
type DerivedValues = Pick<HealthResults, 'bmi' | 'bmiCategory' | 'waistToHeightRatio' | 'nonHdlCholesterol'> & { eGFR?: number | string };

/** The JSON both builders return: the record, then the plan parts a caller adds. */
function contextJson(r: RecordParts, age: number | undefined, derivedValues: DerivedValues | undefined, plan: {
  missingInputs?: string[]; currentSuggestions?: Array<{ id: string; category: string; priority: string; title: string; description?: string }>;
} = {}): string {
  const { inputs, unitSystem, knownMinor, excludedFields, measurementHistory, hasHistory } = r;
  const latestValues: Record<string, string> = {};
  for (const field of LONGITUDINAL_FIELDS) {
    const limit = limitOf(inputs, field);
    // A limit reads as printed, in SI, never as the plan's representative (US-12 AC20).
    if (limit) latestValues[field] = limitSIText(field as LimitField, limit);
    else if (inputs[field] !== undefined && inputs[field] !== null) latestValues[field] = `${inputs[field]}`;
  }
  // latestValues are the values the plan is computed from, so the model
  // reads the values the person sees: an unsaved value the widget sends stands
  // in for the saved one (US-03 AC6). Every client now builds the snapshot from
  // the latest value by clinical date (US-07 AC4), which is what the old
  // "history wins" override was for. The dated series fills only fields the
  // snapshot lacks, and is sent beside it.
  // A field the plan left out (out of range, or a pressure the wrong way up)
  // gets no older value either: the plan reads as if none was entered (US-03 AC7).
  // Nor does a blood pressure the snapshot lacks: a half-day is no reading (US-07 AC30).
  for (const [field, value] of Object.entries(latestFromHistory(measurementHistory))) {
    if (excludedFields.includes(field) || field === 'systolicBp' || field === 'diastolicBp') continue;
    latestValues[field] ??= `${value}`;
  }

  return JSON.stringify({
    // US-07 AC6: the plan's adults-only gate applies, so every surface's model knows.
    profile: {
      sex: inputs.sex, age, heightCm: inputs.heightCm, unitSystem,
      ...(knownMinor ? { knownMinor: true } : {}),
      ...(inputs.alcohol ? { alcohol: inputs.alcohol === 'none' ? 'does not drink' : 'drinks' } : {}),
    },
    latestValues,
    // US-15 AC33: what a bare latestValues number is in, whatever profile.unitSystem says (US-32 AC35's table).
    units: Object.fromEntries(Object.keys(latestValues).map(field => [field, FIELD_UNITS[field]])),
    // US-15 AC31: the plan's own numbers, so the model reports them rather than computing them.
    ...(derivedValues ? { derivedValues } : {}),
    ...(plan.missingInputs ? { missingInputs: plan.missingInputs } : {}),
    // Field names only: the user HAS a value here, but it was out of range,
    // or was a blood pressure the wrong way up (US-02 AC8).
    // Without it the model reads the gap as "never entered".
    ...(excludedFields.length > 0 ? { excludedFields } : {}),
    // Chronological per metric; the LAST entry is the most recent, in SI. The plan read `raisedBefore`; the model never sees it.
    ...(hasHistory ? { measurementHistory: { ...measurementHistory, ...(measurementHistory.psa && { psa: measurementHistory.psa.map(({ raisedBefore: _, ...p }) => p) }) } } : {}),
    medications: r.medications,
    screenings: r.screenings,
    ...(plan.currentSuggestions ? { currentSuggestions: plan.currentSuggestions } : {}),
  }, null, 2);
}

/** The age the plan would compute, for a context with no plan (US-15 AC36); none for a known minor with no plan. */
const ageOf = (r: RecordParts, measured: { age?: number } | null, ageDay?: string) => measured
  ? measured.age
  : r.knownMinor || r.inputs.birthYear === undefined ? undefined
  : ageDay ? ageOnDay(r.inputs.birthYear, r.inputs.birthMonth, ageDay) : calculateAge(r.inputs.birthYear, r.inputs.birthMonth ?? 1);

/**
 * The live chat's context (web and iPhone, US-15 AC110): the record as saved
 * and plain arithmetic on it, never the plan. No suggestion, no grade or
 * category, no list of what the plan lacks. Null when the record holds nothing.
 */
export function buildRecordChatContextJson(payload: unknown): string | null {
  const r = recordOf(payload);
  const { inputs } = r;
  if (r.empty) return null;
  // The eGFR's age is the one on the creatinine's day, as the plan's (US-07 AC7).
  const creatinineDay = creatinineDayOf(inputs.creatinine, r.raw.measurementHistory);
  const measured = r.schemaPassed
    ? planMeasures({ ...inputs, ...(creatinineDay ? { creatinineDay } : {}) } as SuggestionInputs, new Date())
    : null;
  // As plan.ts: a known minor's raw numbers stay; the adult readings go (US-07 AC6).
  const adult = measured?.knownMinor ? undefined : measured;
  const nonHdl = nonHdlCholesterol(
    { value: inputs.totalCholesterol, comparator: limitOf(inputs, 'totalCholesterol')?.comparator },
    { value: inputs.hdlC, comparator: limitOf(inputs, 'hdlC')?.comparator },
  );
  return contextJson(r, ageOf(r, measured), measured ? {
    bmi: measured.bmi, waistToHeightRatio: measured.waistToHeightRatio, nonHdlCholesterol: nonHdl, eGFR: egfrAsPrinted(inputs, adult),
  } : undefined);
}

/**
 * The plan context (the Pages chat, run_roadmap, the answer harness): the
 * record plus the plan computed from it. Null when it holds nothing: no plan
 * and nothing saved (an empty form). See the header for what reaches it.
 */
export function buildChatContextJson(payload: unknown, statedCreatinineDay?: string,
  run?: { now: Date; ageDay?: string; statedAge?: boolean }): string | null {
  const instant = run?.now ?? new Date();
  const r = recordOf(payload, instant);
  const { inputs, unitSystem, medications, screenings, measurementHistory } = r;
  // US-06 AC14: the prostate cards read the newest usable saved PSA, by the plan's own rule; `screenings` stays
  // the answers. A day's points arrive in the plan's order (buildMeasurementHistory), so the later point wins a tie.
  // US-06 AC21 item 6: its `raisedBefore` is taken as sent, never worked out from this trimmed series.
  const psaPoints = (measurementHistory.psa ?? []).map((p, i) => ({
    id: String(i).padStart(4, '0'), metricType: 'psa', value: p.value, recordedAt: p.date, ...comparatorOf(p),
    ...(p.raisedBefore && { raisedBefore: true as const }),
  }));
  const planScreenings = withPsaMeasurement(screenings, newestUsablePsa(psaPoints, instant));
  // US-07 AC11: a left-out pair turns the blood pressure prompt into "check your reading".
  // US-07 AC7: the eGFR's age is the one on the creatinine's day: a stated value's own
  // (runRoadmap passes today for an undated one), else the saved point's.
  const creatinineDay = statedCreatinineDay ?? creatinineDayOf(inputs.creatinine, r.raw.measurementHistory);
  const planInputs = r.schemaPassed ? {
    ...inputs, ...(r.pressure ? { pressureOrder: true as const } : {}), ...(creatinineDay ? { creatinineDay } : {}),
  } as SuggestionInputs : null;
  const results = planInputs
    // rawDose: the client already sent each dose in mg (chat-payload.ts chatContextOf, US-67 AC9).
    ? calculateHealthResults(planInputs, unitSystem, medicationsToInputs(r.medicationRowsOnRecord, rawDose), planScreenings, undefined, instant, run)
    : null;
  if (!results && r.empty) return null;
  // US-15 AC31: each card's description, from the plan over the prompt's
  // medications, so no unlisted name or out-of-range dose reaches the prompt.
  const descriptions = new Map(planInputs
    ? calculateHealthResults(planInputs, unitSystem, medications, planScreenings, undefined, instant, run).suggestions.map(s => [s.id, s.description])
    : []);
  // As plan.ts: a known minor's raw numbers stay; the adult readings go (US-07 AC6).
  const adult = results?.knownMinor ? undefined : results;

  return contextJson(r, ageOf(r, results, run?.ageDay), results ? {
    bmi: results.bmi,
    bmiCategory: adult?.bmiCategory,
    waistToHeightRatio: results.waistToHeightRatio,
    nonHdlCholesterol: results.nonHdlCholesterol,
    eGFR: egfrAsPrinted(inputs, adult),
  } : undefined, {
    // US-15 AC36: with no plan too, so the model asks for what the plan needs.
    // Not for a known minor with no plan: their plan is withheld whatever they add.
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

// ---------------------------------------------------------------------------
// Row sanitizers
// ---------------------------------------------------------------------------

/** The drug names each medication slot can hold: the form's own options, plus
 *  the FHIR drug name that ezetimibe and PCSK9i rows carry with a dose. */
const DRUG_NAMES: ReadonlyMap<string, ReadonlySet<string>> = new Map(MEDICATION_KEYS.map((key) => [key, new Set([
  ...MEDICATION_ANSWERS[key].map(o => o.value), ...(key === 'ezetimibe' || key === 'pcsk9i' ? [key] : []),
])]));

/** Largest dose, in mg, the prompt shows (the form's largest is 180). */
const MAX_DOSE = 1000;

const own = (obj: object, key: string) => Object.prototype.hasOwnProperty.call(obj, key);

/** An unlisted drug name the plan may read (the chat's medication tool writes
 *  any name): letters, digits, spaces, hyphens, dots and slashes, at most 40
 *  characters. An empty name is "not answered" in both plans. */
const UNLISTED_NAME = /^[A-Za-z0-9 .\/-]{0,40}$/;
/** What the prompt shows for any unlisted name, and what the plan reads for a
 *  name outside UNLISTED_NAME. "other" will not do: it is the listed GLP-1
 *  answer "Other GLP-1", which means "suggest a switch". No option list uses
 *  this token, so it means nothing to the plan, as every unknown name means
 *  nothing to the widget's. */
const UNLISTED = 'unlisted';

type MedicationRow = Pick<ApiMedication, 'medicationKey' | 'drugName' | 'doseValue'> & { listed: boolean };

function medicationRows(raw: unknown): MedicationRow[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((row) => {
    const { medicationKey, drugName, doseValue } = fields(row);
    const names = typeof medicationKey === 'string' ? DRUG_NAMES.get(medicationKey) : undefined;
    if (typeof medicationKey !== 'string' || !names) return [];
    // medicationsToInputs skips a name that is not a string, as if no row were
    // recorded, so this row goes too rather than reading as an answered UNLISTED.
    if (typeof drugName !== 'string') return [];
    const listed = names.has(drugName);
    const bounded = UNLISTED_NAME.test(drugName);
    // The widget's plan reads the saved dose as it is, so this one does too.
    const dose = typeof doseValue === 'number' && Number.isFinite(doseValue) ? doseValue : null;
    return [{ medicationKey, drugName: listed || bounded ? drugName : UNLISTED, doseValue: dose, listed }];
  });
}

/** Most dated points the chat takes across every metric. */
const HISTORY_CAP_TOTAL = 400;

/** US-12 AC20: the limits a client names, allowlisted: a graded input's key,
 *  one of the four codes, a finite bound inside the field's input range. A
 *  bound outside it is named in `outOfRange`, as an out-of-range exact value is
 *  in excludedFields. `graded` is never read: it is worked out again. */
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

/**
 * The day of the creatinine the plan reads, as the client's plan dated it: the
 * draft point's, when it holds that value; else the newest saved point
 * (latestFromHistory's), when it does. Otherwise undefined: the plan reads
 * today's age, and runRoadmap, which weighs the lab eGFR by the same day,
 * keeps the lab eGFR (US-07 AC7). `rawHistory` is the history as sent.
 */
export function creatinineDayOf(creatinine: number | undefined, rawHistory: unknown): string | undefined {
  const { history, creatinineDraft: draft } = historyOf(rawHistory);
  if (draft && draft.value === creatinine) return draft.date;
  const newest = newestExactPoint(history.creatinine);
  return newest && newest.value === creatinine ? newest.date : undefined;
}

/** The saved points, and the client's draft creatinine point (US-07 AC7), kept apart and outside the caps. */
function historyOf(raw: unknown): { history: MeasurementHistoryMap; creatinineDraft?: DatedMeasurement } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { history: {} };
  const shape = healthInputSchema.shape as Record<string, { safeParse: (v: unknown) => { success: boolean } }>;
  const out: MeasurementHistoryMap = {};
  let creatinineDraft: DatedMeasurement | undefined;
  let total = 0;
  for (const [metric, series] of Object.entries(raw as Record<string, unknown>)) {
    if (!own(METRIC_TO_FIELD, metric) || !Array.isArray(series)) continue;
    const field = METRIC_TO_FIELD[metric];
    const clean: DatedMeasurement[] = [];
    for (const entry of series) {
      const { date, value, comparator, raisedBefore } = fields(entry);
      const valid = typeof date === 'string' && ISO_DATE.test(date) && typeof value === 'number' && shape[field].safeParse(value).success;
      // Any marked point is no saved one; only creatinine's, exact, lends its day.
      if (isDraftPoint(entry)) {
        if (valid && metric === 'creatinine' && comparator === undefined) creatinineDraft = { date, value };
        continue;
      }
      if (clean.length >= HISTORY_CAP_PER_METRIC || total >= HISTORY_CAP_TOTAL) continue;
      if (valid && (comparator === undefined || isComparator(comparator))) {
        // US-06 AC21 item 6: the flag rides on a PSA point as `true` alone; anything else is no flag.
        clean.push({ date, value, ...comparatorOf({ comparator }), ...(metric === 'psa' && raisedBefore === true && { raisedBefore }) });
        total++;
      }
    }
    if (clean.length > 0) out[metric] = clean;
  }
  return { history: out, ...(creatinineDraft ? { creatinineDraft } : {}) };
}
