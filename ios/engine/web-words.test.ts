// The iPhone engine answers with the web's words where the two clients said different things
// (Brad's ruling 2026-12-04): what each door answers, for the app to show as it is.
import { describe, expect, it } from 'vitest';
import { applyEdit, newRecord } from './my-data';
import { myData } from '../../packages/health-core/src/record-rows';
import { chatEditsJson, screenJson } from './entry';
import type { ChatEditsPreview } from './chat-edits';
import { parseProposedEdit } from '../../packages/health-core/src/chat-edits';
import { stampProfile } from '../../packages/health-core/src/state-edits';
import { cellRange, typedRangeError, type CellUnit } from '../../packages/health-core/src/cell-unit';
import { LPA_UNITS, UNIT_DEFS, type MetricType } from '../../packages/health-core/src/units';
import type { RoadmapFile } from '../../packages/health-core/src/roadmap-file';

const NOW = '2026-10-21T08:00:00.000Z';
const DAY = '2026-10-20';
const metricRecord = () => newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland');
const usRecord = () => newRecord(NOW, 'phone', 'en-US', 'America/New_York');
const refusal = (outcome: ReturnType<typeof applyEdit>) => (outcome.ok ? 'saved' : outcome.message);

// US-25 AC44: a value typed past its range is refused in the web's cell words, in the unit typed.
describe('out-of-range words on the iPhone (US-25 AC44)', () => {
  // PSA keeps the record's words: the web says its range two ways (the screening form and the upload).
  const typed = (Object.keys(UNIT_DEFS) as MetricType[]).filter((m) => m !== 'height' && m !== 'psa');

  it('answers every metric\'s add and correction with typedRangeError, in both unit systems and Lp(a)\'s three units', () => {
    for (const metric of typed) {
      const units: CellUnit[] = metric === 'lpa' ? [...LPA_UNITS] : ['si', 'conventional'];
      for (const unit of units) {
        const base = unit === 'conventional' ? usRecord() : metricRecord();
        const file = metric === 'lpa' ? stampProfile(base, { lpaUnit: unit as 'mg/L' }, NOW) : base;
        const { min, max, minExclusive } = cellRange(metric, unit);
        // Below: half the floor, or the floor itself when it is excluded (a floor of 0 included has no below to type).
        for (const value of [max * 2 + 1, ...(minExclusive ? [min] : min > 0 ? [min / 2] : [])]) {
          const outcome = metric.endsWith('_bp')
            ? applyEdit(file, { kind: 'bloodPressure', systolic: metric === 'systolic_bp' ? value : 120, diastolic: metric === 'diastolic_bp' ? value : 80, day: DAY }, NOW)
            : applyEdit(file, { kind: 'add', metric, value, day: DAY }, NOW);
          expect(refusal(outcome), `${metric} ${unit} ${value}`).toBe(typedRangeError(metric, value, unit));
        }
      }
    }
  });

  it('pins the old and new words a person reads', () => {
    // Was "Weight must be at most 300 kg (got 408.2336184920758)" on a US phone.
    expect(refusal(applyEdit(usRecord(), { kind: 'add', metric: 'weight', value: 900, day: DAY }, NOW))).toBe('Max 661 lbs');
    expect(refusal(applyEdit(metricRecord(), { kind: 'add', metric: 'weight', value: 900, day: DAY }, NOW))).toBe('Max 300 kg');
    // A per-test unit (the web's chip) on a metric record: the unit the row shows.
    expect(refusal(applyEdit(metricRecord(), { kind: 'add', metric: 'weight', value: 900, day: DAY }, NOW, { weight: 'conventional' }))).toBe('Max 661 lbs');
    expect(refusal(applyEdit(usRecord(), { kind: 'add', metric: 'ldl', value: 26.8, day: DAY }, NOW, { ldl: 'si' }))).toBe('Max 12.9 mmol/L');
    expect(refusal(applyEdit(metricRecord(), { kind: 'add', metric: 'ldl', value: 0, day: DAY }, NOW))).toBe('Must be above 0 mmol/L');
    // Blood pressure's range comes before its order, as on the web: was the order sentence.
    expect(refusal(applyEdit(metricRecord(), { kind: 'bloodPressure', systolic: 30, diastolic: 80, day: DAY }, NOW))).toBe('Min 60 mmHg');
    expect(refusal(applyEdit(metricRecord(), { kind: 'bloodPressure', systolic: 120, diastolic: 301, day: DAY }, NOW))).toBe('Max 150 mmHg');
  });

  it('keeps the record\'s words for PSA and for a blood pressure the wrong way up', () => {
    expect(refusal(applyEdit(metricRecord(), { kind: 'add', metric: 'psa', value: 20001, day: DAY }, NOW))).toBe('PSA must be at most 10,000 ng/mL (got 20001)');
    expect(refusal(applyEdit(metricRecord(), { kind: 'bloodPressure', systolic: 80, diastolic: 90, day: DAY }, NOW)))
      .toBe('The top number (systolic) must be higher than the bottom number (diastolic).');
  });

  it('range-checks only the blood pressure half an edit changes, so a day holding an old 260 can still take a new bottom number', () => {
    const saved = (applyEdit(metricRecord(), { kind: 'bloodPressure', systolic: 120, diastolic: 80, day: DAY }, NOW) as { ok: true; file: RoadmapFile }).file;
    // A top number saved before the range held (260 > 250), as an old record can hold it.
    const legacy: RoadmapFile = { ...saved, measurements: saved.measurements.map((m) => (m.metricType === 'systolic_bp' ? { ...m, value: 260 } : m)) };
    const seenIds = legacy.measurements.map((m) => m.id);
    const bottom = applyEdit(legacy, { kind: 'bloodPressure', systolic: 260, diastolic: 85, day: DAY, replace: true, seenIds }, NOW);
    expect(bottom.ok).toBe(true);
    const halves = (bottom as { ok: true; file: RoadmapFile }).file.measurements.filter((m) => m.status === 'active').map((m) => [m.metricType, m.value]);
    expect(halves).toEqual(expect.arrayContaining([['systolic_bp', 260], ['diastolic_bp', 85]]));
    expect(refusal(applyEdit(legacy, { kind: 'bloodPressure', systolic: 251, diastolic: 80, day: DAY, replace: true, seenIds }, NOW))).toBe('Max 250 mmHg');
  });

  it('says a correction\'s range in the unit the row shows', () => {
    const file = applyEdit(usRecord(), { kind: 'add', metric: 'weight', value: 180, day: DAY }, NOW) as { ok: true; file: RoadmapFile };
    const id = file.file.measurements[0].id;
    expect(refusal(applyEdit(file.file, { kind: 'correct', id, value: 900 }, NOW))).toBe('Max 661 lbs');
  });
});

