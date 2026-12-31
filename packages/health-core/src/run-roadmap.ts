/**
 * Never save stated values. Use buildChatContextJson so the same injection checks apply as for user data.
 */
import * as z from './zod';
import type { HealthInputs } from './types';
import { toCanonicalValue, type MetricType, type UnitSystem } from './units';
import { askUnit, reportedToCanonical } from './units-reported';
import { FIELD_TO_METRIC } from './mappings';
import { MEDICATION_KEYS, BIRTH_YEAR_MIN, healthInputSchemaAt, fieldBounds, inRange, PRESSURE_ORDER, pressureInverted, sanitizeInputs } from './validation';
import { ISO_DATE, isDraftPoint } from './measurement-history';
import { latestDayOnEarth } from './merge';
import { resolveRecordedAt } from './record-edits';
import { birthInBounds, isKnownMinor, isKnownMinorOnDay, minorGateDate } from './calc-basic';
import { buildChatContextJson, creatinineDayOf } from './chat-context';
import { formToolStub } from './chat-tools';
import { dropLimits } from './lab-limits';
import {
  PROPOSE_MEDICATION_EDIT_TOOL,
  EDITABLE_FIELDS, PROPOSE_FIELD_EDIT_TOOL, medicationAnswerMisfit, medicationDoseAsk, parseProposedEdit, parseProposedEdits,
  type EditableField, type ProposedEdit,
} from './chat-edits';
import { RUN_ROADMAP_MAX_VALUES, RUN_ROADMAP_TOOL } from './run-roadmap-tool';

export interface RoadmapRun {
  contextJson: string | null;
  applied: string[];
  /** Use known field names or 'values' / 'unknown' with fixed reasons. Never echo user values. */
  rejected: Array<{ field: string; reason: string }>;
}

const REASONS = {
  field: 'not a field the roadmap reads',
  shape: 'value or unit missing or not a number',
  unit: 'unit not recognised for this field: ask the user which unit',
  bpAbove: 'above the highest blood pressure the roadmap records: treat it as a possible emergency and advise urgent medical care',
  bpBelow: 'below the lowest blood pressure the roadmap records: treat it as possibly dangerous and advise urgent medical care if they feel faint, dizzy or unwell',
  labAbove: 'above the highest value the roadmap records in this unit: ask the user to confirm the value and unit; if it is right, suggest they discuss it with their doctor',
  labBelow: 'below the lowest value the roadmap records: ask the user to confirm the value and unit',
  body: 'outside what the roadmap records: ask the user to check the value and unit',
  range: 'out of range for this field',
  date: 'not a real date, or a date in the future',
  older: 'older than the saved value',
  cap: `only the first ${RUN_ROADMAP_MAX_VALUES} values were used`,
  later: 'a later value for the same field was used',
  superseded: 'a later or same-day value for this field could not be used, so this one was not used either',
  pair: 'blood pressure is read as a pair: both numbers are needed, each one usable, so neither was used',
  pressureOrder: `${PRESSURE_ORDER} Neither number was used: ask the user to check the reading`,
  minor: 'the saved profile is under 18: a stated age or birth year is not used',
  protein: 'the protein target depends on kidney function, which this run could not work out, so it is left out until the refused value is confirmed',
  proteinAge: 'the protein target depends on kidney function, which needs the user\'s age: ask for their age',
  egfrSex: 'kidney function (eGFR) from creatinine needs the user\'s sex: ask for their sex',
} as const;

const BP_FIELDS: readonly string[] = ['systolicBp', 'diastolicBp'];
const BODY_FIELDS: readonly string[] = ['weightKg', 'waistCm', 'heightCm'];
/** Unreadable dates and values past the cap block all days. Omitted dates use today. */
const UNKNOWN_DAY = '9999-12-31';
const measured = z.object({ value: z.number(), unit: z.string().check(z.minLength(1), z.maxLength(32)) });
const numeric = (v: unknown) =>
  typeof v === 'number' ? v : typeof v === 'string' && /^\s*\d+(\.\d+)?\s*$/.test(v) ? Number(v) : NaN;
