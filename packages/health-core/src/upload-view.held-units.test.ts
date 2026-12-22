/**
 * US-13 AC3a, AC3b: the saved value beside an upload conflict's Replace reads as the person's grid shows it (a core value at its display step, in the
 * unit the person reads it in, its limit sign kept, US-12 AC20); when it and the report's number would read the same, both show one more decimal, so a
 * real conflict stays visible (US-13 AC3), and the web's input commits that finer text as no edit. Readers: the web's list (`uploadList`: the row's
 * `shown.text`, its input, and `held`), the view with the person's units (`uploadView` with `unitOf`), the iPhone's view (`uploadView` without one, the
 * engine door's call: the printed `value`), and for the saved value alone the move-test clash line (`moveTestView`). Synthetic values.
 */
import { describe, expect, it } from 'vitest';
import { core, DAY, EMPTY, NOW, recordWith } from './import-review.test-helpers';
import type { ExtractedValue } from './lab-extraction';
import { choose, type FileChoices } from './upload-choices';
import type { UploadState } from './upload-flow';
import { uploadReview } from './upload-review';
import { heldText, uploadView } from './upload-view';
import { uploadList } from './upload-list';
import { moveTestView } from './move-test-view';
import type { CellUnit } from './cell-unit';
import type { FileLabValue, RoadmapFile } from './roadmap-file';
import { toCanonicalValue, UNIT_DEFS, type MetricType, type UnitSystem } from './units';
import { reportedToCanonical, UNIT_ALIASES } from './units-reported';
import { UNREADABLE_VALUE_TEXT } from './upload-text';
import type { MovePlan } from './record-edits';

const open = (value: ExtractedValue, edits: Record<string, number> = {}, typed?: FileChoices['typed']): UploadState => ({ platform: 'web', run: 1, started: NOW, firstRead: null, phase: 'open',
  files: [{ id: 'lab', name: 'lab.pdf', bytes: 1, hash: 'h-lab', pages: { count: 1, truncated: false }, status: { s: 'read',
    extraction: { classification: 'lab_report', reportDate: DAY, values: [value], additionalValues: [], unrecognized: [], document: null },
    choices: { ticks: {}, testDay: null, previousDay: null, replace: {}, edits, document: {}, ...(typed ? { typed } : {}) } } }] });
const units = (file: RoadmapFile, unitSystem: UnitSystem, lpaUnit?: string): RoadmapFile => ({ ...file, profile: { ...file.profile, unitSystem, ...(lpaUnit ? { lpaUnit } : {}) } } as RoadmapFile);
/** A record holding one saved measurement, in `unitSystem`. */
const holding = (metricType: string, value: number, unitSystem: UnitSystem, lpaUnit?: string, more = {}) => units(recordWith([{ kind: 'measurement', metricType, value, ...more } as never]), unitSystem, lpaUnit);
/** The record's own saved row for a test, as the review's held row. */
const saved = (file: RoadmapFile, metric: string) => [...file.labValues, ...file.measurements].find((r) => ('metricType' in r ? r.metricType : r.metricName) === metric)!;

/** Each reader's report number and saved value for the record's one conflict; `move`: the clash line's saved value; `kept`: the web's input commits the text it shows as no edit (`retype`: the edits after). */
function sides(record: RoadmapFile, value: ExtractedValue, unit: CellUnit | ((m: MetricType) => CellUnit), edits: Record<string, number> = {}, typed?: FileChoices['typed']) {
  const unitOf = typeof unit === 'function' ? unit : () => unit;
  const s = open(value, edits, typed);
  const review = uploadReview(s, record, NOW);
  const rows = (v: ReturnType<typeof uploadView>) => v.sections.flatMap((x) => (x.kind === 'unsure' ? x.rows : [])).find((r) => r.replaces);
  const list = uploadList(s, record, NOW, review, unitOf).rows.find((r) => r.replaces);
  const [view, phone] = [rows(uploadView(s, record, NOW, review, true, unitOf)), rows(uploadView(s, record, NOW, review, true))];
  const plan = { from: DAY, to: DAY, rows: [], matches: [], documentDated: false, clashes: [{ moving: saved(record, value.metric), held: saved(record, value.metric) }] } as unknown as MovePlan;
  const { choices, extraction } = (s as Extract<UploadState, { phase: 'open' }>).files[0].status as { choices: FileChoices; extraction: Parameters<typeof choose>[3] };
  const retype = (text = list!.shown.text, side = list!.saved) => choose(choices, { typed: list!.ref, text, unit: list!.unit.typeIn, saved: side }, NOW, extraction)?.edits;
  return { list: list && [list.shown.text, list.held], view: view && [view.shown?.text, view.held], phone: phone && [phone.value, phone.held], retype, kept: list && JSON.stringify(retype()) === JSON.stringify(edits),
    move: () => moveTestView(plan, { from: DAY, unitOf }).clashes[0].held.replace(/^keep (.*) \(already there\)$/, '$1'), printed: view?.value };
}
const heldBy = (x: ReturnType<typeof sides>) => [x.list?.[1], x.view?.[1], x.phone?.[1], x.move()];
const pairs = ({ list, view, phone, kept }: ReturnType<typeof sides>) => ({ list, view, phone, kept });