// US-25 AC46: the iPhone refuses a typed value at the bound the field shows, as the web's cell does.
describe('the shown bound decides on the iPhone (US-25 AC46)', () => {
  const typed = (Object.keys(UNIT_DEFS) as MetricType[]).filter((m) => m !== 'height' && m !== 'psa' && !m.endsWith('_bp'));
  const fileIn = (metric: MetricType, unit: CellUnit) => {
    const base = unit === 'conventional' ? usRecord() : metricRecord();
    return metric === 'lpa' ? stampProfile(base, { lpaUnit: unit as 'mg/L' }, NOW) : base;
  };
  const each = (check: (metric: MetricType, unit: CellUnit, file: RoadmapFile) => void) => {
    for (const metric of typed) {
      for (const unit of (metric === 'lpa' ? [...LPA_UNITS] : ['si', 'conventional']) as CellUnit[]) check(metric, unit, fileIn(metric, unit));
    }
  };

  it('refuses an add or a correction just past the shown bound, in the web\'s words, where the SI bound lies further out', () => {
    each((metric, unit, file) => {
      const { min, max, minExclusive } = cellRange(metric, unit);
      const nudge = (n: number) => Math.max(Math.abs(n), 1) * 1e-6;
      const past = [max + nudge(max), ...(minExclusive ? [min] : min > 0 ? [min - nudge(min)] : [])];
      const inside = (applyEdit(file, { kind: 'add', metric, value: max, day: DAY }, NOW) as { ok: true; file: RoadmapFile }).file;
      const id = inside.measurements[0]?.id ?? inside.labValues[0]?.id;
      for (const value of past) {
        expect(refusal(applyEdit(file, { kind: 'add', metric, value, day: DAY }, NOW)), `add ${metric} ${unit} ${value}`).toBe(typedRangeError(metric, value, unit));
        expect(refusal(applyEdit(inside, { kind: 'correct', id, value }, NOW)), `correct ${metric} ${unit} ${value}`).toBe(typedRangeError(metric, value, unit));
      }
    });
  });

  it('saves a value at each shown bound, which the field says is allowed', () => {
    each((metric, unit, file) => {
      const { min, max, minExclusive } = cellRange(metric, unit);
      for (const value of [max, ...(minExclusive ? [] : [min])]) {
        expect(refusal(applyEdit(file, { kind: 'add', metric, value, day: DAY }, NOW)), `${metric} ${unit} ${value}`).toBe('saved');
      }
    });
  });

  it('pins the US values that saved before, between the shown and the SI bound', () => {
    const add = (metric: string, value: number) => refusal(applyEdit(usRecord(), { kind: 'add', metric, value, day: DAY }, NOW));
    expect([add('weight', 661.1), add('weight', 44.9), add('triglycerides', 2001), add('hdl', 201), add('creatinine', 0.119)])
      .toEqual(['Max 661 lbs', 'Min 45 lbs', 'Max 2000 mg/dL', 'Max 200 mg/dL', 'Min 0.12 mg/dL']);
  });
});

