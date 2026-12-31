import { describe, expect, it } from 'vitest';
import numbers from '../../packages/health-core/src/__fixtures__/typed-number-cases.json';
import values from '../../packages/health-core/src/__fixtures__/typed-value-cases.json';
import halves from '../../packages/health-core/src/__fixtures__/pressure-box-cases.json';
import pairs from '../../packages/health-core/src/__fixtures__/pressure-correction-cases.json';
import limits from '../../packages/health-core/src/__fixtures__/limit-values-cases.json';
import profile from '../../packages/health-core/src/__fixtures__/typed-profile-cases.json';
import steps from '../../packages/health-core/src/__fixtures__/onboarding-steps-cases.json';
import { answered } from './bundle.test-helpers';
import { LATER, nz, seen, webPair } from './blood-pressure.test-helpers';

const day = '2026-10-20';
const shown = { day, units: 'si', choices: {}, lpaUnit: 'nmol/L', epoch: 0 };
const entry = (fields: object) => answered('typedEntryJson', JSON.stringify({ ...shown, editing: false, ...fields }));
const pressure = (fields: object) => entry({ kind: 'bloodPressure', editing: null, ...fields });
const answer = (fields: object) => answered('onboardingAnswerJson', JSON.stringify(fields));
const save = (record: string, edit: string, choices = {}) =>
  answered('phoneEdit', record, edit, shown.epoch, shown.units, shown.lpaUnit, LATER, 'phone', JSON.stringify(choices));

