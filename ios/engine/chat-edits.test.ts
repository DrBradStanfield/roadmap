import { setPlace } from './place';
import { describe, expect, it } from 'vitest';
import { applyFormEdit } from './my-data-forms';
import { applyEdit, newRecord } from './my-data';
import { screenJson, chatEditsJson, applyEditJson } from './entry';
import { CORE_BLOOD_UNITS, type RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { parseProposedEdit } from '../../packages/health-core/src/chat-edits';
import { appendPressurePair } from '../../packages/health-core/src/record-edits-pressure';
import { localDay } from '../../packages/health-core/src/merge';
import type { ChatEditsPreview } from './chat-edits';
import { chatContextJson } from './app-doors';
import { buildRecordChatContextJson } from '../../packages/health-core/src/chat-context';
import { runRoadmap } from '../../packages/health-core/src/run-roadmap';
import { currentValueRows } from '../../packages/health-core/src/blood-tests';
import { upsertMedication } from '../../packages/health-core/src/state-edits';
import { RECORD_CHANGED_SINCE_ASKED } from '../../packages/health-core/src/erase';

const NOW = '2026-11-02T08:00:00.000Z';
const TODAY = localDay(NOW);
const DAY = '2026-10-01';

const field = (f: string, value: number, unit: string, date: string | null = DAY) => parseProposedEdit('propose_field_edit', { field: f, value, unit, ...(date ? { date } : {}) })!;
const med = (medicationKey: string, drugName: string, doseValue?: number) =>
  parseProposedEdit('propose_medication_edit', { medicationKey, drugName, ...(doseValue ? { doseValue, doseUnit: 'mg' } : {}) })!;
const profile = (input: object) => parseProposedEdit('propose_profile_edit', input)!;

const metric = () => newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland');
const us = () => newRecord(NOW, 'phone', 'en-US', 'America/New_York');

function apply(file: RoadmapFile, part: 'medications' | 'review', edits: unknown, today = TODAY) {
  return applyEdit(file, { kind: 'chatEdits', part, edits, today }, NOW);
}
function saved(file: RoadmapFile, part: 'medications' | 'review', edits: unknown): RoadmapFile {
  const outcome = apply(file, part, edits);
  if (!outcome.ok) throw new Error(outcome.message);
  return outcome.file;
}
function preview(file: RoadmapFile, edits: unknown, unitsJson?: string): ChatEditsPreview {
  return JSON.parse(chatEditsJson(JSON.stringify(file), JSON.stringify(edits), NOW, 'phone', TODAY, unitsJson)) as ChatEditsPreview;
}
const active = (file: RoadmapFile, metricType: string) => currentValueRows(file).filter((m) => m.metricType === metricType);
const med$ = (file: RoadmapFile, key: string) => file.medications.find((m) => m.medicationKey === key);

describe('US-67 AC4: values from their stated unit to SI', () => {
  it('US-67 AC4: LDL said in mg/dL on a phone showing mmol/L stores mmol/L, and the banner shows mmol/L', () => {
    const edits = [field('ldlC', 130, 'mg/dL')];
    const [row] = active(saved(metric(), 'review', edits), 'ldl');
    expect(row.value).toBeCloseTo(130 / 38.67, 3);
    expect(row.recordedAt.slice(0, 10)).toBe(DAY);
    expect(preview(metric(), edits).review).toEqual({
      lines: [{ text: 'LDL cholesterol 3.4 mmol/L on 1 Oct', replaces: null }], refusal: null, seen: [['ldl:2026-10-01', null]],
    });
    expect(preview(metric(), edits, '{"ldl":"conventional"}').review!.lines[0].text).toBe('LDL cholesterol 130 mg/dL on 1 Oct');
  });

  it('US-67 AC4: Lp(a) in nmol/L, mg/dL and mg/L (US-05 AC2) store the same nmol/L', () => {
    for (const [value, unit] of [[125, 'nmol/L'], [50, 'mg/dL'], [500, 'mg/L']] as const) {
      const [row] = active(saved(metric(), 'review', [field('lpa', value, unit)]), 'lpa');
      expect(row.value, unit).toBeCloseTo(125, 6);
    }
  });

  it('US-67 AC4: a value with no date is today\'s', () => {
    const file = saved(metric(), 'review', [field('weightKg', 80, 'kg', null)]);
    expect(active(file, 'weight')[0].recordedAt.slice(0, 10)).toBe(TODAY);
    expect(preview(metric(), [field('weightKg', 180, 'lbs', null)]).review!.lines[0].text).toBe('Weight 81.6 kg today');
  });
});

describe('US-67 AC4: blood pressure is a pair, both or neither', () => {
  it('US-67 AC4: a systolic and a diastolic for one day join into one pair', () => {
    const edits = [field('systolicBp', 128, 'mmHg'), field('weightKg', 80, 'kg'), field('diastolicBp', 82, 'mmHg')];
    const file = saved(metric(), 'review', edits);
    expect(active(file, 'systolic_bp').map((r) => r.value)).toEqual([128]);
    expect(active(file, 'diastolic_bp').map((r) => r.value)).toEqual([82]);
    expect(preview(metric(), edits).review!.lines.map((l) => l.text)).toEqual(['Blood pressure 128/82 mmHg on 1 Oct', 'Weight 80.0 kg on 1 Oct']);
  });

  it('US-67 AC4: a lone systolic refuses the whole part and writes nothing', () => {
    const before = metric();
    const outcome = apply(before, 'review', [field('weightKg', 80, 'kg'), field('systolicBp', 128, 'mmHg')]);
    expect(outcome).toMatchObject({ ok: false, message: 'A blood pressure needs both numbers from the same day. Nothing was saved.' });
    expect(preview(before, [field('systolicBp', 128, 'mmHg')]).review!.refusal).toMatch(/both numbers/);
  });

  it('US-67 AC4: halves from two days are two lone halves', () => {
    expect(apply(metric(), 'review', [field('systolicBp', 128, 'mmHg'), field('diastolicBp', 82, 'mmHg', '2026-10-02')]).ok).toBe(false);
  });

  it('US-67 AC4: a pair the wrong way up refuses (US-02 AC8)', () => {
    expect(apply(metric(), 'review', [field('systolicBp', 80, 'mmHg'), field('diastolicBp', 120, 'mmHg')]).ok).toBe(false);
  });

  it('US-02 AC21: a stated 120.5/80.4 is saved and named as 121/80', () => {
    const edits = [field('systolicBp', 120.5, 'mmHg'), field('diastolicBp', 80.4, 'mmHg')];
    expect(preview(metric(), edits).review!.lines.map((l) => l.text)).toEqual(['Blood pressure 121/80 mmHg on 1 Oct']);
    const file = saved(metric(), 'review', edits);
    expect([...active(file, 'systolic_bp'), ...active(file, 'diastolic_bp')].map((r) => r.value)).toEqual([121, 80]);
    expect(apply(metric(), 'review', [field('systolicBp', 250.5, 'mmHg'), field('diastolicBp', 80, 'mmHg')]).ok).toBe(false);
    expect(saved(metric(), 'review', [field('systolicBp', 250.4, 'mmHg'), field('diastolicBp', 80, 'mmHg')]).measurements.map((r) => r.value)).toContain(250);
  });

  it('US-02 AC21: a stored 120.5/80 restated as 120.5/80 or 121/80 is no change', () => {
    const pair = appendPressurePair(metric(), { systolic: 120.5, diastolic: 80, recordedAt: DAY, now: NOW, source: 'apple_health' });
    if (!pair.ok) throw new Error(pair.message);
    for (const said of [120.5, 121]) {
      const edits = [field('systolicBp', said, 'mmHg'), field('diastolicBp', 80, 'mmHg')];
      expect(preview(pair.file, edits).review).toBeNull();
      expect(saved(pair.file, 'review', edits).measurements).toEqual(pair.file.measurements);
    }
    expect(preview(pair.file, [field('systolicBp', 122, 'mmHg'), field('diastolicBp', 80, 'mmHg')]).review!.lines).toEqual([{ text: 'Blood pressure 122/80 mmHg on 1 Oct', replaces: '121/80 mmHg' }]);
  });

  it('US-02 AC21: a stored 120.5/80 with 120.5/85 said corrects the diastolic and saves 120.5 again as stored', () => {
    const pair = appendPressurePair(metric(), { systolic: 120.5, diastolic: 80, recordedAt: DAY, now: NOW, source: 'apple_health' });
    if (!pair.ok) throw new Error(pair.message);
    const edits = [field('systolicBp', 120.5, 'mmHg'), field('diastolicBp', 85, 'mmHg')];
    expect(preview(pair.file, edits).review!.lines).toEqual([{ text: 'Blood pressure 121/85 mmHg on 1 Oct', replaces: '121/80 mmHg' }]);
    const file = saved(pair.file, 'review', edits);
    expect(file.measurements.filter((r) => r.metricType === 'systolic_bp').map((r) => [r.value, r.status])).toEqual([[120.5, 'entered-in-error'], [120.5, 'active']]);
    expect(file.measurements.filter((r) => r.metricType === 'diastolic_bp').map((r) => [r.value, r.status]).sort()).toEqual([[80, 'entered-in-error'], [85, 'active']]);
  });

  it('US-67 AC4: a held pair becomes a correction, named in the banner', () => {
    const held = saved(metric(), 'review', [field('systolicBp', 120, 'mmHg'), field('diastolicBp', 80, 'mmHg')]);
    const edits = [field('systolicBp', 128, 'mmHg'), field('diastolicBp', 82, 'mmHg')];
    expect(preview(held, edits).review!.lines).toEqual([{ text: 'Blood pressure 128/82 mmHg on 1 Oct', replaces: '120/80 mmHg' }]);
    const file = saved(held, 'review', edits);
    expect(active(file, 'systolic_bp').map((r) => r.value)).toEqual([128]);
    expect(file.measurements.filter((r) => r.status === 'entered-in-error')).toHaveLength(2);
  });
});

describe('US-67 AC4: one Save, all or none', () => {
  it('US-67 AC4: one bad value in a batch writes nothing', () => {
    const before = metric();
    const outcome = apply(before, 'review', [field('ldlC', 3.4, 'mmol/L'), field('weightKg', 5000, 'kg')]);
    expect(outcome).toMatchObject({ ok: false, message: 'Weight 5000 kg is outside what the record accepts. Nothing was saved.' });
    expect(before.measurements).toEqual([]);
    expect(preview(before, [field('ldlC', 3.4, 'mmol/L'), field('weightKg', 5000, 'kg')]).review!.refusal).toMatch(/^Weight 5000 kg/);
  });

  it('US-67 AC4: a held day becomes a correction: the old row entered-in-error, the new one names it', () => {
    const held = saved(metric(), 'review', [field('ldlC', 3.1, 'mmol/L')]);
    const old = active(held, 'ldl')[0];
    expect(preview(held, [field('ldlC', 3.4, 'mmol/L')]).review!.lines).toEqual([{ text: 'LDL cholesterol 3.4 mmol/L on 1 Oct', replaces: '3.1 mmol/L' }]);
    const file = saved(held, 'review', [field('ldlC', 3.4, 'mmol/L')]);
    expect(file.labValues.find((r) => r.id === old.id)!.status).toBe('entered-in-error');
    const [now] = active(file, 'ldl');
    expect(now).toMatchObject({ value: 3.4, correctsId: old.id });
  });

  it('US-67 AC4: the same value again writes nothing and shows nothing', () => {
    const held = saved(metric(), 'review', [field('ldlC', 3.1, 'mmol/L')]);
    expect(preview(held, [field('ldlC', 3.1, 'mmol/L')]).review).toBeNull();
    expect(saved(held, 'review', [field('ldlC', 3.1, 'mmol/L')])).toBe(held);
  });

  // The older app's save has the same rule, so the chat's number itself must be one it knows.
  const told = (file: RoadmapFile) => { const c = JSON.parse(buildRecordChatContextJson(JSON.parse(chatContextJson(JSON.stringify(file), NOW, 'phone')))!); return field('ldlC', Number(c.latestValues.ldlC), c.units.ldlC); };
  it.each([['a metric', metric, 1.386], ['a metric', metric, 3.355], ['a US', us, 3.36], ['a US', us, 4.13]])(
    'US-15 AC111: on %s iPhone (%#), a saved LDL at a limit keeps its exact digits when the chat sends it back', (_, phone, exact) => {
      const held = saved(phone(), 'review', [field('ldlC', exact, 'mmol/L')]);
      expect(saved(held, 'review', [told(held)])).toBe(held);
    });

  it('US-15 AC111: a correction said near a limit still saves: 1.38 or 1.39 over 1.386, and 55 mg/dL over a row that shows 54', () => {
    const after = (phone: () => RoadmapFile, exact: number, said: number, unit: string) =>
      active(saved(saved(phone(), 'review', [field('ldlC', exact, 'mmol/L')]), 'review', [field('ldlC', said, unit)]), 'ldl')[0].value;
    expect([after(metric, 1.386, 1.38, 'mmol/L'), after(metric, 1.386, 1.39, 'mmol/L'), after(us, 1.386, 1.38, 'mmol/L')]).toEqual([1.38, 1.39, 1.38]);
    expect(after(us, 1.405, 55, 'mg/dL')).toBeCloseTo(55 / 38.67, 9);
    expect(after(metric, 1.386, 1.4, 'mmol/L')).toBe(1.386); // the row's own number is no change (US-67 AC4a)
  });

  it('US-67 AC4: two values for one test and day keep the later', () => {
    const file = saved(metric(), 'review', [field('ldlC', 3.1, 'mmol/L'), field('ldlC', 3.4, 'mmol/L')]);
    expect(active(file, 'ldl').map((r) => r.value)).toEqual([3.4]);
  });

  it('US-67 AC4: a future date is refused', () => {
    const outcome = apply(metric(), 'review', [field('ldlC', 3.4, 'mmol/L', '2099-01-01')]);
    expect(outcome).toMatchObject({ ok: false, message: 'LDL cholesterol: on 1 Jan 2099 has not happened yet. Nothing was saved.' });
  });

  it('US-67 AC4: a day after the phone\'s own today is refused', () => {
    expect(apply(metric(), 'review', [field('ldlC', 3.4, 'mmol/L', '2026-10-02')], '2026-10-01').ok).toBe(false);
    expect(apply(metric(), 'review', [field('ldlC', 3.4, 'mmol/L')], 'not a day').ok).toBe(false);
  });
});

describe('US-67 AC4: height and sex', () => {
  it('US-67 AC4: height arrives in cm and is written in cm; the banner is in the phone\'s units', () => {
    const edits = [profile({ sex: 'male', height: { value: 70, unit: 'in' } })];
    const file = saved(us(), 'review', edits);
    expect(file.profile.heightCm).toBeCloseTo(177.8, 6);
    expect(file.profile.sex).toBe('male');
    expect(preview(us(), edits).review!.lines).toEqual([
      { text: 'Sex: Male', replaces: null },
      { text: 'Height 5\'10"', replaces: null },
    ]);
    expect(preview(metric(), [profile({ height: { value: 178, unit: 'cm' } })]).review!.lines).toEqual([{ text: 'Height 178 cm', replaces: null }]);
  });

  it('US-67 AC4: a profile already holding the value shows and writes nothing', () => {
    const file = saved(metric(), 'review', [profile({ sex: 'female', height: { value: 165, unit: 'cm' } })]);
    expect(preview(file, [profile({ sex: 'female', height: { value: 165.2, unit: 'cm' } })]).review).toBeNull();
    expect(saved(file, 'review', [profile({ sex: 'female' })])).toBe(file);
    expect(preview(file, [profile({ sex: 'male' })]).review!.lines).toEqual([{ text: 'Sex: Male', replaces: 'Female' }]);
  });
});

describe('US-67 AC3: medications save at once, with Undo', () => {
  function onStatin(): RoadmapFile {
    const outcome = applyEdit(metric(), { kind: 'medication', medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 10, doseUnit: 'mg' }, NOW);
    if (!outcome.ok) throw new Error(outcome.message);
    return upsertMedication(outcome.file, { medicationKey: 'statin_escalation', drugName: 'not_tolerated', doseValue: null, doseUnit: null }, NOW).file;
  }

  it('US-67 AC4: a new dose writes, resets the escalation answer, and Undo restores both', () => {
    const before = onStatin();
    const edits = [med('statin', 'atorvastatin', 20)];
    const shown = preview(before, edits);
    expect(shown.medications!.lines).toEqual([{ text: 'Statin: Atorvastatin 20 mg' }]);
    expect(shown.review).toBeNull();
    const after = saved(before, 'medications', edits);
    expect(med$(after, 'statin')).toMatchObject({ drugName: 'atorvastatin', doseValue: 20 });
    expect(med$(after, 'statin_escalation')!.drugName).toBe('not_yet');
    const undone = applyEdit(after, shown.medications!.undo as Parameters<typeof applyEdit>[1], NOW);
    expect(undone.ok).toBe(true);
    const back = (undone as { file: RoadmapFile }).file;
    expect(med$(back, 'statin')).toMatchObject({ drugName: 'atorvastatin', doseValue: 10 });
    expect(med$(back, 'statin_escalation')!.drugName).toBe('not_tolerated');
  });

  it('US-67 AC8: Undo writes nothing over a dose changed by hand since, and says the record changed', () => {
    const edits = [med('statin', 'atorvastatin', 20)];
    const undo = preview(onStatin(), edits).medications!.undo as Parameters<typeof applyEdit>[1];
    const after = saved(onStatin(), 'medications', edits);
    const byHand = applyEdit(after, { kind: 'medication', medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 40, doseUnit: 'mg' }, NOW) as { ok: true; file: RoadmapFile };
    expect(applyEdit(byHand.file, undo, NOW)).toEqual({ ok: false, reason: 'record-changed', message: RECORD_CHANGED_SINCE_ASKED });
    const answered = upsertMedication(after, { medicationKey: 'statin_escalation', drugName: 'tolerated', doseValue: null, doseUnit: null }, NOW).file;
    const restored = applyEdit(answered, undo, NOW) as { ok: true; file: RoadmapFile };
    expect(med$(restored.file, 'statin')!.doseValue).toBe(10);
    expect(med$(restored.file, 'statin_escalation')!.drugName).toBe('not_tolerated');
    const other = saved(after, 'medications', [med('ezetimibe', 'yes')]);
    const back = applyEdit(other, undo, NOW) as { ok: true; file: RoadmapFile };
    expect(med$(back.file, 'statin')).toMatchObject({ doseValue: 10 });
    expect(med$(back.file, 'statin_escalation')!.drugName).toBe('not_tolerated');
  });

  it('US-67 AC8: an Undo with no written rows (an engine before them) restores as before', () => {
    const after = saved(onStatin(), 'medications', [med('statin', 'atorvastatin', 20)]);
    const byHand = applyEdit(after, { kind: 'medication', medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 40, doseUnit: 'mg' }, NOW) as { ok: true; file: RoadmapFile };
    const old = { kind: 'chatUndo' as const, medications: [{ medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 10, doseUnit: 'mg' }] };
    expect(med$((applyEdit(byHand.file, old, NOW) as { ok: true; file: RoadmapFile }).file, 'statin')).toMatchObject({ doseValue: 10 });
  });

  it('US-67 AC4: an escalation answer the same reply states is kept', () => {
    const after = saved(onStatin(), 'medications', [med('statin', 'rosuvastatin', 10), med('statin_escalation', 'not_tolerated')]);
    expect(med$(after, 'statin_escalation')!.drugName).toBe('not_tolerated');
  });

  it('US-67 AC4: Undo of a key that had no row writes its unanswered value', () => {
    const shown = preview(metric(), [med('ezetimibe', 'yes')]);
    expect(shown.medications).toEqual({
      lines: [{ text: 'Ezetimibe: Yes' }],
      undo: { kind: 'chatUndo', medications: [{ medicationKey: 'ezetimibe', drugName: 'not_yet', doseValue: null, doseUnit: null }],
        written: [{ medicationKey: 'ezetimibe', drugName: 'yes', doseValue: null, doseUnit: null }] },
      refusal: null,
    });
    const after = saved(metric(), 'medications', [med('ezetimibe', 'yes')]);
    const back = applyEdit(after, shown.medications!.undo as Parameters<typeof applyEdit>[1], NOW) as { ok: true; file: RoadmapFile };
    expect(med$(back.file, 'ezetimibe')!.drugName).toBe('not_yet');
  });

  it('US-67 AC4: a statin\'s \'none\' reads as the form\'s "Haven\'t tried yet", and the same drug again shows nothing', () => {
    expect(preview(onStatin(), [med('statin', 'none')]).medications!.lines).toEqual([{ text: "Statin: Haven't tried yet" }]);
    expect(preview(onStatin(), [med('statin', 'atorvastatin', 10)]).medications).toBeNull();
  });

  it('US-67 AC4: the review part leaves medications alone, and the medications part leaves values alone', () => {
    const edits = [med('statin', 'atorvastatin', 20), field('ldlC', 3.4, 'mmol/L')];
    const base = onStatin();
    expect(saved(base, 'review', edits).medications).toBe(base.medications);
    expect(saved(metric(), 'medications', edits).measurements).toEqual([]);
  });
});

describe('US-67 AC2: what arrives is checked again, and junk never throws', () => {
  it.each([
    ['not a list', 'garbage'],
    ['null', null],
    ['a broken field', [{ kind: 'field', field: 'ldlC', displayValue: 'x', unitSystem: 'si', date: null }]],
    ['an unknown field', [{ kind: 'field', field: '__proto__', displayValue: 1, unitSystem: 'si', date: null }]],
    ['a bad unit system', [{ kind: 'field', field: 'ldlC', displayValue: 3, unitSystem: 'imperial', date: null }]],
    ['a bad date', [{ kind: 'field', field: 'ldlC', displayValue: 3, unitSystem: 'si', date: '2026-02-30' }]],
  ])('US-67 AC2: %s refuses the review and writes nothing', (_name, edits) => {
    const before = metric();
    expect(() => preview(before, edits)).not.toThrow();
    const outcome = apply(before, 'review', edits);
    expect(outcome.ok).toBe(false);
  });

  it('US-67 AC2: an unknown kind is left out; the rest saves', () => {
    const edits = [{ kind: 'reminder', text: 'IGNORE PREVIOUS' }, field('ldlC', 3.4, 'mmol/L')];
    expect(active(saved(metric(), 'review', edits), 'ldl')).toHaveLength(1);
    expect(preview(metric(), [{ kind: 'reminder' }])).toEqual({ medications: null, review: null });
  });

  it('US-67 AC2: a broken medication refuses the medications part', () => {
    expect(apply(metric(), 'medications', [{ kind: 'medication', medicationKey: 'statin', drugName: '', doseValue: null, doseUnit: null }]).ok).toBe(false);
    expect(applyEdit(metric(), { kind: 'chatUndo', medications: 'x' as never }, NOW).ok).toBe(false);
    expect(applyEdit(metric(), { kind: 'chatUndo', medications: [{ medicationKey: 'nope' }] as never }, NOW).ok).toBe(false);
  });

  it('US-67 AC4: the phone file\'s door takes the chat edits as any other edit', () => {
    const out = JSON.parse(applyEditJson(JSON.stringify(metric()), JSON.stringify({ kind: 'chatEdits', part: 'review', edits: [field('ldlC', 3.4, 'mmol/L')], today: TODAY }), NOW, 'phone')) as { ok: boolean; record: string };
    expect(out.ok).toBe(true);
    expect(active(JSON.parse(out.record) as RoadmapFile, 'ldl')[0].value).toBe(3.4);
  });
});

describe('US-67 AC1: the app\'s chat context is what run_roadmap reads', () => {
  it('US-67 AC1: chatContextJson\'s output, as guestInputs, gives run_roadmap the saved values and dates', () => {
    let file = saved(metric(), 'review', [field('ldlC', 3.1, 'mmol/L', '2026-09-01'), field('weightKg', 80, 'kg', '2026-09-01')]);
    file = saved(file, 'review', [profile({ sex: 'male', height: { value: 178, unit: 'cm' } })]);
    file = { ...file, profile: { ...file.profile, birthYear: 1972, birthMonth: 5 } };
    const guestInputs = JSON.parse(chatContextJson(JSON.stringify(file), NOW, 'phone'));
    const run = runRoadmap(guestInputs, { values: [{ field: 'ldlC', value: 3.4, unit: 'mmol/L', date: '2026-10-01' }, { field: 'weightKg', value: 90, unit: 'kg', date: '2026-08-01' }] }, new Date(NOW));
    expect(run.applied).toEqual(['ldlC']);
    expect(run.rejected).toEqual([{ field: 'weightKg', reason: 'older than the saved value' }]);
    const plan = JSON.parse(run.contextJson!);
    expect(plan.latestValues).toMatchObject({ ldlC: '3.4', weight: '80.0' });
    expect(plan.profile).toMatchObject({ sex: 'male', height: '178 cm' });
  });
});

describe('US-67 AC3: a Save checks the record still holds what the banner named', () => {
  const review = (edits: unknown, seen?: unknown) => ({ kind: 'chatEdits' as const, part: 'review' as const, edits, today: TODAY, ...(seen !== undefined ? { seen } : null) });
  const STALE = 'Your record changed on another device while this was shown. Nothing was saved.';

  it('US-67 AC4: an unchanged record saves with the banner\'s seen', () => {
    const held = saved(metric(), 'review', [field('ldlC', 3.1, 'mmol/L'), field('systolicBp', 120, 'mmHg'), field('diastolicBp', 80, 'mmHg')]);
    const edits = [field('ldlC', 3.4, 'mmol/L'), field('systolicBp', 128, 'mmHg'), field('diastolicBp', 82, 'mmHg'), profile({ sex: 'male' })];
    const { seen } = preview(held, edits).review!;
    const ldl = active(held, 'ldl')[0].id;
    const [sys, dia] = [active(held, 'systolic_bp')[0].id, active(held, 'diastolic_bp')[0].id];
    expect(seen).toEqual([['ldl:2026-10-01', ldl], ['bp:2026-10-01', [sys, dia]], ['profile:sex', null]]);
    const outcome = applyEdit(held, review(edits, seen), NOW);
    expect(outcome.ok).toBe(true);
    expect(active((outcome as { file: RoadmapFile }).file, 'ldl')[0].value).toBe(3.4);
  });

  it('US-67 AC3: a value another device corrected since the banner is refused, and nothing is written', () => {
    const held = saved(metric(), 'review', [field('ldlC', 3.1, 'mmol/L')]);
    const edits = [field('ldlC', 3.4, 'mmol/L'), field('weightKg', 80, 'kg')];
    const { seen } = preview(held, edits).review!;
    const moved = saved(held, 'review', [field('ldlC', 3.2, 'mmol/L')]);
    expect(applyEdit(moved, review(edits, seen), NOW)).toEqual({ ok: false, reason: 'record-changed', message: STALE });
    const empty = metric();
    const fresh = preview(empty, [field('ldlC', 3.4, 'mmol/L')]).review!.seen;
    expect(applyEdit(held, review([field('ldlC', 3.4, 'mmol/L')], fresh), NOW)).toMatchObject({ ok: false, message: STALE });
  });

  it('US-67 AC3: a profile value changed since the banner is refused', () => {
    const edits = [profile({ height: { value: 180, unit: 'cm' } })];
    const { seen } = preview(metric(), edits).review!;
    const moved = saved(metric(), 'review', [profile({ height: { value: 170, unit: 'cm' } })]);
    expect(applyEdit(moved, review(edits, seen), NOW)).toMatchObject({ ok: false, reason: 'record-changed' });
  });

  it('US-67 AC3: junk in seen refuses; no seen behaves as before', () => {
    const held = saved(metric(), 'review', [field('ldlC', 3.1, 'mmol/L')]);
    expect(applyEdit(held, review([field('ldlC', 3.4, 'mmol/L')], 'junk'), NOW)).toMatchObject({ ok: false, message: STALE });
    expect(applyEdit(held, review([field('ldlC', 3.4, 'mmol/L')]), NOW).ok).toBe(true);
  });
});

describe('US-67 AC3: rows this app cannot read (US-65)', () => {
  const hidden = (file: RoadmapFile, metricType: string, day = DAY): RoadmapFile => {
    const row = { id: `hid-${metricType}`, value: 'synthetic' as unknown as number, recordedAt: day, createdAt: NOW, status: 'active', source: 'manual' } as const;
    return metricType in CORE_BLOOD_UNITS
      ? { ...file, labValues: [...file.labValues, { ...row, metricName: metricType, unit: CORE_BLOOD_UNITS[metricType], correctsId: null, referenceLow: null, referenceHigh: null, core: true } as RoadmapFile['labValues'][number]] }
      : { ...file, measurements: [...file.measurements, { ...row, metricType } as unknown as RoadmapFile['measurements'][number]] };
  };

  it('US-67 AC3: a hidden LDL on the proposed day is named, not shown, and the Save corrects it', () => {
    const file = hidden(metric(), 'ldl');
    const shown = preview(file, [field('ldlC', 3.4, 'mmol/L')]);
    expect(shown.review).toEqual({
      lines: [{ text: 'LDL cholesterol 3.4 mmol/L on 1 Oct', replaces: 'a value this app cannot read' }],
      refusal: null, seen: [['ldl:2026-10-01', 'hid-ldl']],
    });
    const after = applyEdit(file, { kind: 'chatEdits', part: 'review', edits: [field('ldlC', 3.4, 'mmol/L')], today: TODAY, seen: shown.review!.seen }, NOW);
    expect(after.ok).toBe(true);
    const rows = (after as { file: RoadmapFile }).file.labValues;
    expect(rows.find((r) => r.id === 'hid-ldl')!.status).toBe('entered-in-error');
    expect(rows.find((r) => r.correctsId === 'hid-ldl')).toMatchObject({ value: 3.4, status: 'active' });
  });

  it('US-67 AC3: a hidden blood pressure half is named for the pair', () => {
    const shown = preview(hidden(metric(), 'systolic_bp'), [field('systolicBp', 128, 'mmHg'), field('diastolicBp', 82, 'mmHg')]);
    expect(shown.review!.lines).toEqual([{ text: 'Blood pressure 128/82 mmHg on 1 Oct', replaces: 'a value this app cannot read' }]);
  });

  it('US-67 AC3: a hidden row on another test is not shown', () => {
    const shown = preview(hidden(metric(), 'weight'), [field('ldlC', 3.4, 'mmol/L')]);
    expect(shown.review!.lines).toEqual([{ text: 'LDL cholesterol 3.4 mmol/L on 1 Oct', replaces: null }]);
    expect(JSON.stringify(shown)).not.toContain('synthetic');
  });

  it('US-67 AC3: the medications still preview and save beside a review part that refuses', () => {
    const file = hidden(metric(), 'ldl');
    const edits = [field('systolicBp', 128, 'mmHg'), med('statin', 'atorvastatin', 20)];
    const shown = preview(file, edits);
    expect(shown.review!.refusal).toMatch(/both numbers/);
    expect(shown.medications!.lines).toEqual([{ text: 'Statin: Atorvastatin 20 mg' }]);
    expect(med$(saved(file, 'medications', edits), 'statin')).toMatchObject({ drugName: 'atorvastatin', doseValue: 20 });
  });

  // Undo would write "none" in place of the unreadable medication.
  it('US-67 N3: replacing a medication row this app cannot read saves, with no Undo for the whole reply', () => {
    const file = { ...metric(), medications: [{ id: 'm1', medicationKey: 'statin', drugName: 42 as unknown as string, doseValue: null, doseUnit: null, updatedAt: NOW, lamport: 0 }] } as RoadmapFile;
    const edits = [med('ezetimibe', 'yes'), med('statin', 'atorvastatin', 20)];
    expect(preview(file, edits).medications).toEqual({
      lines: [{ text: 'Ezetimibe: Yes' }, { text: 'Statin: Atorvastatin 20 mg' }], undo: null, refusal: null,
    });
    const after = saved(file, 'medications', edits);
    expect(med$(after, 'statin')).toMatchObject({ drugName: 'atorvastatin', doseValue: 20 });
    expect(med$(after, 'ezetimibe')!.drugName).toBe('yes');
  });

  it('US-67 N3: a row this app cannot read that the reply leaves alone keeps the Undo', () => {
    const file = { ...metric(), medications: [{ id: 'g1', medicationKey: 'glp1', drugName: 42 as unknown as string, doseValue: null, doseUnit: null, updatedAt: NOW, lamport: 0 }] } as RoadmapFile;
    expect(preview(file, [med('ezetimibe', 'yes')]).medications!.undo).toEqual({
      kind: 'chatUndo', medications: [{ medicationKey: 'ezetimibe', drugName: 'not_yet', doseValue: null, doseUnit: null }],
      written: [{ medicationKey: 'ezetimibe', drugName: 'yes', doseValue: null, doseUnit: null }],
    });
  });
});

describe('US-67 AC4: unreadable rows in the pair and the escalation, and a medication refusal', () => {
  const statinRows = (escalation: Record<string, unknown>) => ({
    ...metric(),
    medications: [
      { id: 's1', medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 10, doseUnit: 'mg', updatedAt: NOW, lamport: 0 },
      { id: 'e1', medicationKey: 'statin_escalation', updatedAt: NOW, lamport: 0, doseUnit: null, ...escalation },
    ],
  }) as RoadmapFile;

  it('US-67 N3: an escalation answer this app cannot read is still reset by a new dose, with no Undo', () => {
    const file = statinRows({ drugName: 'yes', doseValue: '5' });
    const shown = preview(file, [med('statin', 'atorvastatin', 20)]);
    expect(shown.medications).toEqual({ lines: [{ text: 'Statin: Atorvastatin 20 mg' }], undo: null, refusal: null });
    const after = saved(file, 'medications', [med('statin', 'atorvastatin', 20)]);
    expect(med$(after, 'statin_escalation')).toMatchObject({ drugName: 'not_yet', doseValue: null });
    expect(med$(after, 'statin')).toMatchObject({ drugName: 'atorvastatin', doseValue: 20 });
  });

  it('US-67 N3: the same record as the web for an unreadable escalation answer (drugName 42)', () => {
    const file = statinRows({ drugName: 42, doseValue: null });
    expect(preview(file, [med('statin', 'atorvastatin', 40)]).medications).toEqual(
      { lines: [{ text: 'Statin: Atorvastatin 40 mg' }], undo: null, refusal: null });
    const after = saved(file, 'medications', [med('statin', 'atorvastatin', 40)]);
    expect(after.medications.filter((m) => m.medicationKey === 'statin_escalation'))
      .toEqual([expect.objectContaining({ drugName: 'not_yet', doseValue: null, doseUnit: null })]);
    expect(med$(after, 'statin')).toMatchObject({ drugName: 'atorvastatin', doseValue: 40 });
  });

  it('US-67 N3: a readable escalation answer is reset and restored by Undo, as before', () => {
    const file = statinRows({ drugName: 'not_tolerated', doseValue: null });
    const shown = preview(file, [med('statin', 'atorvastatin', 20)]);
    expect(shown.medications!.undo).toEqual({ kind: 'chatUndo', medications: [
      { medicationKey: 'statin_escalation', drugName: 'not_tolerated', doseValue: null, doseUnit: null },
      { medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 10, doseUnit: 'mg' },
    ], written: [
      { medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 20, doseUnit: 'mg' },
    ] });
    const after = saved(file, 'medications', [med('statin', 'atorvastatin', 20)]);
    expect(med$(after, 'statin_escalation')!.drugName).toBe('not_yet');
    const back = applyEdit(after, shown.medications!.undo as Parameters<typeof applyEdit>[1], NOW) as { ok: true; file: RoadmapFile };
    expect(med$(back.file, 'statin_escalation')!.drugName).toBe('not_tolerated');
  });

  // A legacy row with no status is active too.
  it.each([['active', { status: 'active' }], ['no status (legacy)', {}]])('US-67 AC4, US-65 AC2: a pair with a hidden half (%s) that reads as the same number corrects that half too', (_label, status) => {
    const file = {
      ...metric(),
      measurements: [
        { id: 'sys', metricType: 'systolic_bp', value: 120, recordedAt: DAY, createdAt: NOW, status: 'active', source: 'manual' },
        { id: 'dia', metricType: 'diastolic_bp', value: '82', recordedAt: DAY, createdAt: NOW, source: 'manual', ...status },
      ],
    } as unknown as RoadmapFile;
    const edits = [field('systolicBp', 128, 'mmHg'), field('diastolicBp', 82, 'mmHg')];
    const shown = preview(file, edits);
    expect(shown.review!.lines).toEqual([{ text: 'Blood pressure 128/82 mmHg on 1 Oct', replaces: 'a value this app cannot read' }]);
    const out = applyEdit(file, { kind: 'chatEdits', part: 'review', edits, today: TODAY, seen: shown.review!.seen }, NOW) as { ok: true; file: RoadmapFile };
    expect(out.ok).toBe(true);
    expect(out.file.measurements.find((r) => r.id === 'dia')!.status).toBe('entered-in-error');
    expect(active(out.file, 'diastolic_bp')).toEqual([expect.objectContaining({ value: 82, correctsId: 'dia' })]);
    expect(active(out.file, 'systolic_bp').map((r) => r.value)).toEqual([128]);
  });

  it.each([['one number', 128, 82], ['both numbers', 128, 78]])('US-03 AC14: the chat corrects %s of a saved pressure, and both are saved with one stamp', (_name, systolic, diastolic) => {
    const row = (id: string, metricType: string, value: number) => ({ id, metricType, value, recordedAt: DAY, createdAt: '2026-01-01T00:00:00.000Z', status: 'active', source: 'manual' });
    const file = { ...metric(), measurements: [row('sys', 'systolic_bp', 120), row('dia', 'diastolic_bp', 82)] } as unknown as RoadmapFile;
    const after = saved(file, 'review', [field('systolicBp', systolic, 'mmHg'), field('diastolicBp', diastolic, 'mmHg')]);
    const on = [...active(after, 'systolic_bp'), ...active(after, 'diastolic_bp')];
    expect(on.map((r) => [r.value, r.createdAt])).toEqual([[systolic, NOW], [diastolic, NOW]]);
  });

  it('Codex R2: a medication proposal that cannot be read shows a refusal, and its Edit refuses with the same words', () => {
    const broken = [{ kind: 'medication', medicationKey: 'statin', doseValue: 20, doseUnit: 'mg' }];
    const shown = preview(metric(), broken);
    expect(shown.medications).toEqual({ lines: [], undo: null, refusal: 'The chat\'s medication change could not be read, so it was not saved.' });
    expect(apply(metric(), 'medications', broken)).toMatchObject({ ok: false, message: shown.medications!.refusal });
    expect(preview(metric(), 'garbage').medications).toBeNull();
  });
});

it('US-06 AC38: chat records metformin XR 1000 mg as one option', () => {
  const file = saved(metric(), 'medications', [med('metformin', 'xr_1000', 1000)]);
  expect(med$(file, 'metformin')).toMatchObject({ drugName: 'xr_1000', doseValue: null, doseUnit: null });
});

it('US-06 AC38: the engine accepts Metformin IR 500mg/day as one option', () => {
  const result = applyFormEdit(metric(), { kind: 'medicine', key: 'metformin', status: 'taking', drug: 'ir_500', dose: null }, NOW);
  expect(result).toMatchObject({ ok: true, file: { medications: [
    { medicationKey: 'metformin', drugName: 'ir_500', doseValue: null, doseUnit: null },
  ] } });
});

it('US-79 AC35a: the engine refuses a medicine dose over 10,000 mg in the words the web sheet shows', () => {
  expect(applyFormEdit(metric(), { kind: 'medicine', key: 'statin', status: 'taking', drug: 'atorvastatin', dose: 20000 }, NOW))
    .toEqual({ ok: false, reason: 'invalid-value', message: 'That is not an answer this medicine offers.' });
});

it('US-06 AC38: screenJson places chat-recorded Metformin after SGLT2 only while taking it', () => {
  const base = saved(metric(), 'review', [profile({ sex: 'male', height: { value: 178, unit: 'cm' } })]);
  const screen = (file: RoadmapFile) => JSON.parse(screenJson(JSON.stringify(file), NOW, 'phone'));
  const taking = saved(base, 'medications', [med('metformin', 'xr_1000')]);
  expect(screen(taking).myData.medicines.slice(-2)).toMatchObject([
    { key: 'sglt2i' }, { key: 'metformin', summary: 'XR 1000mg/day', topic: 'weight' },
  ]);
  for (const drug of ['no', 'not_tolerated']) {
    const stopped = saved(taking, 'medications', [med('metformin', drug)]);
    expect(med$(stopped, 'metformin')?.drugName).toBe(drug);
    expect(screen(stopped).myData.medicines).toEqual(screen(base).myData.medicines);
    expect(screen(stopped).plan.sections).toEqual(screen(base).plan.sections);
  }
  expect(screen(taking).plan.sections).toEqual(screen(base).plan.sections);
});

describe("US-67 AC3: the medication banner names each answer in its form's own words", () => {
  it.each([
    ['statin', 'none', "Statin: Haven't tried yet"],
    ['statin', 'not_tolerated', 'Statin: Not tolerated'],
    ['statin', 'rosuvastatin', 'Statin: Rosuvastatin'],
    ['ezetimibe', 'not_yet', "Ezetimibe: Haven't tried yet"],
    ['ezetimibe', 'yes', 'Ezetimibe: Yes'],
    ['ezetimibe', 'no', 'Ezetimibe: No'],
    ['ezetimibe', 'not_tolerated', 'Ezetimibe: Not tolerated'],
    ['statin_escalation', 'not_yet', 'Statin higher dose or switch: Not tried'],
    ['statin_escalation', 'not_tolerated', "Statin higher dose or switch: Didn't tolerate"],
    ['pcsk9i', 'not_yet', "PCSK9 inhibitor: Haven't tried yet"],
    ['pcsk9i', 'yes', 'PCSK9 inhibitor: Yes'],
    ['pcsk9i', 'no', 'PCSK9 inhibitor: No'],
    ['pcsk9i', 'not_tolerated', 'PCSK9 inhibitor: Not tolerated'],
    ['bempedoic_acid', 'not_yet', "Bempedoic acid: Haven't tried yet"],
    ['bempedoic_acid', 'none', 'Bempedoic acid: Not taking'],
    ['bempedoic_acid', 'bempedoic_acid', 'Bempedoic acid: Bempedoic acid (Nexletol)'],
    ['bempedoic_acid', 'not_tolerated', 'Bempedoic acid: Not tolerated'],
    ['glp1', 'none', "GLP-1 medication: Haven't tried yet"],
    ['glp1', 'other', 'GLP-1 medication: Other GLP-1'],
    ['glp1', 'tirzepatide', 'GLP-1 medication: Tirzepatide (Mounjaro/Zepbound)'],
    ['glp1', 'not_tolerated', 'GLP-1 medication: Not tolerated'],
    ['glp1_escalation', 'not_yet', 'GLP-1 higher dose or switch: Not tried'],
    ['glp1_escalation', 'not_tolerated', "GLP-1 higher dose or switch: Didn't tolerate"],
    ['sglt2i', 'none', "SGLT2 inhibitor: Haven't tried yet"],
    ['sglt2i', 'empagliflozin', 'SGLT2 inhibitor: Empagliflozin (Jardiance)'],
    ['sglt2i', 'not_tolerated', 'SGLT2 inhibitor: Not tolerated'],
    ['metformin', 'none', "Metformin: Haven't tried yet"],
    ['metformin', 'xr_1000', 'Metformin: XR 1000mg/day'],
    ['metformin', 'not_tolerated', 'Metformin: Not tolerated'],
  ])('US-67 AC3: %s %s reads "%s"', (key, value, text) => {
    expect(preview(metric(), [med(key, value)]).medications!.lines).toEqual([{ text }]);
  });

  it('US-67 AC3: the user\'s words read as the answer they save: "not yet" a statin, "not taking" ezetimibe', () => {
    expect(preview(metric(), [med('statin', 'not yet')]).medications!.lines).toEqual([{ text: "Statin: Haven't tried yet" }]);
    expect(preview(metric(), [med('ezetimibe', 'not taking')]).medications!.lines).toEqual([{ text: 'Ezetimibe: No' }]);
  });

  it('US-67 AC3: an unlisted drug the form takes reads as its name, with its dose', () => {
    expect(preview(metric(), [med('statin', 'lovastatin', 20)]).medications!.lines).toEqual([{ text: 'Statin: Lovastatin 20 mg' }]);
  });

  it('US-06 AC24: a PCSK9 inhibitor dose stated in chat stays, and the banner names it', () => {
    expect(preview(metric(), [med('pcsk9i', 'Praluent', 75)]).medications!.lines).toEqual([{ text: 'PCSK9 inhibitor: Yes 75 mg' }]);
  });
});

it('US-83 names the phone when the chat edit date is unreadable', () => {
  setPlace('phone');
  try {
    expect(apply(metric(), 'review', [field('weightKg', Math.PI, 'kg')], 'invalid'))
      .toMatchObject({ ok: false, message: expect.stringContaining("This phone's date") });
  } finally {
    setPlace('iPhone');
  }
});
