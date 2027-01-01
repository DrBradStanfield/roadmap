import * as z from './zod';
import { type MetricType, type UnitSystem } from './units';
import { lookupUnit, reportedToCanonical } from './units-reported';
import { chatDose, doseAsk } from './chat-edit-dose';
import { FIELD_TO_METRIC, LONGITUDINAL_FIELDS } from './mappings';
import { MEDICATION_KEYS, sanitizeInputs } from './validation';
import { escalationOptions } from './escalation-options';
import { isCalendarDay } from './measurement-history';
import { asTyped } from './typed-number';
import {
  BEMPEDOIC_ACID_OPTIONS, EZETIMIBE_OPTIONS, GLP1_NAMES, METFORMIN_OPTIONS, PCSK9I_OPTIONS, SGLT2I_NAMES, STATIN_NAMES,
  type HealthInputs,
} from './types';


// PSA is in a separate section the prefill router can't reach.
export const EDITABLE_FIELDS = LONGITUDINAL_FIELDS.filter((f) => f !== 'psa');
export type EditableField = (typeof EDITABLE_FIELDS)[number];

function fieldToMetric(field: string): MetricType | null {
  return (FIELD_TO_METRIC[field] as MetricType | undefined) ?? null;
}


type MedicationKey = (typeof MEDICATION_KEYS)[number];