const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {}) as Record<string, unknown>;
/** Never echo an unrecognised field name from the model. */
const isEditable = (f: unknown): f is EditableField => typeof f === 'string' && (EDITABLE_FIELDS as readonly string[]).includes(f);
function outOfRange(field: string, si: number): string | null {
  if (inRange(field, si)) return null;
  if (BODY_FIELDS.includes(field)) return REASONS.body;
  const above = si > (fieldBounds(field)?.max ?? Infinity);
  if (BP_FIELDS.includes(field)) return above ? REASONS.bpAbove : REASONS.bpBelow;
  return above ? REASONS.labAbove : REASONS.labBelow;
}
function statedDay(date: unknown, now: Date): string | null {
  if (typeof date !== 'string' || !ISO_DATE.test(date)) return null;
  const day = resolveRecordedAt(date, { now: now.toISOString(), latestDay: latestDayOnEarth(now) });
  return typeof day === 'string' ? day : null;
}
function savedLatestDay(history: Record<string, unknown>, metric: string, today: string): string {
  const series = Object.prototype.hasOwnProperty.call(history, metric) ? history[metric] : null;
  if (!Array.isArray(series)) return '';
  return series.reduce<string>((max, p) => {
    const d = obj(p).date;
    return typeof d === 'string' && ISO_DATE.test(d) && d <= today && d > max && !isDraftPoint(p) ? d : max;
  }, '');
}

