/**
 * The record demo shows no label, card, colour or status chosen by a result (Brad, 9 Dec 2026, US-77):
 * across the record plan's grid and the demo sample, the record screen carries no result-flag card
 * (evidence-flags ids), no tile status word or tone, and no grade or note on a core row. A core row keeps its
 * reference range or target, the web's line (Brad 2026-12-10), the same whatever the value; a lab test keeps the
 * range its report printed. The full plan is untouched.
 */
import { readCode } from '../../tests/source-code.mjs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BLOOD_RESULT_EVIDENCE, BP_RESULT_EVIDENCE } from '../../packages/health-core/src/evidence-flags';
import { addCreatinine, addLabEgfr, baseRecord, recordGrid } from '../../packages/health-core/src/record-plan.fixtures';
import { createEmptyFile, createLabValue, createMeasurement } from '../../packages/health-core/src/roadmap-file';
import { historyJson, screenJson } from './entry';
import { RECORD_TILE_ABOUT } from '../../packages/health-core/src/record-tiles';
import { STAT_TILE_ABOUT } from '../../packages/health-core/src/stat-tile-about';

const NOW = '2026-12-09T09:00:00.000Z';
const FLAG_IDS = new Set([...Object.keys(BLOOD_RESULT_EVIDENCE), ...Object.keys(BP_RESULT_EVIDENCE)]);
const STATUS_WORDS = /prediabet|diabetes range|optimal|borderline|elevated|normal|stage|overweight|obes|high|low/i;

const swift = readCode(join(__dirname, '../HealthRoadmap/App/DemoSample.swift'));
const demo = swift.slice(swift.indexOf('#"""\n') + 5, swift.indexOf('\n"""#'));

type Row = { metric: string; latest?: unknown; series?: string | null; target?: string | null; status?: string; note?: string };
type Field = { kind: string; hint?: string };
type Screen = {
  myData: { vitals: Row[]; bloodTests: Row[]; labTests?: Row[]; psa: Row; screenings: Array<{ groups: Array<{ fields: Field[] }> }> };
  plan: { tiles?: Array<{ key: string; status?: { label?: string; tone?: string } | null }>; sections?: Array<{ cards: Array<{ suggestions: Array<{ id: string; title: string }> }> }> };
};

/** Cards a result may show or withhold in the record, named here on purpose: safety withholds the record keeps from
 *  the full plan (Brad 2026-12-10, pending his confirmation). Potassium-rich food advice needs a current eGFR of 45 or
 *  more, as the protein card's kidney step lowers its grams. Nothing else may be chosen by a value. */
const KEPT_SAFETY_WITHHOLDS = ['high-potassium'] as const;

/** Cards the record never shows (US-77 AC15, AC16): the full plan's crisis, follow-up, raised-PSA and
 *  abnormal-uterine-bleeding cards, each raised by a value or a symptom answer. The full plan keeps them. */
const RAISED_CARDS = [
  'bp-crisis', 'screening-colorectal-followup', 'screening-breast-followup', 'screening-cervical-followup', 'screening-lung-followup',
  'screening-dexa-followup', 'screening-prostate-repeat', 'screening-prostate-elevated', 'screening-endometrial-bleeding',
] as const;

/** Words of an app-authored cut-off: no core row, and nowhere in My health's answer, prints one (US-77 AC7). */
const CUT_OFF_WORDS = ['Optimal', 'Target <', 'Normal <'];

/** The core rows: every vital and blood test, PSA included. */
const coreRows = (data: Screen['myData']) => [...data.vitals, ...data.bloodTests, data.psa];

/** A record with every core value, a lab eGFR and a catalogue test whose report printed a range. */
function filled(profile: Partial<ReturnType<typeof baseRecord>['profile']>) {
  const file = addLabEgfr(baseRecord(profile), 70);
  const at = (id: string, metricType: string, value: number) => createMeasurement({ id, metricType, value, recordedAt: '2026-08-01', createdAt: '2026-08-01T08:00:00Z' });
  file.measurements = [...file.measurements, at('waist', 'waist', 94), at('a1c', 'hba1c', 40), at('apob', 'apob', 0.9), at('ldl', 'ldl', 2.6),
    at('tc', 'total_cholesterol', 5), at('hdl', 'hdl', 1.2), at('tg', 'triglycerides', 1.5), at('lpa', 'lpa', 60), at('cr', 'creatinine', 85), at('psa', 'psa', 1.1)];
  file.labValues = [...file.labValues, createLabValue({ id: 'ferritin', metricName: 'ferritin', value: 120, unit: 'µg/L', recordedAt: '2026-08-01', createdAt: '2026-08-01T08:00:00Z', referenceLow: 30, referenceHigh: 400 })];
  return file;
}