const ldl131 = toCanonicalValue('ldl', 131, 'conventional'); // 3.3876389966382208 mmol/L as stored
const ldl = (mmol: number, more = {}) => core({ valueSI: mmol, displayValue: mmol, ...more });
const lpa = (nmol: number) => core({ metric: 'lpa', valueSI: nmol, displayValue: nmol, displayUnit: 'nmol/L' });
/** A report's number as printed under `unit`, read into the record as the extractor reads it. */
const printed = (metric: MetricType, n: number, unit: string) => core({ metric, valueSI: reportedToCanonical(metric, n, unit)!.valueSI, displayValue: n, displayUnit: unit });

describe('US-13 AC3a: the saved value beside Replace reads at the display step, in the person\'s unit', () => {
  it('an LDL saved as 131 mg/dL reads "131 mg/dL" in US units, "3.4 mmol/L" in metric, not the stored 3.3876389966382208 mmol/L; the web follows a test\'s own unit chip, the iPhone the record\'s units', () => {
    expect(heldBy(sides(holding('ldl', ldl131, 'conventional'), ldl(3.1), 'conventional'))).toEqual(['131 mg/dL', '131 mg/dL', '131 mg/dL', '131 mg/dL']);
    expect(heldBy(sides(holding('ldl', ldl131, 'si'), ldl(3.1), 'si'))).toEqual(['3.4 mmol/L', '3.4 mmol/L', '3.4 mmol/L', '3.4 mmol/L']);
    expect(heldBy(sides(holding('ldl', ldl131, 'conventional'), ldl(3.1), (m) => (m === 'ldl' ? 'si' : 'conventional')))).toEqual(['3.4 mmol/L', '3.4 mmol/L', '131 mg/dL', '3.4 mmol/L']);
  });

  it('the audit\'s row, verbatim: a core LDL lab row held at the raw stored float', () => {
    const row = { id: 'h1', metricName: 'ldl', value: ldl131, unit: 'mmol/L', core: true, recordedAt: '2026-01-01', createdAt: NOW, status: 'active', source: 'manual', referenceLow: null, referenceHigh: null, correctsId: null, externalId: null };
    const record = { ...units(EMPTY, 'conventional'), labValues: [row] } as unknown as RoadmapFile;
    expect([heldText(row as FileLabValue, record), heldText(row as FileLabValue, units(record, 'si'))]).toEqual(['131 mg/dL', '3.4 mmol/L']);
  });

  it('a limit keeps its sign (US-12 AC20); Lp(a) reads in the record\'s Lp(a) unit; a vital at its step: 81.6 kg, 180 lbs', () => {
    const held = (f: RoadmapFile, metric: string) => heldText(saved(f, metric), f);
    expect((['si', 'conventional'] as const).map((u) => held(holding('ldl', 0.6, u, undefined, { comparator: '<' }), 'ldl'))).toEqual(['< 0.6 mmol/L', '< 23.202 mg/dL']);
    expect([held(holding('lpa', 125, 'si'), 'lpa'), held(holding('lpa', 125, 'conventional'), 'lpa'), held(holding('lpa', 125, 'si', 'mg/L'), 'lpa')]).toEqual(['125 nmol/L', '50.0 mg/dL', '500 mg/L']);
    const weight = toCanonicalValue('weight', 180, 'conventional');
    expect([held(holding('weight', weight, 'si'), 'weight'), held(holding('weight', weight, 'conventional'), 'weight')]).toEqual(['81.6 kg', '180 lbs']);
  });

  it('another lab test keeps its own number, limit sign and unit, and a row no reader can read keeps its words', () => {
    const lab = { id: 'x', metricName: 'Ferritin', value: 85.25, unit: 'µg/L', recordedAt: `${DAY}T00:00:00.000Z`, createdAt: NOW, source: 'manual', status: 'active', correctsId: null, referenceLow: null, referenceHigh: null };
    const record = units({ ...EMPTY, labValues: [lab] } as unknown as RoadmapFile, 'conventional');
    expect(heldText(lab as FileLabValue, record)).toBe('85.25 µg/L');
    const limit = { ...lab, id: 'y', value: 60, comparator: '>' };
    expect(heldText(limit as FileLabValue, { ...record, labValues: [limit] } as unknown as RoadmapFile)).toBe('> 60 µg/L');
    expect(heldText({ ...lab, value: 'x' } as unknown as FileLabValue, record)).toBe(UNREADABLE_VALUE_TEXT);
    expect(heldText(undefined, record)).toBeNull();
  });
});