export function runRoadmap(guestInputs: unknown, rawInput: unknown, now = new Date()): RoadmapRun {
  const base = obj(guestInputs);
  const input = obj(rawInput);
  const history = obj(base.measurementHistory);
  const today = latestDayOnEarth(now);
  const rejected: RoadmapRun['rejected'] = [];
  const reject = (field: string, reason: string) => { rejected.push({ field, reason }); };
  const stated = new Map<EditableField, { si: number; date: string; system: UnitSystem }>();
  // Fields whose saved value must not be used for this run.
  const unusable = new Set<string>();
  // Latest day of an unusable stated value per field.
  const blocked = new Map<EditableField, string>();
  const block = (field: EditableField, day: string, reason: string) => {
    reject(field, reason);
    if (day > (blocked.get(field) ?? '')) blocked.set(field, day);
  };

  const items = Array.isArray(input.values) ? input.values : [];
  if (items.length > RUN_ROADMAP_MAX_VALUES) reject('values', REASONS.cap);
  // Values past the cap may be newest, so block their fields from falling back to older data.
  for (const raw of items.slice(RUN_ROADMAP_MAX_VALUES)) {
    const field = obj(raw).field;
    if (isEditable(field)) block(field, UNKNOWN_DAY, REASONS.cap);
  }
  for (const raw of items.slice(0, RUN_ROADMAP_MAX_VALUES)) {
    const item = obj(raw);
    const field = item.field;
    if (!isEditable(field)) { reject('unknown', REASONS.field); continue; }
    const date = item.date == null ? today : statedDay(item.date, now);
    if (!date) { block(field, UNKNOWN_DAY, REASONS.date); continue; }
    const metric = FIELD_TO_METRIC[field] as MetricType;
    // Check before validation so an older unusable value never blocks a newer saved value.
    if (date < savedLatestDay(history, metric, today)) { reject(field, REASONS.older); continue; }
    const parsed = measured.safeParse(item);
    if (!parsed.success) { block(field, date, REASONS.shape); continue; }
    const reported = reportedToCanonical(metric, parsed.data.value, parsed.data.unit);
    if (!reported) { block(field, date, REASONS.unit); continue; }
    if (askUnit(metric, reported)) { block(field, date, REASONS.unit); continue; }
    const outside = outOfRange(field, reported.valueSI);
    if (outside) { block(field, date, outside); continue; }
    const prior = stated.get(field);
    if (prior && prior.date > date) { reject(field, REASONS.later); continue; }
    if (prior) reject(field, REASONS.later);
    stated.set(field, { si: reported.valueSI, date, system: reported.system });
  }

  // An unusable value rules out even a usable one from the same day.
  for (const [field, day] of blocked) {
    const kept = stated.get(field);
    if (kept && kept.date > day) continue;
    if (stated.delete(field)) reject(field, REASONS.superseded);
    unusable.add(field);
  }

  // Never mix pressure readings across days or with saved values.
  // Keep the saved pair if every stated number is older.
  const bpRejected = rejected.filter(r => BP_FIELDS.includes(r.field));
  const [sys, dia] = [stated.get('systolicBp'), stated.get('diastolicBp')];
  const bpOutdated = !sys && !dia && bpRejected.length > 0 && bpRejected.every(r => r.reason === REASONS.older);
  if ((bpRejected.length > 0 || sys || dia) && !(sys && dia && sys.date === dia.date) && !bpOutdated) {
    for (const f of BP_FIELDS as EditableField[]) {
      if (stated.delete(f) || !bpRejected.some(r => r.field === f)) reject(f, REASONS.pair);
      unusable.add(f);
    }
  } else if (sys && dia && pressureInverted(sys.si, dia.si)) {
    for (const f of BP_FIELDS as EditableField[]) {
      stated.delete(f);
      reject(f, REASONS.pressureOrder);
      unusable.add(f);
    }
  }

  const overlay: Record<string, unknown> = {};
  for (const [field, { si }] of stated) overlay[field] = si;
  if (input.sex != null) {
    if (inRange('sex', input.sex)) overlay.sex = input.sex;
    else reject('sex', REASONS.range);
  }
  if (input.height != null) {
    const height = measured.safeParse(input.height);
    const cm = height.success ? reportedToCanonical('height', height.data.value, height.data.unit)?.valueSI : undefined;
    const outside = cm === undefined ? null : outOfRange('heightCm', cm);
    if (!height.success) reject('heightCm', REASONS.shape);
    else if (cm === undefined) reject('heightCm', REASONS.unit);
    // A mistyped height keeps the saved height so the plan can still run.
    else if (outside) reject('heightCm', outside);
    else overlay.heightCm = cm;
  } else if (input.heightCm != null) reject('heightCm', REASONS.shape);
  const applied = Object.keys(overlay);
  const birth: Record<string, unknown> = {};
  const schema = healthInputSchemaAt(now);
  const profile = birthInBounds(base, now);
  const ageDay = minorGateDate(now).toISOString().slice(0, 10);
  const ageYear = Number(ageDay.slice(0, 4));
  // A usable age wins. A refused age still allows a stated birth year.
  for (const field of ['age', 'birthYear'] as const) {
    if (input[field] == null) continue;
    // A saved known minor cannot be overridden by a stated age or birth year.
    if (isKnownMinor(profile.birthYear, profile.birthMonth, now)) { reject(field, REASONS.minor); continue; }
    const value = numeric(input[field]);
    const age = Math.floor(value);
    if (field === 'age' && !(value >= 0 && age <= ageYear - BIRTH_YEAR_MIN)) { reject(field, REASONS.range); continue; }
    const birthYear = field === 'age' ? ageYear - age : value;
    if (!Number.isInteger(birthYear) || !schema.shape.birthYear.safeParse(birthYear).success) { reject(field, REASONS.range); continue; }
    // January makes calculateAge match the stated age all year and keeps the minor gate at < 18.
    // Dropping birthMonth on a new birth year keeps the minor gate conservative.
    if (field === 'age') Object.assign(birth, { birthYear, birthMonth: 1 });
    else Object.assign(birth, { birthYear, birthMonth: birthYear === base.birthYear ? base.birthMonth : undefined });
    applied.push(field);
    break;
  }

  const payload: Record<string, unknown> = { ...base, ...overlay, ...birth };
  if (payload.birthMonth === undefined) delete payload.birthMonth;
  for (const f of unusable) delete payload[f];
  dropLimits(payload, [...stated.keys(), ...unusable]); // Saved limits would override stated values or restore rejected ones.
  const saved = sanitizeInputs({
    creatinine: payload.creatinine, birthYear: payload.birthYear, birthMonth: payload.birthMonth, sex: payload.sex,
  } as Partial<HealthInputs>, schema);
  // A stated age or sex can make saved creatinine usable. Never guess its day.
  const inUseDay = saved.creatinine !== undefined && saved.birthYear !== undefined && saved.sex !== undefined
    ? creatinineDayOf(saved.creatinine, base.measurementHistory) : undefined;
  // Even a refused newer creatinine can outdate the lab eGFR.
  const dayInUse = stated.get('creatinine')?.date ?? blocked.get('creatinine') ?? inUseDay;
  const creatinineDay = dayInUse !== undefined && dayInUse !== UNKNOWN_DAY && dayInUse > today ? today : dayInUse;
  if (creatinineDay !== undefined && !(creatinineDay <= String(base.labEgfrDate ?? ''))) {
    // Creatinine from a known minor yields no eGFR. Keep the lab result marked outdated.
    if (isKnownMinorOnDay(saved.birthYear, saved.birthMonth, creatinineDay)) {
      if (payload.labEgfrDate !== undefined) payload.labEgfrOutdated = true;
    } else {
      delete payload.labEgfr;
      delete payload.labEgfrDate;
      // Without a saved creatinine newer than the lab eGFR, the mark came from a high potassium, so it stays.
      const savedDays = Array.isArray(history.creatinine) ? history.creatinine.map((p) => String(obj(p).date ?? '')) : [];
      if (base.labEgfrDate !== undefined && savedDays.some((day) => day > String(base.labEgfrDate))) delete payload.labEgfrOutdated;
      // Drop the limit too, or buildChatContextJson restores labEgfr.
      dropLimits(payload, ['labEgfr']);
    }
  }
  if (unusable.size > 0 && base.measurementHistory !== undefined) {
    const gone = new Set([...unusable].map(f => FIELD_TO_METRIC[f]));
    payload.measurementHistory = Object.fromEntries(Object.entries(history).filter(([metric]) => !gone.has(metric)));
  }
  if (base.unitSystem !== 'si' && base.unitSystem !== 'conventional') {
    payload.unitSystem = stated.values().next().value?.system ?? 'si';
  }
  // Use age on the stated creatinine day for eGFR. Only a stated age uses the minor gate’s day.
  const statedReadings = Object.fromEntries([...stated].map(([field, point]) =>
    [FIELD_TO_METRIC[field], [{ date: point.date, value: point.si }]]));
  const contextJson = buildChatContextJson(payload, stated.get('creatinine')?.date,
    { now, statedReadings, ...(applied.includes('age') && { ageDay, statedAge: true }) });
  const plan = contextJson ? JSON.parse(contextJson) : null;
  if (!plan?.currentSuggestions && !plan?.profile?.knownMinor) return { contextJson: null, applied, rejected };
  // Without eGFR the standard protein target could silently drop a kidney adjustment.
  // Hidden eGFR in minors and stated creatinine from childhood do not count as lost eGFR.
  const statedAtMinor = stated.has('creatinine') && isKnownMinorOnDay(saved.birthYear, saved.birthMonth, stated.get('creatinine')!.date);
  const lostEgfr = plan.derivedValues?.eGFR === undefined && !plan.profile?.knownMinor && !statedAtMinor
    && (items.some(raw => obj(raw).field === 'creatinine')
      || JSON.parse(buildChatContextJson(base, undefined, { now }) ?? '{}').derivedValues?.eGFR !== undefined);
  if (!lostEgfr) return { contextJson, applied, rejected };
  plan.currentSuggestions = plan.currentSuggestions?.filter((s: { id?: string }) => s.id !== 'protein-target');
  if (plan.latestValues?.creatinine !== undefined && plan.profile?.age === undefined) reject('age', REASONS.proteinAge);
  else if (plan.latestValues?.creatinine !== undefined && plan.profile?.sex === undefined) reject('sex', REASONS.egfrSex);
  else reject('creatinine', REASONS.protein);
  return { contextJson: JSON.stringify(plan), applied, rejected };
}

