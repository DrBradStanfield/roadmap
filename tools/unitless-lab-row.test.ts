// US-65 AC1a: a lab row beyond the core tests whose unit is missing or null stays readable (AC1), and every
// reader in READERS reads it as the same row with an empty unit: the plans, the record's reminders, get_plan,
// My data on the web and the iPhone, and the iPhone engine's doors. No reader gives it a unit it was not stored with.
import { describe, expect, it } from 'vitest';
import { ROADMAP_DOC } from '../packages/health-core/src/roadmap-doc';
import { callTool } from '../packages/health-core/src/mcp-tools';
import { isReadableRow, readableView } from '../packages/health-core/src/readable-rows';
import { RECORDS, NOW } from '../packages/health-core/src/record-preservation.fixtures';
import { createLabValue, createMeasurement } from '../packages/health-core/src/roadmap-file';
import { computePlan, derivePlanInputs } from '../packages/health-core/src/plan';
import { rawDose } from '../packages/health-core/src/mappings';
import { computeRecordPlan } from '../packages/health-core/src/record-plan';
import { recordReminderSchedule } from '../packages/health-core/src/record-reminders';
import { labSeriesRows, labTestSeries } from '../packages/health-core/src/lab-series';
import { displayLabUnit, LAB_CATALOG } from '../packages/health-core/src/lab-catalog';
import { historyJson, planJson, remindersJson, screenJson } from '../ios/engine/entry';
import { chatContextJson } from '../ios/engine/app-doors';

const now = new Date(NOW);
const lab = (id: string, metricName: string, value: number, unit: string, recordedAt: string) =>
  createLabValue({ id, metricName, value, unit, recordedAt, createdAt: `${recordedAt}T08:00:00.000Z` });

/** The male record's ferritin, plus a Cholesterol/HDL ratio, a lab eGFR and an uncatalogued test, each with
 *  its catalogue unit, and `id`'s unit set to `unit` (removed when `drop`). As text, as the iPhone reads it.
 *  Its newest weight, 900 kg, is one the plan leaves out, so the iPhone weight page's `excluded` comes from the plan. */
function recordText(id: string, unit: unknown, drop = false): string {
  const raw = RECORDS.male();
  raw.measurements.push(createMeasurement({ id: 'm-weight-out', metricType: 'weight', value: 900, recordedAt: '2026-12-01', createdAt: '2026-12-01T08:00:00.000Z' }));
  raw.labValues.push(
    lab('l-ratio-1', 'cholesterol_hdl_ratio', 3.1, 'ratio', '2026-04-01'),
    lab('l-egfr-1', 'egfr', 75, 'mL/min/1.73m²', '2026-12-01'),
    lab('l-other-1', 'Example marker', 4.2, 'U/mL', '2026-04-01'),
  );
  const row = raw.labValues.find((l) => l.id === id) as unknown as Record<string, unknown>;
  if (drop) delete row.unit; else row.unit = unit;
  return JSON.stringify(raw);
}
/** screenJson's answer with `plan.ms`, the milliseconds the plan took, set to 0: it differs from call to call. */
function withoutTiming(json: string): unknown {
  const out = JSON.parse(json) as { plan: object };
  return { ...out, plan: { ...out.plan, ms: 0 } };
}
const viewOf = (text: string) => readableView(ROADMAP_DOC.migrate(JSON.parse(text), { deviceId: 'test-device', now: NOW })).file;

/** What each reader gives for the record, as JSON text, or the error it threw. */
const READERS: Record<string, (text: string) => unknown> = {
  get_plan: (text) => callTool('get_plan', {}, { file: viewOf(text), now: NOW }),
  'the full plan (CLI get-plan)': (text) => computePlan(viewOf(text), now),
  'the record plan': (text) => computeRecordPlan(viewOf(text), now),
  reminders: (text) => recordReminderSchedule(viewOf(text), now),
  "web My data's lab rows": (text) => labSeriesRows(viewOf(text).labValues, now),
  "the iPhone My data's lab rows": (text) => labTestSeries(viewOf(text).labValues, now),
  'iPhone planJson': (text) => planJson(text, NOW, 'test-device'),
  'iPhone screenJson': (text) => withoutTiming(screenJson(text, NOW, 'test-device')),
  'iPhone remindersJson': (text) => remindersJson(text, NOW, 'test-device'),
  'iPhone chatContextJson': (text) => chatContextJson(text, NOW, 'test-device'),
  'iPhone historyJson (weight)': (text) => historyJson(text, 'weight', NOW, 'test-device'),
};
function read(reader: (text: string) => unknown, text: string): string {
  try { return JSON.stringify(reader(text)); } catch (error) { return `threw ${String(error)}`; }
}

