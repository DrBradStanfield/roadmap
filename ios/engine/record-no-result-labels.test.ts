/**
 * The record demo shows no label, card, colour or status chosen by a result (Brad, 9 Dec 2026, US-77):
 * across the record plan's grid and the demo sample, the record screen carries no result-flag card
 * (evidence-flags ids), no tile status word or tone, and no grade or note on a core row. A core row keeps its
 * reference range or target, the web's line (Brad 2026-12-10), the same whatever the value; a lab test keeps the
 * range its report printed. The full plan is untouched.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BLOOD_RESULT_EVIDENCE, BP_RESULT_EVIDENCE } from '../../packages/health-core/src/evidence-flags';
import { addCreatinine, addLabEgfr, baseRecord, recordGrid } from '../../packages/health-core/src/record-plan.fixtures';
import { screenJson } from './entry';
import { RECORD_TILE_ABOUT } from './record-tiles';
import { STAT_TILE_ABOUT } from '../../packages/health-core/src/stat-tile-about';

const NOW = '2026-12-09T09:00:00.000Z';
const FLAG_IDS = new Set([...Object.keys(BLOOD_RESULT_EVIDENCE), ...Object.keys(BP_RESULT_EVIDENCE)]);
const STATUS_WORDS = /prediabet|diabetes range|optimal|borderline|elevated|normal|stage|overweight|obes|high|low/i;

const swift = readFileSync(join(__dirname, '../HealthRoadmap/App/DemoSample.swift'), 'utf8');
const demo = swift.slice(swift.indexOf('#"""\n') + 5, swift.indexOf('\n"""#'));

type Row = { metric: string; series?: string | null; target?: string | null; status?: string; note?: string };
type Field = { kind: string; hint?: string };
type Screen = {
  myData: { vitals: Row[]; bloodTests: Row[]; labTests?: Row[]; psa: Row; screenings: Array<{ groups: Array<{ fields: Field[] }> }> };
  plan: { tiles?: Array<{ key: string; status?: { label?: string; tone?: string } | null }>; sections?: Array<{ cards: Array<{ suggestions: Array<{ id: string; title: string }> }> }> };
};

/** Cards a result may show or withhold in the record, named here on purpose: safety withholds the record keeps from
 *  the full plan (Brad 2026-12-10, pending his confirmation). Potassium-rich food advice needs a current eGFR of 45 or
 *  more, as the protein card's kidney step lowers its grams. Nothing else may be chosen by a value. */
const KEPT_SAFETY_WITHHOLDS = ['high-potassium'] as const;

/** Cards a person's own answer raises, never a result (Brad's standing ruling, US-77 AC9): the full plan's
 *  abnormal-uterine-bleeding card, shown only when the endometrial answer says there is bleeding to report. */
const KEPT_ANSWER_CARDS = ['screening-endometrial-bleeding'] as const;

/** Cards a result raises in the record, named here on purpose (Brad 2026-12-10, "restore all, including the PSA"),
 *  each the full plan's own card, trigger, words and evidence (health-core record-plan-restored.test.ts):
 *  - bp-crisis: a reading of 180/120 or more needs action today;
 *  - screening-<id>-followup: a result that opens a follow-up keeps it in view until it is done;
 *  - screening-prostate-repeat and screening-prostate-elevated: a PSA of 4.0 or more is repeated every 3 months.
 *  No other flag card may show. */
const KEPT_RESULT_CARDS = [
  'bp-crisis', 'screening-colorectal-followup', 'screening-breast-followup', 'screening-cervical-followup', 'screening-lung-followup',
  'screening-dexa-followup', 'screening-prostate-repeat', 'screening-prostate-elevated',
] as const;
const kept = new Set<string>(KEPT_RESULT_CARDS);

/** The only lines a core row may print under its name (Brad 2026-12-10: "we still need the reference ranges, because
 *  otherwise people don't know what they're targeting"): health-core rowTarget's, as the web's rows print them, with or
 *  without the unit. Each is the same for every reading; sex, height and age set some (creatinine, HDL, waist, weight,
 *  blood pressure), never the value. A grade word ("High", "Above optimal") matches none. */
const ROW_TARGET_LINES: Record<string, RegExp> = {
  weight: /^Target \d+(\.\d)?( kg| lbs)?$/,
  waist: /^Target <\d+(\.\d)?( cm| in)?$/,
  blood_pressure: /^Target <1[23]0\/80( mmHg)?$/,
  hba1c: /^Normal <(39|5\.7)( mmol\/mol|%)?$/,
  creatinine: /^Normal (60–110|45–90|60–110\/45–90|0\.7–1\.2|0\.5–1\.0|0\.7–1\.2\/0\.5–1\.0)( µmol\/L| mg\/dL)?$/,
  apob: /^Optimal <(0\.50|50)( g\/L| mg\/dL)?$/,
  ldl: /^Optimal <(1\.4|55)( mmol\/L| mg\/dL)?$/,
  total_cholesterol: /^Optimal <(3\.5|135)( mmol\/L| mg\/dL)?$/,
  hdl: /^Optimal (>1\.0|>1\.3|>1\.0\/>1\.3|>40|>50|>40\/>50)( mmol\/L| mg\/dL)?$/,
  triglycerides: /^Normal <(1\.7|150)( mmol\/L| mg\/dL)?$/,
  lpa: /^Normal <\d+(\.\d+)?( nmol\/L| mg\/dL| mg\/L)?$/,
};