describe('US-83 AC5 typedEntryJson', () => {
  it.each(values.cases)('$name', ({ text, metric, unit, expected, phone }) => {
    const { number, error } = phone ?? expected;
    const result = entry({ kind: 'add', metric, text, units: unit });
    expect(result).toEqual({ canSave: number !== null && !error, message: error,
      editJson: number === null || error ? null : JSON.stringify({ kind: 'add', metric, value: number, day }) });
  });

  it('replays the number widths and comma questions without a lab range', () => {
    for (const { text, accepts, reads, questions } of numbers.cases) {
      const result = entry({ kind: 'labAdd', text, series: 'ferritin', labUnit: 'µg/L' });
      expect(result.message).toBe(questions[0]);
      expect(result.canSave).toBe(accepts.value && reads[0] !== null);
      expect(JSON.parse(result.editJson)).toEqual(result.canSave
        ? { kind: 'labAdd', series: 'ferritin', unit: 'µg/L', value: reads[0], day } : null);
    }
  });

  it('US-83 AC5: a named test goes in the unit typed, trimmed, and waits for one', () => {
    const named = (name: string, labUnit: string, text = '85') => entry({ kind: 'labAddName', name, labUnit, text });
    expect(named('Zeta marker', ' zu/L ')).toEqual({ message: null, canSave: true, editJson: JSON.stringify({ kind: 'labAddName', name: 'Zeta marker', value: 85, unit: 'zu/L', day }) });
    expect(named('Zeta marker', '  ')).toEqual({ message: null, canSave: false, editJson: null });
    expect(named('Zeta marker', '', '1,234').message).toBe('Did you mean 1234 or 1.234?');
  });

  it('keeps the focused footer and Save in step on a partial value', () => {
    const field = { kind: 'add', metric: 'weight', text: '1' };
    expect(entry({ ...field, editing: true })).toMatchObject({ message: null, canSave: true });
    expect(entry(field)).toEqual({ message: 'Min 20 kg', canSave: false, editJson: null });
    expect(entry({ ...field, kind: 'correct', labUnit: 'g', id: 'other' }).editJson)
      .toBe(JSON.stringify({ kind: 'correct', id: 'other', value: 1 }));
  });

  it.each(limits.corrections)('corrects the exact row $id', ({ record, id, value, edit }) => {
    const result = entry({ kind: 'correct', id, metric: id, text: String(value) });
    expect(result.editJson).toBe(edit);
    expect(save(record, result.editJson).ok).toBe(true);
  });

  it.each(pairs.cases)('$name', ({ systolic, diastolic, opened, sent }) => {
    const pairIds = ['s', 'd'];
    const result = pressure({ systolic, diastolic, replace: opened ? { pairIds, original: opened } : undefined });
    expect(result.canSave).toBe(sent !== null);
    expect(JSON.parse(result.editJson)).toEqual(sent && { ...sent, kind: 'bloodPressure', day, replace: !!opened, seenIds: opened ? pairIds : [] });
  });

  it.each(halves.cases.filter(row => row.range))('$name', ({ text, other, top, stillSaves }) => {
    const second = String(other ?? '');
    const fields = { systolic: top ? text : second, diastolic: top ? second : text };
    const result = pressure({ ...fields, editing: top ? 'systolic' : 'diastolic' });
    const settled = pressure(fields);
    expect(result.canSave).toBe(settled.canSave);
    expect(result.message).toBe(stillSaves ? null : settled.message);
  });

  it('uses the exact pressure messages and checks both shown and stored order', () => {
    const message = 'The top number (systolic) must be higher than the bottom number (diastolic).';
    const fields = { systolic: '100', diastolic: '99' };
    expect(pressure({ ...fields, diastolic: '100' }).message).toBe(message);
    expect(pressure({ ...fields, replace: { pairIds: ['s', 'd'], original: {
      ...fields, systolicValue: 99, diastolicValue: 99,
    } } })).toEqual({ canSave: false, message, editJson: null });
    expect(pressure({ ...fields, systolic: '1' }).message).toBe('Min 60 mmHg');
    expect(pressure({ ...fields, diastolic: '151' }).message).toBe('Max 150 mmHg');
  });

  it('retains a rounded half, refuses a stale pair and keeps the original bytes on a repeat', () => {
    const file = webPair(128.4, 82);
    const record = JSON.stringify(file, null, 2);
    const original = { systolic: '128', diastolic: '82', systolicValue: 128.4, diastolicValue: 82 };
    const replace = { pairIds: seen(file), original };
    const correct = (diastolic: string) => pressure({ systolic: '128', diastolic, replace }).editJson;
    expect(save(record, correct('82')).record).toBe(record);
    const next = save(record, correct('80')).record;
    // Both numbers are saved again (US-03 AC13), and the untouched one keeps its exact value.
    const active = JSON.parse(next).measurements.filter((row: { status: string }) => row.status === 'active');
    expect(active.map((row: { metricType: string; value: number }) => [row.metricType, row.value]).sort()).toEqual([['diastolic_bp', 80], ['systolic_bp', 128.4]]);
    expect(save(next, correct('79'))).toMatchObject({ ok: false, reason: 'record-changed' });
  });

  it('keeps the frozen Lp(a) unit and refuses a stale epoch at write time', () => {
    const field = { kind: 'add', metric: 'lpa', text: '400' };
    const prepared = entry(field);
    expect(prepared.canSave).toBe(true);
    expect(entry({ ...field, lpaUnit: 'mg/dL' }).canSave).toBe(false);
    const file = nz();
    file.meta.eraseEpoch = 1;
    expect(save(JSON.stringify(file), prepared.editJson)).toMatchObject({ ok: false, reason: 'erased',
      message: 'Your record changed while this was open, so this was not saved. Close this and enter the value again.' });
  });

  it('uses the choice shown even after the current choice changes', () => {
    const choices = { weight: 'conventional' };
    const field = { kind: 'add', metric: 'weight', text: '320' };
    const prepared = entry({ ...field, choices });
    expect(entry(field).canSave).toBe(false);
    const next = save(JSON.stringify(nz()), prepared.editJson, choices);
    expect(JSON.parse(next.record).measurements[0].value).toBeCloseTo(145.15, 1);
  });
});