describe('US-65 AC1a: a lab row with no unit reads as the same row with an empty unit', () => {
  const rows = [['l-ferritin-1', 'ferritin'], ['l-ratio-1', 'the Cholesterol/HDL ratio'], ['l-egfr-1', 'the lab eGFR'], ['l-other-1', 'an uncatalogued test']];
  for (const [id, name] of rows) {
    for (const [form, unit, drop] of [['no unit key', undefined, true], ['unit: null', null, false]] as const) {
      it.each(Object.keys(READERS))(`${name}, ${form}: %s gives what it gives for an empty unit`, (reader) => {
        const empty = read(READERS[reader], recordText(id, ''));
        const unitless = read(READERS[reader], recordText(id, unit, drop));
        expect([empty, unitless].map((out) => (out.startsWith('threw') ? out : 'answered'))).toEqual(['answered', 'answered']);
        expect(unitless === empty).toBe(true);
      });
    }
  }

  it('the plan lists the unitless ferritin with no unit, as My data shows it; the ratio keeps its "ratio" (US-21 AC29)', () => {
    for (const [id, shown] of [['l-ferritin-1', ''], ['l-ratio-1', 'ratio'], ['l-other-1', '']]) {
      const text = recordText(id, undefined, true);
      const planRow = JSON.parse(planJson(text, NOW, 'test-device')).labs.find((l: { id: string }) => l.id === id);
      const web = labSeriesRows(viewOf(text).labValues, now).find((r) => r.latest.id === id);
      const phone = labTestSeries(viewOf(text).labValues, now).find((r) => r.latest.id === id);
      expect([planRow.unit, web?.unit, phone?.unit]).toEqual([shown, shown, shown]);
    }
  });

  it('for every catalogue test, and for none, a missing or null unit reads as "", or "ratio" where that is its unit', () => {
    for (const entry of [...LAB_CATALOG, undefined]) {
      const shown = entry?.unit === 'ratio' ? 'ratio' : '';
      expect([entry?.key, displayLabUnit(undefined, entry), displayLabUnit(null, entry)]).toEqual([entry?.key, shown, shown]);
    }
  });

  it('read_record shows the row as it is stored, as the current value', () => {
    for (const [form, unit, drop] of [['no unit key', undefined, true], ['unit: null', null, false]] as const) {
      const out = callTool('read_record', {}, { file: viewOf(recordText('l-ferritin-1', unit, drop)), now: NOW }) as { data: { labValues: Record<string, unknown>[] } };
      const row = out.data.labValues.find((l) => l.id === 'l-ferritin-1')!;
      expect([form, 'unit' in row, row.unit, row.value, row.current]).toEqual([form, !drop, drop ? undefined : null, 120, true]);
    }
  });

  it('the iPhone weight page says the plan leaves the 900 kg weight out, whatever the ferritin unit', () => {
    for (const [unit, drop] of [[undefined, true], [null, false], ['', false], ['µg/L', false]] as const) {
      const page = JSON.parse(historyJson(recordText('l-ferritin-1', unit, drop), 'weight', NOW, 'test-device'));
      expect([String(unit), page.excluded]).toEqual([String(unit), true]);
    }
  });

  it('a unit that is a number, true or false, a list or an object stays unreadable (AC1): the plan and My data leave the row out', () => {
    for (const unit of [42, true, false, ['µg/L'], { text: 'µg/L' }]) {
      const text = recordText('l-ferritin-1', unit);
      const shown = [JSON.parse(planJson(text, NOW, 'test-device')).labs, labSeriesRows(viewOf(text).labValues, now).map((r) => r.latest)]
        .map((rows: { id: string }[]) => rows.some((r) => r.id === 'l-ferritin-1'));
      expect([JSON.stringify(unit), isReadableRow('labValues', JSON.parse(text).labValues.find((l: { id: string }) => l.id === 'l-ferritin-1')), ...shown])
        .toEqual([JSON.stringify(unit), false, false, false]);
    }
  });

  it('a lab eGFR with no unit is not the eGFR the plan reads; in its catalogue unit it is', () => {
    const egfr = (unit: unknown, drop = false) => derivePlanInputs(viewOf(recordText('l-egfr-1', unit, drop)), rawDose, now).inputs.labEgfr;
    expect([egfr('mL/min/1.73m²'), egfr(''), egfr(undefined, true), egfr(null)]).toEqual([75, undefined, undefined, undefined]);
  });
});