/** Every key a record row, its latest value, a tile and a tile's status may carry: a new key fails here, so a grade,
 *  tone or word cannot come back unseen (US-77 AC7). `target` is a core row's ROW_TARGET_LINES line or a lab test's printed range. */
const ROW_KEYS = ['label', 'latest', 'metric', 'previous', 'series', 'switchable', 'target', 'trend', 'unit'];
const LATEST_KEYS = ['day', 'id', 'value'];
const TILE_KEYS = ['about', 'key', 'label', 'status', 'unit', 'value'];
const TILE_STATUS_KEYS = ['label'];

/** US units, a height and no weight saved: weight's line stands alone with its unit, "Target 163 lbs" (review R1). */
const usNoWeight = baseRecord({ unitSystem: 'conventional' });
usNoWeight.measurements = usNoWeight.measurements.filter((m) => m.metricType !== 'weight');
const records: Array<[string, string]> = [['demo sample', demo], ['US units, no weight', JSON.stringify(usNoWeight)], ...recordGrid().map(([name, file]): [string, string] => [name, JSON.stringify(file)])];

describe('US-77: no result-driven label reaches the record screen', () => {
  it.each(records)('%s', (_name, json) => {
    const screen: Screen = JSON.parse(screenJson(json, NOW, 'demo', '{}'));
    const ids = (screen.plan.sections ?? []).flatMap((s) => s.cards.flatMap((c) => c.suggestions.map((x) => x.id)));
    expect(ids.filter((id) => FLAG_IDS.has(id) && !kept.has(id))).toEqual([]);
    expect(ids.filter((id) => /followup|prostate-(repeat|elevated)/.test(id) && !kept.has(id))).toEqual([]);
    for (const tile of screen.plan.tiles ?? []) {
      expect(tile.status?.tone ?? null, tile.key).toBeNull();
      expect(STATUS_WORDS.test(tile.status?.label ?? ''), `${tile.key}: ${tile.status?.label}`).toBe(false);
    }
    const core = [...screen.myData.vitals, ...screen.myData.bloodTests, screen.myData.psa];
    for (const row of [...core, ...(screen.myData.labTests ?? [])]) {
      expect(row.status ?? null, row.metric).toBeNull();
      expect(row.note ?? null, row.metric).toBeNull();
    }
    // A core row's line is only its reference range or target (ROW_TARGET_LINES); PSA has none.
    for (const row of core) {
      if (row.target == null) continue;
      expect(ROW_TARGET_LINES[row.metric], `${row.metric}: ${row.target}`).toBeDefined();
      expect(row.target, row.metric).toMatch(ROW_TARGET_LINES[row.metric]);
    }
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

  it('kept answer card: the bleeding card shows only where the person\'s answer says there is bleeding to report', () => {
    for (const [name, json] of records) {
      const file = JSON.parse(json);
      const screen: Screen = JSON.parse(screenJson(json, NOW, 'demo', '{}'));
      const ids = (screen.plan.sections ?? []).flatMap((s) => s.cards.flatMap((c) => c.suggestions.map((x) => x.id)));
      if (file.screenings?.endometrialAbnormalBleeding !== 'yes_need_to_report') expect(ids, name).not.toContain(KEPT_ANSWER_CARDS[0]);
    }
    const woman = { ...baseRecord({ sex: 'female', birthYear: 1975 }) };
    woman.screenings = { ...woman.screenings, endometrialAbnormalBleeding: 'yes_need_to_report' };
    const screen: Screen = JSON.parse(screenJson(JSON.stringify(woman), NOW, 'demo', '{}'));
    expect((screen.plan.sections ?? []).flatMap((s) => s.cards.flatMap((c) => c.suggestions.map((x) => x.id)))).toContain(KEPT_ANSWER_CARDS[0]);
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

  it('the core rows carry their lines across the grid, so the line checks are not vacuous', () => {
    const shown = new Set<string>();
    for (const [, json] of records) {
      const { myData }: Screen = JSON.parse(screenJson(json, NOW, 'demo', '{}'));
      for (const row of [...myData.vitals, ...myData.bloodTests]) if (row.target) shown.add(row.metric);
    }
    expect([...shown].sort()).toEqual(Object.keys(ROW_TARGET_LINES).sort());
  });

  it('the grid is not empty, so the checks above are not vacuous', () => {
    expect(records.length).toBeGreaterThan(5);
  });

  it('kept result cards: the crisis card at 180/120 or more, never below; every kept id is the full plan\'s', () => {
    const at = (sys: number, dia: number) => {
      const file = baseRecord();
      file.measurements = file.measurements.map((m) => (m.metricType === 'systolic_bp' ? { ...m, value: sys } : m.metricType === 'diastolic_bp' ? { ...m, value: dia } : m));
      const screen: Screen = JSON.parse(screenJson(JSON.stringify(file), NOW, 'demo', '{}'));
      return (screen.plan.sections ?? []).flatMap((s) => s.cards.flatMap((c) => c.suggestions.map((x) => x.id)));
    };
    expect(at(185, 100)).toContain(KEPT_RESULT_CARDS[0]);
    expect(at(179, 119)).not.toContain(KEPT_RESULT_CARDS[0]);
    expect(KEPT_RESULT_CARDS.filter((id) => id === 'bp-crisis' && !FLAG_IDS.has(id))).toEqual([]);
  });
});
