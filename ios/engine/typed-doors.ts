import { cellRange, isCellMetric, type CellUnit } from '../../packages/health-core/src/cell-unit';
import { onboardingSteps } from '../../packages/health-core/src/onboarding-steps';
import { commaQuestion, parseLocalisedNumber } from '../../packages/health-core/src/parseNumber';
import { pressureStillSaves } from '../../packages/health-core/src/pressure-box-wait';
import { cellUnitFor, systemFor } from '../../packages/health-core/src/record-display-units';
import { typedRangeWords } from '../../packages/health-core/src/record-rows';
import { acceptsTyped, mayStillFit } from '../../packages/health-core/src/typed-number';
import { typedFeetInches } from '../../packages/health-core/src/typed-profile';
import { fromCanonicalValue, rangeFault, toCanonicalValue } from '../../packages/health-core/src/units';
import { PRESSURE_ORDER, pressureInverted } from '../../packages/health-core/src/validation';
import type * as z from '../../packages/health-core/src/zod';
import { checkArgs, type Edit } from './contract';
import { ONBOARDING_ANSWER_ASK, TYPED_ENTRY_ASK } from './contract-typed';
import { readUnitChoices } from './unit-choices';

type Entry = z.infer<typeof TYPED_ENTRY_ASK>;
type Answer = z.infer<typeof ONBOARDING_ANSWER_ASK>;

function display(a: Entry | Extract<Answer, { box: unknown }>) {
  const file = { profile: { unitSystem: a.units, lpaUnit: a.lpaUnit } };
  return { file, choices: readUnitChoices(JSON.stringify(a.choices)) };
}

function field(text: string, metric: string, unit: CellUnit, editing: boolean) {
  const range = isCellMetric(metric) ? cellRange(metric, unit) : undefined;
  const value = parseLocalisedNumber(text, range);
  if (value === undefined) return { value, message: commaQuestion(text) };
  const fault = range && rangeFault(range, value);
  const waits = editing && range && mayStillFit(text, range.min, range.max);
  const message = fault && !waits && isCellMetric(metric) ? typedRangeWords(metric, unit)?.[fault] ?? null : null;
  return { value, message };
}

function entry(message: string | null, edit?: Edit) {
  return JSON.stringify({ message, canSave: !!edit, editJson: edit ? JSON.stringify(edit) : null });
}

export function typedEntryJson(ask: string): string {
  checkArgs('typedEntryJson', arguments);
  const a = TYPED_ENTRY_ASK.parse(JSON.parse(ask));
  if (a.kind === 'bloodPressure') return pressure(a);
  const metric = a.kind === 'labAdd' || a.kind === 'labAddName' || (a.kind === 'correct' && a.labUnit !== undefined) ? '' : a.metric;
  const { file, choices } = display(a);
  const unit = cellUnitFor(file, metric, choices);
  const { value, message } = field(a.text, metric, unit, a.editing);
  if (message || value === undefined || !acceptsTyped(a.text, 'value')) return entry(message);
  switch (a.kind) {
    case 'correct': return entry(null, { kind: a.kind, id: a.id, value });
    case 'labAdd': return entry(null, { kind: a.kind, series: a.series, value, day: a.day, unit: a.labUnit });
    case 'labAddName': {
      const unit = a.labUnit.trim();
      return unit ? entry(null, { kind: a.kind, name: a.name, value, unit, day: a.day }) : entry(null);
    }
    case 'add': return entry(null, { kind: a.kind, metric, value, day: a.day });
  }
}

function pressure(a: Extract<Entry, { kind: 'bloodPressure' }>) {
  const s = field(a.systolic, 'systolic_bp', 'si', false);
  const d = field(a.diastolic, 'diastolic_bp', 'si', false);
  const top = a.editing === 'systolic' && pressureStillSaves(a.systolic, cellRange('systolic_bp', 'si'), d.value, true);
  const bottom = a.editing === 'diastolic' && pressureStillSaves(a.diastolic, cellRange('diastolic_bp', 'si'), s.value, false);
  const message = (top ? null : s.message) ?? (bottom ? null : d.message);
  if (s.value === undefined || d.value === undefined || s.message || d.message ||
      !acceptsTyped(a.systolic, 'pressure') || !acceptsTyped(a.diastolic, 'pressure')) return entry(message);
  const old = a.replace?.original;
  const keep = (n: number, shown?: string | null, stored?: number | null) =>
    stored != null && shown && parseLocalisedNumber(shown) === n ? stored : n;
  const systolic = keep(s.value, old?.systolic, old?.systolicValue);
  const diastolic = keep(d.value, old?.diastolic, old?.diastolicValue);
  if (pressureInverted(s.value, d.value) || pressureInverted(systolic, diastolic)) return entry(top || bottom ? null : PRESSURE_ORDER);
  return entry(null, { kind: a.kind, systolic, diastolic, day: a.day, replace: !!a.replace, seenIds: a.replace?.pairIds ?? [] });
}

function answer(canContinue: boolean, edit?: Edit, message: string | null = null) {
  return JSON.stringify({ canContinue, message, editJson: edit ? JSON.stringify(edit) : null });
}

export function onboardingAnswerJson(ask: string): string {
  checkArgs('onboardingAnswerJson', arguments);
  const a = ONBOARDING_ANSWER_ASK.parse(JSON.parse(ask));
  if (a.step === 'sex') return answer(!!a.sex, a.sex && a.sex !== a.saved ? { kind: 'profile', sex: a.sex } : undefined);
  if (a.step === 'birth') {
    const { year, month } = a.birth;
    if (year === null || month === null) {
      const fault = a.saved.year === null ? null : onboardingSteps({
        rule: 'phone.birthFault', birthYear: a.saved.year, birthMonth: a.saved.month, today: a.today,
      });
      return answer(false, undefined, typeof fault === 'string' ? fault : null);
    }
    return answer(true, year === a.saved.year && month === a.saved.month ? undefined : { kind: 'profile', birthYear: year, birthMonth: month });
  }

  const read = ({ us, text, feet, inches }: typeof a.box) => {
    if (us && a.step === 'height') {
      return feet.length <= 1 && inches.length <= 2 ? typedFeetInches(feet, inches) : null;
    }
    return acceptsTyped(text, 'value') ? parseLocalisedNumber(text) : null;
  };
  const converted = a.switched?.converted;
  const mine = a.switched && converted && converted.us === a.box.us && converted.text === a.box.text &&
    converted.feet === a.box.feet && converted.inches === a.box.inches ? a.switched.typed : a.box;
  const n = read(mine);
  if (n == null) return answer(false, undefined, a.step === 'height' && a.box.us ? null : commaQuestion(a.box.text));
  if (!a.edited) return answer(true);
  if (typeof n === 'object') return answer(true, { kind: 'profile', heightFeet: n.feet, heightInches: n.inches });
  const from = mine.us ? 'conventional' : 'si';
  const { file, choices } = display(a);
  const to = systemFor(file, a.step, choices);
  const canonical = toCanonicalValue(a.step, n, from);
  const value = from === to ? n : fromCanonicalValue(a.step, canonical, to);
  if (a.step === 'height') return answer(true, { kind: 'profile', height: value });
  const halfStep = mine.us ? toCanonicalValue('weight', 0.5, 'conventional') : 0.05;
  if (a.recordWeight !== null && Math.abs(canonical - toCanonicalValue('weight', a.recordWeight, to)) < halfStep) return answer(true);
  return answer(true, { kind: 'add', metric: 'weight', value, day: a.day });
}