const NOT_SAVED = 'The stated values are used for this answer only; nothing was saved.';
const NO_PLAN = 'No plan: the roadmap needs at least the user\'s height. Ask for it; do not assess the values yourself.';

export function roadmapResultText(run: RoadmapRun): string {
  return `{"applied":${JSON.stringify(run.applied)},"rejected":${JSON.stringify(run.rejected)},` +
    `"note":${JSON.stringify(run.contextJson ? NOT_SAVED : `${NOT_SAVED} ${NO_PLAN}`)},"roadmap":${run.contextJson ?? 'null'}}`;
}

/** Replay Messages API blocks unmodified, including thinking signatures. */
export interface ChatContentBlock { type: string; id?: string; name?: string; input?: unknown }
export interface ToolResultBlock { type: 'tool_result'; tool_use_id: string | undefined; content: string }
export interface ChatTurnMessage { role: 'user' | 'assistant'; content: string | ReadonlyArray<ChatContentBlock | ToolResultBlock> }
/** Usage signals must contain counts only, never user values. */
export interface RoadmapRoundCounts { applied: number; rejected: number }
export type ToolResultFor = (b: ChatContentBlock, blocks: readonly ChatContentBlock[]) => string | undefined;

const NOT_RUN = 'Not run: one run_roadmap per turn; use the first result.';
export const UNIT_SUSPECT = 'Not saved: this value looks like it may be in a different unit. Ask the user to confirm the value and its unit. If they confirm it as stated, tell them to enter it in their record themselves, and do not propose it again.';