/** Both sexes, under and over 65, metric and US units. */
const PEOPLE = (['male', 'female'] as const).flatMap((sex) => [1980, 1955].flatMap((birthYear) => (['si', 'conventional'] as const).map((unitSystem) => ({ sex, birthYear, unitSystem }))));

/** Every key a record row, its latest value, a tile and a tile's status may carry: a new key fails here, so a grade,
 *  tone or word cannot come back unseen (US-77 AC7). `target` is null on a core row and a lab test's printed range. */
const ROW_KEYS = ['label', 'latest', 'metric', 'previous', 'series', 'switchable', 'target', 'trend', 'unit'];
const LATEST_KEYS = ['day', 'id', 'value'];
const TILE_KEYS = ['about', 'key', 'label', 'status', 'unit', 'value'];
const TILE_STATUS_KEYS = ['label'];

/** US units, a height and no weight saved: weight's row has no line (US-77 AC7). */
const usNoWeight = baseRecord({ unitSystem: 'conventional' });
usNoWeight.measurements = usNoWeight.measurements.filter((m) => m.metricType !== 'weight');
const records: Array<[string, string]> = [['demo sample', demo], ['US units, no weight', JSON.stringify(usNoWeight)], ...recordGrid().map(([name, file]): [string, string] => [name, JSON.stringify(file)])];