// US-06 AC29: the screen names the supplements already taken, so the add sheet hides Add for them.
describe('the supplements already taken (US-06 AC29)', () => {
  const withSupplements = () => [
    { kind: 'customSupplement', name: 'Taurine ' } as const,
    { kind: 'customSupplement', name: 'Glycine' } as const,
  ].reduce((file, edit) => (applyEdit(file, edit, NOW) as { ok: true; file: RoadmapFile }).file, metricRecord());

  it('answers each active supplement\'s name, trimmed, and no stopped one', () => {
    const file = withSupplements();
    const glycine = file.supplements.find((s) => s.supplementName === 'Glycine')!;
    const stopped = (applyEdit(file, { kind: 'supplement', supplementKey: glycine.supplementKey, supplementName: 'Glycine', status: 'stopped' }, NOW) as { ok: true; file: RoadmapFile }).file;
    expect(myData(stopped, NOW).supplements.takenNames).toEqual(['Taurine']);
    expect(JSON.parse(screenJson(JSON.stringify(stopped), NOW, 'phone')).myData.supplements.takenNames).toEqual(['Taurine']);
  });

  it('a taken name typed again changes nothing, as the hidden Add would', () => {
    const file = withSupplements();
    expect(applyEdit(file, { kind: 'customSupplement', name: 'TAURINE' }, NOW)).toEqual({ ok: true, file });
  });
});

// US-25 AC45: height and sex answers in the web's forms, from health-core formatHeightDisplay and sexLabel.
describe('height and sex answers (US-25 AC45)', () => {
  const profile = (input: object) => parseProposedEdit('propose_profile_edit', input)!;
  const review = (file: RoadmapFile, edits: unknown) =>
    (JSON.parse(chatEditsJson(JSON.stringify(file), JSON.stringify(edits), NOW, 'phone', '2026-10-21')) as ChatEditsPreview).review!.lines;

  it('a chat edit\'s lines say Male or Female and a US height as 5\'10"', () => {
    expect(review(usRecord(), [profile({ sex: 'male', height: { value: 70, unit: 'in' } })])).toEqual([
      { text: 'Sex: Male', replaces: null },
      { text: 'Height 5\'10"', replaces: null },
    ]);
    const held = (applyEdit(usRecord(), { kind: 'profile', sex: 'female', heightFeet: 5, heightInches: 4 }, NOW) as { ok: true; file: RoadmapFile }).file;
    expect(review(held, [profile({ sex: 'male', height: { value: 70, unit: 'in' } })])).toEqual([
      { text: 'Sex: Male', replaces: 'Female' },
      { text: 'Height 5\'10"', replaces: '5\'4"' },
    ]);
    expect(review(metricRecord(), [profile({ height: { value: 178, unit: 'cm' } })])).toEqual([{ text: 'Height 178 cm', replaces: null }]);
  });

  it('My data\'s profile carries the height as the web\'s About you prints it', () => {
    const us = (applyEdit(usRecord(), { kind: 'profile', heightFeet: 5, heightInches: 10 }, NOW) as { ok: true; file: RoadmapFile }).file;
    const metric = (applyEdit(metricRecord(), { kind: 'profile', height: 177.8 }, NOW) as { ok: true; file: RoadmapFile }).file;
    expect(myData(us, NOW).profile.heightText).toBe('5\'10"');
    expect(myData(metric, NOW).profile.heightText).toBe('178 cm');
    expect(myData(metricRecord(), NOW).profile.heightText).toBeNull();
    expect(JSON.parse(screenJson(JSON.stringify(us), NOW, 'phone')).myData.profile.heightText).toBe('5\'10"');
  });
});