export const MEDICATION_ANSWERS: Record<MedicationKey, ReadonlyArray<{ value: string; label: string }>> = {
  statin: STATIN_NAMES, ezetimibe: EZETIMIBE_OPTIONS, statin_escalation: escalationOptions(), pcsk9i: PCSK9I_OPTIONS,
  bempedoic_acid: BEMPEDOIC_ACID_OPTIONS, glp1: GLP1_NAMES, glp1_escalation: escalationOptions(), sglt2i: SGLT2I_NAMES,
  metformin: METFORMIN_OPTIONS,
};
// For bare "semaglutide", ask whether it is an injection or a tablet.
const UNLISTED_DRUG = new Map<string, { shape: RegExp; brands: ReadonlySet<string> }>([
  ['statin', { shape: /^[a-z]+vastatin$/, brands: new Set() }],
  ['glp1', {
    shape: /^(?!semaglutide$)([a-z]+(glutide|enatide)|tirzepatide|retatrutide|survodutide|mazdutide|orforglipron)$/,
    brands: new Set(['victoza', 'saxenda', 'byetta', 'bydureon']),
  }],
  ['sglt2i', { shape: /^[a-z]+gliflozin$/, brands: new Set(['steglatro']) }],
]);
const YES = (names: string[]) => names.map((n): [string, string] => [n, 'yes']);
const STATIN_BRANDS: Array<[string, string]> = ([
  ['lipitor', 'atorvastatin'], ['crestor', 'rosuvastatin'], ['zocor', 'simvastatin'], ['pravachol', 'pravastatin'], ['livalo', 'pitavastatin'],
] as Array<[string, string]>).filter(([, generic]) => STATIN_NAMES.some((o) => o.value === generic));
const tokenOf = (text: string) => text.trim().toLowerCase().replace(/['\u2019]/g, '').replace(/[\s-]+/g, '_');
const brandsOf = ({ value, label }: { value: string; label: string }): Array<[string, string]> => {
  const paren = /^.*? \((.*)\)$/.exec(label);
  if (!paren) return [];
  if (paren[1] === undefined) throw new Error("Missing parenthesised label");
  return paren[1].split('/').filter((w) => /^[A-Za-z]+$/.test(w))
    .map((w) => w.toLowerCase()).filter((w) => !value.split('_').includes(w)).map((w) => [w, value]);
};
// "None" means "no" for ezetimibe or a PCSK9 inhibitor.
// For drug names it means "haven’t tried yet".
const SAME_ANSWER = new Map(MEDICATION_KEYS.map((key) => [key, new Map<string, string>([
  ...MEDICATION_ANSWERS[key].map((o): [string, string] => [tokenOf(o.label), o.value]),
  ...MEDICATION_ANSWERS[key].flatMap(brandsOf),
  ...(key === 'ezetimibe' || key === 'pcsk9i' ? [['none', 'no'], ...YES([key])] as Array<[string, string]> : []),
  ...(MEDICATION_ANSWERS[key].some((o) => o.value === 'no') ? [['not_taking', 'no']] as Array<[string, string]> : []),
  ...(key === 'pcsk9i' ? YES(['evolocumab', 'alirocumab', 'inclisiran', 'repatha', 'praluent', 'leqvio']) : []),
  ...(key === 'statin' ? STATIN_BRANDS : []),
  ...(UNLISTED_DRUG.has(key) || key === 'metformin' ? [['not_yet', 'none']] as Array<[string, string]> : []),
])]));
const TRAILING_DOSE = /\s*(\d+(?:\.\d+)?)\s*mg$/i;

function savedAnswer(key: MedicationKey, drugName: string): { drugName: string; dose: number | null } | null {
  const answer = (stated: string): string | undefined => {
    const token = tokenOf(stated);
    const unlisted = UNLISTED_DRUG.get(key);
    const lower = stated.trim().toLowerCase();
    return SAME_ANSWER.get(key)?.get(token) ?? MEDICATION_ANSWERS[key].find((o) => o.value === token)?.value
      ?? (unlisted && (unlisted.shape.test(lower) || unlisted.brands.has(lower)) ? stated.trim() : undefined);
  };
  const whole = answer(drugName);
  if (whole) return { drugName: whole, dose: null };
  const dosed = TRAILING_DOSE.exec(drugName.trim());
  const named = dosed ? answer(drugName.trim().slice(0, dosed.index)) : undefined;
  const dose = dosed ? Number(dosed[1]) : 0;
  return named ? { drugName: named, dose: dose > 0 ? dose : null } : null;
}

function answersText(key: MedicationKey): string {
  const listed = MEDICATION_ANSWERS[key].map((o) => `'${o.value}' (${o.label})`).join(', ');
  return UNLISTED_DRUG.has(key) ? `${listed}, or another drug's generic name` : listed;
}


// Use the same date for one lab draw so the widget batches edits into one Save.
export const PROPOSE_FIELD_EDIT_TOOL = {
  name: 'propose_field_edit',
  description:
    "Pre-fill a value into the user's health form for them to review and Save. " +
    'Use this ONLY when the user clearly states a new measurement they want recorded ' +
    "(e.g. \"my LDL was 3.8 mmol/L\", \"set my weight to 80 kg\"). Emit the user's STATED " +
    'value and unit verbatim — do NOT convert units or compute SI. You are NOT saving the ' +
    'value; the user reviews the pre-filled cell and presses Save themselves. If the unit is ' +
    'ambiguous (e.g. cholesterol could be mmol/L or mg/dL) and the user did not state it, ' +
    'ASK them which unit instead of calling this tool. If a value looks implausible for its unit (e.g. ' +
    'LDL 3.4 mg/dL, which reads like mmol/L), ASK the user to confirm the value and unit instead of calling this tool.',
  input_schema: {
    type: 'object' as const,
    properties: {
      field: {
        type: 'string' as const,
        enum: [...EDITABLE_FIELDS],
        description: 'Which form field to pre-fill.',
      },
      value: {
        type: 'number' as const,
        description: "The user's stated numeric value, in the unit they stated (NOT converted to SI).",
      },
      unit: {
        type: 'string' as const,
        description:
          "The unit the user stated the value in (e.g. 'mmol/L', 'mg/dL', 'kg', 'lbs', 'cm', " +
          "'in', 'mmHg', '%', 'mmol/mol'). Required — if you don't know it, ASK the user.",
      },
      date: {
        type: 'string' as const,
        description:
          'Optional ISO date (YYYY-MM-DD) the measurement was taken, if the user stated one. ' +
          'Omit for "today".',
      },
    },
    required: ['field', 'value', 'unit'],
  },
} as const;

export const PROPOSE_MEDICATION_EDIT_TOOL = {
  name: 'propose_medication_edit',
  description:
    "Update one of the user's medications in their form. Use ONLY when the user clearly states " +
    'a medication change (e.g. "I started atorvastatin 20mg", "set my statin to rosuvastatin 10mg"). ' +
    'Medications save immediately, so after calling this, tell the user exactly what changed. Do ' +
    'not offer an Undo yourself; if asked, say the banner shows Undo when one is available. Do not call this for measurements (use propose_field_edit) or for ' +
    'supplements.',
  input_schema: {
    type: 'object' as const,
    properties: {
      medicationKey: {
        type: 'string' as const,
        enum: [...MEDICATION_KEYS],
        description:
          "Which medication: 'statin', 'ezetimibe', 'pcsk9i', 'bempedoic_acid', 'glp1', " +
          "'sglt2i', 'metformin' (escalation keys are internal — do not set).",
      },
      drugName: {
        type: 'string' as const,
        description:
          "The answer, exactly one of the medication's own: " +
          MEDICATION_KEYS.map((key) => `${key}: ${answersText(key)}`).join('; ') +
          '. If the user\'s words fit none of them, ASK which applies instead of calling this tool.',
      },
      doseValue: {
        type: 'number' as const,
        description: 'Numeric dose, if the user stated one (e.g. 20 for 20mg). Omit for status tokens and metformin. The metformin option includes the dose.',
      },
      doseUnit: {
        type: 'string' as const,
        description: "Dose unit, usually 'mg'. Omit for metformin or when there is no dose. " +
          "If they take a medicine more than once a day, including metformin, ask for the total for one day before proposing a save. Never calculate it yourself. " +
          "A daily medicine taken less often than daily, metformin too, keeps that frequency here (e.g. 'mg weekly', 'mg every other day'): never reduce it to 'mg'.",
      },
    },
    required: ['medicationKey', 'drugName'],
  },
} as const;

export const PROPOSE_PROFILE_EDIT_TOOL = {
  name: 'propose_profile_edit',
  description:
    "Propose saving the user's own sex and/or height to their roadmap profile. Use it ONLY when the user " +
    "clearly states their own sex or height (e.g. \"I'm a 52 year old man, 178 cm\"), not a family member's. " +
    'Pass the height exactly as stated, in cm or in (feet and inches as total inches: 5 ft 10 in is 70 in); ' +
    'do NOT convert. You are NOT saving it: the user confirms it in the roadmap tool before anything is ' +
    'saved, so say you have proposed it and ask them to confirm.',
  input_schema: {
    type: 'object' as const,
    properties: {
      sex: { type: 'string' as const, enum: ['male', 'female'], description: 'Only if the user stated it.' },
      height: {
        type: 'object' as const,
        description: 'Only if the user stated it.',
        properties: { value: { type: 'number' as const }, unit: { type: 'string' as const, enum: ['cm', 'in'] } },
        required: ['value', 'unit'],
      },
    },
  },
} as const;

export const CHAT_EDIT_TOOLS = [PROPOSE_FIELD_EDIT_TOOL, PROPOSE_MEDICATION_EDIT_TOOL, PROPOSE_PROFILE_EDIT_TOOL];

// Separate tool list so the app has its own prompt cache prefix.
export const APP_CHAT_EDIT_TOOLS = [
  {
    ...PROPOSE_FIELD_EDIT_TOOL,
    description:
      'Show a value in the app for the user to review and Save. ' +
      'Use this ONLY when the user clearly states a new measurement they want recorded ' +
      "(e.g. \"my LDL was 3.8 mmol/L\", \"set my weight to 80 kg\"). Emit the user's STATED " +
      'value and unit verbatim — do NOT convert units or compute SI. You are NOT saving the ' +
      'value: the app shows it in a banner and nothing is saved until the user presses Save, so say ' +
      'it is ready to save, never that it is saved. If the unit is ' +
      'ambiguous (e.g. cholesterol could be mmol/L or mg/dL) and the user did not state it, ' +
      'ASK them which unit instead of calling this tool. If a value looks implausible for its unit (e.g. ' +
      'LDL 3.4 mg/dL, which reads like mmol/L), ASK the user to confirm the value and unit instead of calling this tool.',
  },
  PROPOSE_MEDICATION_EDIT_TOOL,
  {
    ...PROPOSE_PROFILE_EDIT_TOOL,
    description:
      "Propose saving the user's own sex and/or height to their roadmap profile. Use it ONLY when the user " +
      "clearly states their own sex or height (e.g. \"I'm a 52 year old man, 178 cm\"), not a family member's. " +
      'Pass the height exactly as stated, in cm or in (feet and inches as total inches: 5 ft 10 in is 70 in); ' +
      'do NOT convert. You are NOT saving it: the user confirms it in the app, and nothing is saved until ' +
      'they press Save there, so say you have proposed it and ask them to confirm.',
  },
];

export function toolOnlyAck(edits: ProposedEdit[], app = false, refused = 0): string {
  const refusal = refused === 0 ? ''
    : refused === 1 ? 'One medication change was not saved, as its answer is not one of the listed answers. Tell me which one applies, or choose it yourself.'
    : `${refused} medication changes were not saved, as their answers are not among the listed answers. Tell me which ones apply, or choose them yourself.`;
  if (edits.length === 0) return refusal;
  return refusal ? `${editsAck(edits, app)} ${refusal}` : editsAck(edits, app);
}

function editsAck(edits: ProposedEdit[], app: boolean): string {
  const others = edits.filter((e) => e.kind !== 'profile');
  if (others.length === edits.length) return formAck(edits, app);
  return others.length === 0
    ? 'Please check the details shown and press Save to add them to your profile.'
    : `${formAck(others, app)} Please check the profile details shown and press Save to add them to your profile.`;
}

function formAck(edits: ProposedEdit[], app: boolean): string {
  const fields = edits.some((e) => e.kind === 'field');
  const meds = edits.some((e) => e.kind === 'medication');
  if (meds && !fields) return "Done — I've updated your medications.";
  if (app) {
    return meds
      ? "I've updated your medications and put the rest ready to save — check it and press Save."
      : "I've put that ready to save — check it and press Save.";
  }
  if (meds) return "I've updated your medications and pre-filled your form — review the highlighted value and press Save.";
  return "I've pre-filled that in your form — review the highlighted value and press Save.";
}


export interface ProposedFieldEdit {
  kind: 'field';
  field: EditableField;
  // In `unitSystem`'s display unit. Lp(a) in mg/L arrives rescaled to mg/dL.
  displayValue: number;
  unitSystem: UnitSystem;
  /** ISO date (YYYY-MM-DD), or null for "today". */
  date: string | null;
}

export interface ProposedMedicationEdit {
  kind: 'medication';
  medicationKey: (typeof MEDICATION_KEYS)[number];
  drugName: string;
  doseValue: number | null;
  doseUnit: string | null;
}

export interface ProposedProfileEdit {
  kind: 'profile';
  sex: 'male' | 'female' | null;
  heightCm: number | null;
}

export type ProposedEdit = ProposedFieldEdit | ProposedMedicationEdit | ProposedProfileEdit;


const rawFieldEditSchema = z.object({
  field: z.enum(EDITABLE_FIELDS as unknown as [EditableField, ...EditableField[]]),
  value: z.number(),
  unit: z.string().check(z.minLength(1)),
  date: z.nullable(z.optional(z.string().check(z.refine(isCalendarDay)))),
});

// An empty drugName is an answer to ask about, not a shape to drop.
const rawMedicationEditSchema = z.object({
  medicationKey: z.enum(MEDICATION_KEYS),
  drugName: z.string().check(z.maxLength(64)),
  doseValue: z.nullable(z.optional(z.number().check(z.positive()))),
  doseUnit: z.nullable(z.optional(z.string().check(z.maxLength(64)))),
});

// The model may send null for an absent field.
const rawProfileEditSchema = z.strictObject({
  sex: z.nullish(z.enum(['male', 'female'])),
  height: z.nullish(z.strictObject({ value: z.number(), unit: z.enum(['cm', 'in']) })),
});

// Measurement pre-fills may be out of range. Save must check the canonical range.
// The profile writes on change, so check height here.
export function parseProposedEdit(toolName: string, rawInput: unknown): ProposedEdit | null {
  if (toolName === PROPOSE_FIELD_EDIT_TOOL.name) {
    const parsed = rawFieldEditSchema.safeParse(rawInput);
    if (!parsed.success) return null;
    const { field, value, unit, date } = parsed.data;
    const metric = fieldToMetric(field);
    if (!metric) return null;
    const alias = lookupUnit(metric, unit);
    if (!alias) return null;
    // Blood pressure is in whole mmHg.
    return { kind: 'field', field, displayValue: asTyped(metric, value * (alias.scale ?? 1)), unitSystem: alias.system, date: date ?? null };
  }

  if (toolName === PROPOSE_MEDICATION_EDIT_TOOL.name) {
    const parsed = rawMedicationEditSchema.safeParse(rawInput);
    if (!parsed.success) return null;
    const { medicationKey, doseValue, doseUnit } = parsed.data;
    const answer = savedAnswer(medicationKey, parsed.data.drugName);
    if (answer === null) return null;
    // A trailing dose is in mg unless the model gave a separate dose.
    // Never save a doubtful unit. Ask the user.
    const dose = chatDose(medicationKey, answer.drugName, doseValue ?? null, doseUnit ?? null, doseValue == null ? answer.dose : null);
    return dose === null ? null : { kind: 'medication', medicationKey, drugName: answer.drugName, ...dose };
  }

  if (toolName === PROPOSE_PROFILE_EDIT_TOOL.name) {
    const parsed = rawProfileEditSchema.safeParse(rawInput);
    if (!parsed.success) return null;
    const { sex, height } = parsed.data;
    const heightCm = height ? reportedToCanonical('height', height.value, height.unit)?.valueSI : undefined;
    if (height && !(heightCm !== undefined && 'heightCm' in sanitizeInputs({ heightCm }))) return null;
    if (!sex && heightCm === undefined) return null;
    return { kind: 'profile', sex: sex ?? null, heightCm: heightCm ?? null };
  }

  return null;
}

export function medicationAnswerMisfit(toolName: string, rawInput: unknown): string | null {
  if (toolName !== PROPOSE_MEDICATION_EDIT_TOOL.name) return null;
  const parsed = rawMedicationEditSchema.safeParse(rawInput);
  if (!parsed.success) return null;
  const { medicationKey, drugName } = parsed.data;
  if (savedAnswer(medicationKey, drugName) !== null) return null;
  return `Not saved: "${drugName}" is not an answer to the ${medicationKey} question. Ask the user which of these applies, ` +
    `then propose it again with that answer: ${answersText(medicationKey)}.`;
}

export function medicationDoseAsk(toolName: string, rawInput: unknown): string | null {
  const parsed = toolName === PROPOSE_MEDICATION_EDIT_TOOL.name ? rawMedicationEditSchema.safeParse(rawInput) : null;
  const answer = parsed?.success ? savedAnswer(parsed.data.medicationKey, parsed.data.drugName) : null;
  if (!parsed?.success || answer === null) return null;
  const { medicationKey, doseValue, doseUnit } = parsed.data;
  return chatDose(medicationKey, answer.drugName, doseValue ?? null, doseUnit ?? null, answer.dose) ? null : doseAsk(medicationKey, answer.drugName, doseUnit ?? null);
}

export function parseProposedEdits(
  blocks: Array<{ type: string; name?: string; input?: unknown }>,
): ProposedEdit[] {
  const out: ProposedEdit[] = [];
  for (const b of blocks) {
    if (b.type !== 'tool_use' || !b.name) continue;
    const edit = parseProposedEdit(b.name, b.input);
    if (edit) out.push(edit);
  }
  return out;
}

export const VITALS_INPUT_FIELDS: ReadonlyArray<keyof HealthInputs> = [
  'weightKg', 'waistCm', 'systolicBp', 'diastolicBp',
];