function unitSuspect(b: ChatContentBlock): boolean {
  if (b.type !== 'tool_use' || b.name !== PROPOSE_FIELD_EDIT_TOOL.name) return false;
  // A suspect unit must never reach the client as a proposed edit, whatever its date.
  const edit = parseProposedEdit(b.name, { ...obj(b.input), date: null });
  if (edit?.kind !== 'field') return false;
  const metric = FIELD_TO_METRIC[edit.field] as MetricType;
  return askUnit(metric, { valueSI: toCanonicalValue(metric, edit.displayValue, edit.unitSystem), system: edit.unitSystem });
}

function askFirst(b: ChatContentBlock): string | null {
  if (unitSuspect(b)) return UNIT_SUSPECT;
  return b.type === 'tool_use' && b.name ? medicationAnswerMisfit(b.name, b.input) ?? medicationDoseAsk(b.name, b.input) : null;
}

function mergedRunInput(inputs: unknown[]): Record<string, unknown> {
  const merged: Record<string, unknown> = { values: [] };
  for (const raw of inputs) {
    const input = obj(raw);
    if (Array.isArray(input.values)) merged.values = (merged.values as unknown[]).concat(input.values);
    for (const f of ['sex', 'height', 'heightCm', 'age', 'birthYear']) if (merged[f] === undefined && input[f] != null) merged[f] = input[f];
  }
  return merged;
}

// All plan calls in a reply share one cap. A tool round must answer every tool_use in order.
export function roadmapToolResults(
  blocks: ChatContentBlock[],
  guestInputs: unknown,
  otherResult?: ToolResultFor,
  app = false,
  runsPlan = true,
): { results: ToolResultBlock[]; counts: RoadmapRoundCounts | null } | null {
  const uses = blocks.filter(b => b.type === 'tool_use');
  const runs = runsPlan ? uses.filter(b => b.name === RUN_ROADMAP_TOOL.name) : [];
  const unknownMedicine = (b: ChatContentBlock) => {
    if (b.name !== PROPOSE_MEDICATION_EDIT_TOOL.name) return false;
    const key = obj(b.input).medicationKey;
    return typeof key === 'string' && !MEDICATION_KEYS.some(k => k === key);
  };
  if (runs.length === 0 && !uses.some(b => askFirst(b) !== null || unknownMedicine(b))) return null;
  const run = runs.length > 0 ? runRoadmap(guestInputs, mergedRunInput(runs.map(b => b.input))) : null;
  const results = uses.map((b): ToolResultBlock => ({
    type: 'tool_result',
    tool_use_id: b.id,
    content: run && b === runs[0] ? roadmapResultText(run) : runs.includes(b) ? NOT_RUN
      : askFirst(b) ?? otherResult?.(b, blocks) ?? formToolStub(b, app),
  }));
  return { results, counts: run ? { applied: run.applied.length, rejected: run.rejected.length } : null };
}

// Website and iPhone chat must pass runsPlan=false.
// `refused` counts medication answers that did not fit the question.
export async function withRoadmapRound<R extends { contentBlocks: ChatContentBlock[] }>(
  messages: ChatTurnMessage[],
  send: (fields: { messages: ChatTurnMessage[]; tool_choice?: { type: 'none' } }) => Promise<R>,
  guestInputs: unknown,
  onRound?: (counts: RoadmapRoundCounts) => void,
  otherResult?: ToolResultFor,
  app = false,
  runsPlan = true,
): Promise<{ first: R; final: R; counts: RoadmapRoundCounts | null; proposedEdits: ProposedEdit[]; refused: number }> {
  const first = await send({ messages });
  const round = roadmapToolResults(first.contentBlocks, guestInputs, otherResult, app, runsPlan);
  if (!round) return { first, final: first, counts: null, proposedEdits: parseProposedEdits(first.contentBlocks), refused: 0 };
  // Report counts before the second call so a failure cannot lose them.
  if (round.counts) onRound?.(round.counts);
  const final = await send({
    messages: [...messages, { role: 'assistant', content: first.contentBlocks }, { role: 'user', content: round.results }],
    tool_choice: { type: 'none' },
  });
  const proposed = [...first.contentBlocks, ...final.contentBlocks].filter(b => !unitSuspect(b));
  const refused = first.contentBlocks.filter(b => b.type === 'tool_use' && !!b.name && medicationAnswerMisfit(b.name, b.input) !== null).length;
  return { first, final, counts: round.counts, proposedEdits: parseProposedEdits(proposed), refused };
}