describe('US-83 AC5 onboarding', () => {
  it.each(profile.cases)('$name', ({ entry: { metric, ...box }, recordUnits, answer: expected }) => {
    const result = answer({ ...shown, step: metric, box, units: recordUnits, edited: true, recordWeight: null });
    const feet = expected.feetInches;
    expect(result.canContinue).toBe(expected.value !== null);
    expect(JSON.parse(result.editJson)).toEqual(expected.value === null ? null : feet
      ? { kind: 'profile', heightFeet: feet.feet, heightInches: feet.inches }
      : metric === 'height' ? { kind: 'profile', height: expected.saved } : { kind: 'add', metric, day, value: expected.saved });
  });

  it('keeps the typed number across a unit tap and skips repeats', () => {
    const box = { text: '154', us: true, feet: '', inches: '' };
    const typed = { ...box, text: '70.02', us: false };
    const field = { ...shown, step: 'weight', box, switched: { typed, converted: box }, edited: true, recordWeight: 70 };
    const repeat = { canContinue: true, message: null, editJson: null };
    expect(answer(field)).toEqual(repeat);
    expect(JSON.parse(answer({ ...field, recordWeight: null }).editJson).value).toBe(70.02);
    const changed = answer({ ...field, box: { ...box, text: '160' } });
    expect(JSON.parse(changed.editJson).value).toBeCloseTo(72.57, 1);
    expect(answer({ ...field, step: 'height', edited: false, box: typed })).toEqual(repeat);
    expect(answer({ step: 'sex', sex: 'female', saved: 'female' })).toEqual(repeat);
    const birth = { year: 1990, month: 4 };
    expect(answer({ step: 'birth', birth, saved: birth, today: LATER })).toEqual(repeat);
    expect(answer({ ...field, box: { ...box, text: '1,234' } }))
      .toEqual({ canContinue: false, message: 'Did you mean 1234 or 1.234?', editJson: null });
  });

  it('reads a repeat weight and a new one in the unit chosen for weight, not the record units', () => {
    const box = { text: '160', us: true, feet: '', inches: '' };
    const field = { ...shown, choices: { weight: 'conventional' }, step: 'weight', box, edited: true, recordWeight: 160.3 };
    expect(answer(field)).toEqual({ canContinue: true, message: null, editJson: null });
    expect(JSON.parse(answer({ ...field, recordWeight: 161 }).editJson).value).toBe(160);
    const metric = { ...box, text: '70', us: false };
    expect(JSON.parse(answer({ ...field, box: metric, recordWeight: null }).editJson).value).toBeCloseTo(154.32, 1);
  });

  it('saves a height retyped after a unit tap, and lets an impossible one go on to be refused in words', () => {
    const typed = { text: '180', us: false, feet: '', inches: '' };
    const converted = { text: '', us: true, feet: '5', inches: '11' };
    const field = { ...shown, step: 'height', switched: { typed, converted }, edited: true, recordWeight: null };
    expect(JSON.parse(answer({ ...field, box: converted }).editJson)).toEqual({ kind: 'profile', height: 180 });
    expect(JSON.parse(answer({ ...field, box: { ...converted, inches: '9' } }).editJson))
      .toEqual({ kind: 'profile', heightFeet: 5, heightInches: 9 });
    const wide = { ...converted, feet: '10', inches: '6' };
    const tall = answer({ ...field, box: wide, switched: { typed: { ...typed, text: '320' }, converted: wide } });
    expect(tall.canContinue).toBe(true);
    expect(save(JSON.stringify(nz()), tall.editJson)).toMatchObject({ ok: false, message: expect.stringMatching(/\w/) });
  });

  it('prepares changed profile answers and waits for a selection', () => {
    expect(answer({ step: 'sex', saved: null, sex: null })).toEqual({ message: null, canContinue: false, editJson: null });
    expect(JSON.parse(answer({ step: 'sex', saved: null, sex: 'male' }).editJson)).toEqual({ kind: 'profile', sex: 'male' });
    const birth = { year: 1990, month: 4 };
    expect(JSON.parse(answer({ step: 'birth', birth, saved: { ...birth, month: null }, today: LATER }).editJson))
      .toEqual({ kind: 'profile', birthYear: 1990, birthMonth: 4 });
  });

  it('replays the stored birth faults while a picker is incomplete', () => {
    for (const { ask, answer: message } of steps.cases.filter(row => row.ask.rule === 'phone.birthFault')) {
      const saved = { year: ask.birthYear, month: ask.birthMonth };
      expect(answer({ step: 'birth', birth: { year: null, month: null }, saved, today: ask.today }))
        .toEqual({ message, canContinue: false, editJson: null });
    }
  });

  it('resumes without Health, never goes back to it, and keeps the legacy answer unchanged', () => {
    const ask = { profile: { sex: true, birth: { year: 1990, month: null, today: LATER }, height: false },
      today: day, hasWeight: false, weightDay: null, healthAsked: false, onlyMissing: false, fromHealth: [] };
    const plan = (extra: object) => answered('onboardingPlanJson', JSON.stringify({ ...ask, ...extra }));
    expect(plan({ healthPage: false })).toMatchObject({ first: 'height', needsFlow: true, steps: [
      { step: 'health' }, { step: 'sex', previous: null, next: 'birth' }, { step: 'birth', previous: 'sex', next: 'height' },
      { step: 'height', previous: 'birth', next: 'weight' }, { step: 'weight', previous: 'height', next: null }, { step: 'review' },
    ] });
    expect(plan({ healthPage: false, profile: { ...ask.profile, height: true } })).toMatchObject({ first: 'weight', needsFlow: false });
    const old = plan({ profile: { ...ask.profile, birth: true } });
    expect(old.first).toBe('health');
    expect(old).not.toHaveProperty('needsFlow');
  });
});