describe('US-13 AC3b: a conflict whose two sides would read the same shows one more decimal on both sides', () => {
  const both = (a: string, b: string, phone: string[] = [a, b]) => ({ list: [a, b], view: [a, b], phone, kept: true });
  it.each([
    ['LDL saved as 131 mg/dL, report 3.4 mmol/L, metric: "3.40" beside "3.39 mmol/L", not "3.4" beside "3.4 mmol/L"', holding('ldl', ldl131, 'si'), ldl(3.4), 'si', both('3.40', '3.39 mmol/L')],
    ['the same pair in US units: the web "131.5" beside "131.0 mg/dL"; the iPhone\'s printed "3.4" mmol/L already differs', holding('ldl', ldl131, 'conventional'), ldl(3.4), 'conventional', both('131.5', '131.0 mg/dL', ['3.4', '131 mg/dL'])],
    ['the reverse in metric: report printed 131 mg/dL over a saved 3.4 mmol/L, the web "3.39" beside "3.40 mmol/L"', holding('ldl', 3.4, 'si'), ldl(ldl131, { displayValue: 131, displayUnit: 'mg/dL', displaySystem: 'conventional' }), 'si', both('3.39', '3.40 mmol/L', ['131', '3.4 mmol/L'])],
    ['Lp(a) saved 124.5, report 125 nmol/L: "125.0" beside "124.5 nmol/L"', holding('lpa', 124.5, 'si'), lpa(125), 'nmol/L', both('125.0', '124.5 nmol/L')],
    ['Lp(a) saved 125, report 124.5: the web "124.5" beside "125.0 nmol/L"; the iPhone\'s printed "124.5" already differs', holding('lpa', 125, 'si'), lpa(124.5), 'nmol/L', both('124.5', '125.0 nmol/L', ['124.5', '125 nmol/L'])],
    ['3.401 over a saved 3.4 still reads the same one place finer, "3.40" twice, and goes no further', holding('ldl', 3.4, 'si'), ldl(3.401), 'si', both('3.40', '3.40 mmol/L', ['3.401', '3.4 mmol/L'])],
    ['a pair that differs at the display step keeps the grid\'s format: "3.1" beside "2.0 mmol/L"', holding('ldl', 2, 'si'), ldl(3.1), 'si', both('3.1', '2.0 mmol/L')],
    ['in US units: "120" beside "77 mg/dL"; the iPhone "3.1" (mmol/L) beside "77 mg/dL"', holding('ldl', 2, 'conventional'), ldl(3.1), 'conventional', both('120', '77 mg/dL', ['3.1', '77 mg/dL'])],
    ['a printed unit spelt "mmol/l" is the grid\'s mmol/L: "3.40" beside "3.39 mmol/L" on the iPhone too', holding('ldl', ldl131, 'si'), ldl(3.4, { displayUnit: 'mmol/l' }), 'si', both('3.40', '3.39 mmol/L')],
    ['a printed unit with a trailing space, "mmol/L ": "3.40" beside "3.39 mmol/L"', holding('ldl', ldl131, 'si'), ldl(3.4, { displayUnit: 'mmol/L ' }), 'si', both('3.40', '3.39 mmol/L')],
    ['US units, printed "131" "mg/dl" over a saved 131.4 mg/dL: "131.0" beside "131.4 mg/dL"', holding('ldl', toCanonicalValue('ldl', 131.4, 'conventional'), 'conventional'), ldl(ldl131, { displayValue: 131, displayUnit: 'mg/dl', displaySystem: 'conventional' }), 'conventional', both('131.0', '131.4 mg/dL')],
    ['PSA saved 1.14, printed 1.1 "µg/L" (NZ/AU, the number of ng/mL): "1.10" beside "1.14 ng/mL" on the iPhone too', holding('psa', 1.14, 'si'), printed('psa', 1.1, 'µg/L'), 'si', both('1.10', '1.14 ng/mL')],
    ['creatinine saved 80.4, printed 80 "micromol/L": "80.0" beside "80.4 µmol/L"', holding('creatinine', 80.4, 'si'), printed('creatinine', 80, 'micromol/L'), 'si', both('80.0', '80.4 µmol/L')],
    ['creatinine printed 80 "umol/L", µ written u: "80.0" beside "80.4 µmol/L"', holding('creatinine', 80.4, 'si'), printed('creatinine', 80, 'umol/L'), 'si', both('80.0', '80.4 µmol/L')],
    ['a whole printed "3" over a saved 2.96, the grid\'s "3.0": "3.00" beside "2.96 mmol/L"', holding('ldl', 2.96, 'si'), ldl(3), 'si', both('3.00', '2.96 mmol/L')],
    ['Lp(a) printed 50 "mg/L" is 5 mg/dL, no match for a saved 50.0 mg/dL: the iPhone "50" beside "50.0 mg/dL"', holding('lpa', toCanonicalValue('lpa', 50, 'conventional'), 'conventional'), printed('lpa', 50, 'mg/L'), 'conventional', both('5.0', '50.0 mg/dL', ['50', '50.0 mg/dL'])],
  ] as const)('%s; the text the input shows, committed, is no edit', (_, record, value, unit, want) => {
    expect(pairs(sides(record, value, unit))).toEqual(want);
  });
  const aliases = Object.entries(UNIT_ALIASES).flatMap(([m, t]) => Object.entries(t!).filter(([, a]) => !a.scale).map(([u, a]) => [m as MetricType, u, a.system] as const));
  it.each(aliases)('%s printed in "%s" (%s), a table spelling, saved a third of a step above: both show one place finer, which the input commits as no edit', (metric, unit, system) => {
    const { decimalPlaces: { [system]: dp }, validationRange: { [system]: r }, label } = UNIT_DEFS[metric];
    const number = Number(((r.min + r.max) / 2).toFixed(dp)), held = number + 10 ** -dp / 3, record = holding(metric, toCanonicalValue(metric, held, system), system);
    expect(pairs(sides(record, printed(metric, number, unit), system))).toEqual(both(number.toFixed(dp + 1), `${held.toFixed(dp + 1)} ${label[system]}`));
  });
  it('the web view\'s own `value` stays the printed number; its `shown`, like the list\'s input, is finer', () => expect(sides(holding('ldl', ldl131, 'si'), ldl(3.4), 'si').printed).toBe('3.4'));
  it('an equal value is no conflict; an edit equal to the saved value is one (AC3) and reads "3.40" twice, the report\'s "< 0.6" sign gone with the edit', () => {
    expect(pairs(sides(holding('ldl', 3.4, 'si'), ldl(3.4), 'si'))).toEqual({ list: undefined, view: undefined, phone: undefined });
    expect(pairs(sides(holding('ldl', 3.4, 'si'), ldl(0.6, { comparator: '<' }), 'si', { v0: 3.4 }))).toEqual(both('3.40', '3.40 mmol/L'));
  });
  it('the web keeps the grid\'s format while the row holds typed text, which its input shows, and "131.5x" fixed to "131.5" in US units is no edit; the iPhone takes no typed text', () =>
    expect([pairs(sides(holding('ldl', ldl131, 'si'), ldl(3.4), 'si', {}, { v0: { text: '3..1', unit: 'si' } })), sides(holding('ldl', ldl131, 'conventional'), ldl(3.4), 'conventional', {}, { v0: { text: '131.5x', unit: 'conventional' } }).retype('131.5')]).toEqual([both('3.4', '3.4 mmol/L', ['3.40', '3.39 mmol/L']), {}]));
  it('LDL "131.5x" held in mg/dL, shown in mmol/L, fixed to the finer "131.5": no edit', () => expect(sides(holding('ldl', ldl131, 'si'), ldl(3.4), 'si', {}, { v0: { text: '131.5x', unit: 'conventional' } }).retype('131.5')).toEqual({}));
  it('Lp(a) 498.34 nmol/L over a saved 124.5 (498 in mg/L), held in nmol/L, shown in mg/L, fixed to "498.3": an edit, also when a screen hands the saved side in mg/L', () => {
    const lp = sides(holding('lpa', 124.5, 'si'), lpa(498.34), 'mg/L', {}, { v0: { text: '498x', unit: 'nmol/L' } });
    expect([lp.list, lp.retype('498.3'), lp.retype('498.3', { text: '498', unit: 'mg/L', value: 498, comparator: null })]).toEqual([['1993', '498 mg/L'], { v0: 498.3 }, { v0: 498.3 }]);
  });
  it('the same number in two units is no match: Lp(a) 124.5 nmol/L saved, record in mg/L, shows "498 mg/L" beside a printed "498" nmol/L', () =>
    expect(sides(holding('lpa', 124.5, 'si', 'mg/L'), lpa(498), 'mg/L').phone).toEqual(['498', '498 mg/L']));
});