describe('US-77: no result-driven label reaches the record screen', () => {
  it.each(records)('%s', (_name, json) => {
    const screen: Screen = JSON.parse(screenJson(json, NOW, 'demo', '{}'));
    const ids = (screen.plan.sections ?? []).flatMap((s) => s.cards.flatMap((c) => c.suggestions.map((x) => x.id)));
    expect(ids.filter((id) => FLAG_IDS.has(id))).toEqual([]);
    expect(ids.filter((id) => /followup|prostate-(repeat|elevated)|bleeding/.test(id))).toEqual([]);
    for (const tile of screen.plan.tiles ?? []) {
      expect(tile.status?.tone ?? null, tile.key).toBeNull();
      expect(STATUS_WORDS.test(tile.status?.label ?? ''), `${tile.key}: ${tile.status?.label}`).toBe(false);
    }
    const core = [...screen.myData.vitals, ...screen.myData.bloodTests, screen.myData.psa];
    for (const row of [...core, ...(screen.myData.labTests ?? [])]) {
      expect(row.status ?? null, row.metric).toBeNull();
      expect(row.note ?? null, row.metric).toBeNull();
    }
    // A core row prints no app-authored line (US-77 AC7).
    for (const row of core) expect(row.target ?? null, row.metric).toBeNull();
    // A recorded value in the screening questions (PSA) has no reference line beside it either.
    const measured = screen.myData.screenings.flatMap((s) => s.groups.flatMap((g) => g.fields)).filter((f) => f.kind === 'measurement');
    expect(measured.map((f) => f.hint ?? null).filter(Boolean)).toEqual([]);
  });

  it('low salt and the lipid diet show for every adult with the same words, whatever the values (Brad 2026-12-09)', () => {
    const seen = new Map<string, Set<string>>();
    for (const [, json] of records) {
      const screen: Screen = JSON.parse(screenJson(json, NOW, 'demo', '{}'));
      const cards = (screen.plan.sections ?? []).flatMap((s) => s.cards.flatMap((c) => c.suggestions)) as Array<{ id: string; title: string; description?: string }>;
      if (!cards.some((c) => c.id === 'fiber')) continue; // a known minor
      for (const id of ['low-salt', 'lipid-diet']) {
        const card = cards.find((c) => c.id === id);
        expect(card, id).toBeDefined();
        seen.set(id, (seen.get(id) ?? new Set()).add(`${card?.title}|${card?.description}`));
      }
    }
    expect([...seen.values()].map((v) => v.size)).toEqual([1, 1]);
  });

  it.each([95, 59, 44, 29])('an eGFR of %d shows as a plain number: no stage word, status or range', (value) => {
    const lab: Screen & { myData: { egfr: Record<string, unknown> | null } } = JSON.parse(screenJson(JSON.stringify(addLabEgfr(baseRecord(), value)), NOW, 'demo', '{}'));
    expect(lab.myData.egfr).toMatchObject({ value: String(value), source: 'lab' });
    expect(Object.keys(lab.myData.egfr ?? {}).sort()).toEqual(['day', 'previous', 'source', 'trend', 'unit', 'value']);
    expect(JSON.stringify(lab.myData.egfr)).not.toMatch(STATUS_WORDS);
  });

  it('a calculated eGFR is a plain number with its source', () => {
    const calc: { myData: { egfr: Record<string, unknown> | null } } = JSON.parse(screenJson(JSON.stringify(addCreatinine(baseRecord(), 160)), NOW, 'demo', '{}'));
    expect(calc.myData.egfr).toMatchObject({ source: 'calculated' });
    expect(JSON.stringify(calc.myData.egfr)).not.toMatch(STATUS_WORDS);
  });

  it.each([[46, true], [45, true], [44, false], [undefined, false]] as const)(
    'kept safety withhold: the potassium card at an eGFR of %s shows: %s', (egfr, shown) => {
      const file = egfr === undefined ? baseRecord() : addLabEgfr(baseRecord(), egfr);
      const screen: Screen = JSON.parse(screenJson(JSON.stringify(file), NOW, 'demo', '{}'));
      const ids = (screen.plan.sections ?? []).flatMap((s) => s.cards.flatMap((c) => c.suggestions.map((x) => x.id)));
      expect(ids.includes(KEPT_SAFETY_WITHHOLDS[0])).toBe(shown);
      // Its words are the same whenever it shows: no value in them.
      const card = (screen.plan.sections ?? []).flatMap((s) => s.cards.flatMap((c) => c.suggestions)).find((x) => x.id === 'high-potassium') as { description?: string } | undefined;
      if (card) expect(card.description).not.toMatch(/\d+(\.\d+)? ?mL|eGFR|kidney/i);
    });

  it('the record tiles say what the record does: no "plan" or "target" in a label or line; the full plan keeps its own', () => {
    for (const line of Object.values(RECORD_TILE_ABOUT)) expect(line).not.toMatch(/plan|target/i);
    let seen = 0;
    for (const [name, json] of records) {
      const screen: Screen = JSON.parse(screenJson(json, NOW, 'demo', '{}'));
      for (const tile of (screen.plan.tiles ?? []) as Array<{ key: string; label: string; about: string }>) {
        seen++;
        expect(`${tile.label} ${tile.about}`, `${name}: ${tile.key}`).not.toMatch(/plan|target/i);
        expect(Object.values(RECORD_TILE_ABOUT), `${name}: ${tile.key}`).toContain(tile.about);
      }
    }
    expect(seen).toBeGreaterThan(20);
    expect(STAT_TILE_ABOUT.bmi).toContain('your waist measurement can change how the plan reads it.');
  });

  it.each(records)('%s: every row, value and tile carries only the allowed keys', (_name, json) => {
    const screen = JSON.parse(screenJson(json, NOW, 'demo', '{}'));
    const rows = [...screen.myData.vitals, ...screen.myData.bloodTests, screen.myData.psa, ...(screen.myData.labTests ?? [])];
    for (const row of rows) {
      expect(Object.keys(row).filter((k) => !ROW_KEYS.includes(k)), row.metric).toEqual([]);
      if (row.latest) expect(Object.keys(row.latest).filter((k) => !LATEST_KEYS.includes(k)), row.metric).toEqual([]);
    }
    for (const tile of screen.plan.tiles ?? []) {
      expect(Object.keys(tile).filter((k) => !TILE_KEYS.includes(k)), tile.key).toEqual([]);
      if (tile.status) expect(Object.keys(tile.status).filter((k) => !TILE_STATUS_KEYS.includes(k)), tile.key).toEqual([]);
    }
  });

  it.each(records)('%s: every row\'s line is the same with every value raised: none is chosen by a value', (_name, json) => {
    const lines = (text: string) => {
      const { myData }: Screen = JSON.parse(screenJson(text, NOW, 'demo', '{}'));
      return Object.fromEntries([...myData.vitals, ...myData.bloodTests, myData.psa].map((row) => [row.metric, row.target ?? null]));
    };
    const file = JSON.parse(json);
    const raised = { ...file, measurements: file.measurements.map((m: { metricType: string; value: number }) => (m.metricType === 'height' ? m : { ...m, value: m.value * 1.5 })),
      labValues: file.labValues.map((v: { value: number }) => ({ ...v, value: v.value * 1.5 })) };
    expect(lines(JSON.stringify(raised))).toEqual(lines(json));
  });

  it('the grid is not empty, so the checks above are not vacuous', () => {
    expect(records.length).toBeGreaterThan(5);
  });

  it.each([['empty', null], ...PEOPLE.map((p) => [`filled, ${p.sex} born ${p.birthYear}, ${p.unitSystem}`, p] as const)] as const)(
    'US-77 AC7: %s record: no core row has a line, and no cut-off word anywhere in My health', (_name, person) => {
      const file = person ? filled(person) : createEmptyFile({ deviceId: 'demo', now: NOW });
      const screen: Screen = JSON.parse(screenJson(JSON.stringify(file), NOW, 'demo', '{}'));
      const core = coreRows(screen.myData);
      if (person) expect(core.filter((row) => row.latest).length).toBe(core.length);
      for (const row of core) expect(row.target, row.metric).toBeNull();
      const text = JSON.stringify(screen.myData);
      for (const word of CUT_OFF_WORDS) expect(text, word).not.toContain(word);
      // The catalogue test keeps the range its report printed, as shown today.
      if (person) expect(screen.myData.labTests?.find((row) => row.metric.includes('ferritin'))?.target).toMatch(/30.*400/);
    });

  it('US-77 AC7: the waist-to-height row prints no cut-off either', () => {
    const history = JSON.parse(historyJson(JSON.stringify(filled(PEOPLE[0])), 'waist', NOW, 'demo', '{}', 'whtr'));
    expect(history.rows.length).toBeGreaterThan(0);
    expect(history.target ?? null).toBeNull();
    for (const word of CUT_OFF_WORDS) expect(JSON.stringify(history), word).not.toContain(word);
  });

  it('US-77 AC15, AC16: a pressure of 186/122, a PSA of 6.0 and a bleeding answer raise no card on the record', () => {
    const woman = filled({ sex: 'female', birthYear: 1966, unitSystem: 'si' });
    woman.measurements = woman.measurements.map((m) => (m.metricType === 'systolic_bp' ? { ...m, value: 186 } : m.metricType === 'diastolic_bp' ? { ...m, value: 122 } : m));
    woman.screenings = { ...woman.screenings, endometrialAbnormalBleeding: 'yes_need_to_report' };
    const man = filled({ sex: 'male', birthYear: 1966, unitSystem: 'si' });
    man.measurements = man.measurements.map((m) => (m.metricType === 'psa' ? { ...m, value: 6 } : m.metricType === 'systolic_bp' ? { ...m, value: 186 } : m.metricType === 'diastolic_bp' ? { ...m, value: 122 } : m));
    man.screenings = { ...man.screenings, prostateDiscussion: 'will_screen', prostateLastDate: '2026-08' };
    for (const file of [woman, man]) {
      const screen: Screen = JSON.parse(screenJson(JSON.stringify(file), NOW, 'demo', '{}'));
      const cards = (screen.plan.sections ?? []).flatMap((s) => s.cards.flatMap((c) => c.suggestions)) as Array<{ id: string; priority?: string }>;
      expect(cards.length).toBeGreaterThan(5);
      expect(cards.filter((c) => (RAISED_CARDS as readonly string[]).includes(c.id))).toEqual([]);
      expect(cards.filter((c) => c.priority === 'urgent')).toEqual([]);
    }
  });
});
