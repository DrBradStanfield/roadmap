/**
 * Per-row refusal (US-13 AC27, Brad 2026-11-26: "per-row refusal in the shared engine for both, with the refused row
 * shown"): a readable number out of its range no longer blocks Save. Save writes every other row and refuses that one,
 * which stays on the list with its range words (web) and the write's words (phone). Text that is no number still blocks
 * (AC5, AC12). A blood pressure is one reading: a half refused takes its report's other half of that day with it, in the
 * write's approved words (US-02 AC16). Synthetic values only.
 */
import { describe, expect, it } from 'vitest';
import { core, DAY, EMPTY, NOW, recordWith } from './import-review.test-helpers';
import { IMPORT_REVIEW_TEXT, NOT_SAVED_TEXT } from './import-review';
import type { UnifiedExtractionResult } from './lab-extraction';
import { NUMERIC_SYNTAX_GUIDANCE } from './cell-input';
import { METRIC_LABELS } from './mappings';
import { PRESSURE_NEEDS_BOTH } from './pressure-halves';
import type { RoadmapFile } from './roadmap-file';
import { NO_CHOICES, type ChoiceChange } from './upload-choices';
import { transition, type UploadState } from './upload-flow';
import { uploadList } from './upload-list';
import { reviewedWrites, uploadReview } from './upload-review';
import { uploadSave } from './upload-save';
import { FIX_ERRORS_TEXT, UPLOAD_TEXT } from './upload-text';
import { PRESSURE_ORDER } from './validation';
import { uploadView } from './upload-view';

type Open = Extract<UploadState, { phase: 'open' }>;
const labRead = (id: string, over: Partial<UnifiedExtractionResult>): Open['files'][number] => ({
  id, name: `${id}.pdf`, bytes: 1, hash: `h-${id}`, pages: { count: 1, truncated: false },
  status: { s: 'read', extraction: { classification: 'lab_report', reportDate: DAY, values: [], additionalValues: [], unrecognized: [], document: null, ...over }, choices: NO_CHOICES },
});
const open = (files: Open['files']): Open => ({ phase: 'open', platform: 'web', run: 1, files, started: NOW, firstRead: NOW });
const si = () => 'si' as const;
const chose = (s: UploadState, change: ChoiceChange) => transition(s, { type: 'chose', id: 'f0', change, now: NOW }).state;
const see = (s: UploadState, record: RoadmapFile = EMPTY) => {
  const review = uploadReview(s, record, NOW);
  return { review, list: uploadList(s, record, NOW, review, si), view: uploadView(s, record, NOW, review, false, si) };
};
const off = { stopped: () => false, holds: () => false, original: () => null, mimeType: () => '', write: async () => {}, now: () => NOW };
const outcomeOf = async (s: UploadState, record: RoadmapFile = EMPTY) => {
  const saving = transition(s, { type: 'saveStarted', reviewed: reviewedWrites(uploadReview(s, record, NOW)) }).state;
  const out = await uploadSave(saving, record, NOW, false, off);
  return out.ok ? { ...out.commit(record), message: null } : { file: null, outcome: null, message: out.message };
};
const save = async (s: UploadState) => {
  const { file, outcome, message } = await outcomeOf(s);
  if (!file || !outcome) return { refused: message, wrote: [] as string[], values: 0 };
  return { refused: null, wrote: file.labValues.filter((r) => r.status === 'active').map((r) => r.metricName), values: outcome.values };
};
/** The done screen's lines for a Save of `s`. */
const doneLines = async (s: UploadState) => {
  const { outcome } = await outcomeOf(s);
  const done: UploadState = { ...(s as Open), phase: 'done', outcome: outcome! };
  return see(done).view.done!.notSaved;
};
/** The blood pressure halves active after a Save of `s`, as `metric day value`. */
const pressures = async (s: UploadState, record: RoadmapFile = EMPTY) => {
  const { file } = await outcomeOf(s, record);
  return (file ?? record).measurements.filter((m) => m.status === 'active').map((m) => `${m.metricType} ${m.recordedAt.slice(0, 10)} ${m.value}`).sort();
};
const phoneError = (view: ReturnType<typeof see>['view'], ref: string) => {
  const unsure = view.sections.find((x) => x.kind === 'unsure');
  return unsure && 'rows' in unsure ? unsure.rows.find((r) => r.ref === ref)?.error ?? null : null;
};
const half = (metric: 'systolic_bp' | 'diastolic_bp', value: number, recordedAt?: string) =>
  core({ metric, valueSI: value, displayValue: value, displayUnit: 'mmHg', ...(recordedAt ? { recordedAt } : {}) });
const bp = (systolic: number, diastolic: number, recordedAt?: string) => [half('systolic_bp', systolic, recordedAt), half('diastolic_bp', diastolic, recordedAt)];
const COLUMN = '2026-09-15';

// An LDL and an HbA1c from one report on one day: the LDL is the row each case puts out of range.
const report = (ldlSI: number) => open([labRead('f0', { values: [
  core({ valueSI: ldlSI, displayValue: ldlSI }),
  core({ metric: 'hba1c', valueSI: 40, displayValue: 40, displayUnit: 'mmol/mol' }),
] })]);

describe('US-13 AC27: a readable number out of range is refused alone; Save writes the rest', () => {
  it.each<[string, UploadState]>([
    ['read out of range', report(500)],
    ['edited out of range', chose(report(3.1), { edit: 'v0', value: 500 })],
    ['typed out of range', chose(report(3.1), { typed: 'v0', text: '500', unit: 'si' })],
  ])('%s: Save is open, counts one value, and writes the HbA1c alone', async (_, s) => {
    const { list, view } = see(s);
    expect(view.save).toMatchObject({ enabled: true, why: null, blockers: [], label: IMPORT_REVIEW_TEXT.save(1) });
    // The refused row stays on the list, ticked, with the range words it showed before (web).
    expect(list.rows[0]).toMatchObject({ key: 'f0:v0', ticked: true, typed: null, status: { kind: 'refused' }, caption: 'Max 12.9 mmol/L', error: 'Max 12.9 mmol/L', saves: false, attention: true });
    expect(list.rows[1]).toMatchObject({ key: 'f0:v1', status: { kind: 'saves' }, saves: true, error: null });
    // The phone's row keeps the write's own words.
    expect(phoneError(view, 'v0')).toEqual(expect.any(String));
    expect(await save(s)).toEqual({ refused: null, wrote: ['hba1c'], values: 1 });
  });

  it('text that is no number still blocks Save (AC5, AC12), beside a refused row that does not', async () => {
    const s = chose(report(500), { typed: 'v1', text: 'abc', unit: 'si' });
    const { list, view } = see(s);
    expect(list.rows.map((r) => r.status.kind)).toEqual(['refused', 'error']);
    expect(list.rows[1].error).toBe(NUMERIC_SYNTAX_GUIDANCE);
    expect(view.save).toMatchObject({ enabled: false, why: FIX_ERRORS_TEXT, blockers: [{ why: FIX_ERRORS_TEXT, at: 'f0:v1' }] });
    expect((await save(s)).refused).toBe(FIX_ERRORS_TEXT);
  });

  it('cleared, the refused row says nothing more and Save still writes the rest', async () => {
    const s = chose(report(500), { tick: 'v0', on: false });
    expect(see(s).list.rows[0]).toMatchObject({ status: { kind: 'cleared' }, ticked: false });
    expect(await save(s)).toEqual({ refused: null, wrote: ['hba1c'], values: 1 });
  });

  it('every row out of range: Save stays drawn and off, saying there is nothing new to save, and writes nothing', async () => {
    const s = open([labRead('f0', { values: [core({ valueSI: 500, displayValue: 500 }), core({ metric: 'hba1c', valueSI: 900, displayValue: 900, displayUnit: 'mmol/mol' })] })]);
    const { list, view } = see(s);
    expect(list.rows.map((r) => r.status.kind)).toEqual(['refused', 'refused']);
    expect(view.save).toMatchObject({ enabled: false, why: UPLOAD_TEXT.saveNothing, blockers: [], label: IMPORT_REVIEW_TEXT.save(0) });
  });
});

describe('US-13 AC27: a blood pressure is one reading; no half is saved without the other', () => {
  it.each<[string, Open['files'], string[], string[]]>([
    ['top number out of range: the bottom is refused with it', [labRead('f0', { values: bp(400, 80) })], ['refused', 'refused'], []],
    ['bottom number out of range: the top is refused with it', [labRead('f0', { values: bp(120, 300) })], ['refused', 'refused'], []],
    ['the pair the wrong way up: both refused, as before', [labRead('f0', { values: bp(70, 90) })], ['refused', 'refused'], []],
    ['a good pair saves whole', [labRead('f0', { values: bp(120, 80) })], ['saves', 'saves'], [`diastolic_bp ${DAY} 80`, `systolic_bp ${DAY} 120`]],
    ['another day of the same report is its own pair', [labRead('f0', { values: [...bp(400, 80), ...bp(120, 80, COLUMN)] })], ['refused', 'refused', 'saves', 'saves'], [`diastolic_bp ${COLUMN} 80`, `systolic_bp ${COLUMN} 120`]],
    // A report's pair with one half out leaves its good half out; another report's lone half that day then has no pair.
    ['one report\'s pair with the top out, another report\'s top alone, one day: nothing saved', [labRead('f0', { values: bp(400, 80) }), labRead('f1', { values: bp(120, 80).slice(0, 1) })], ['refused', 'refused', 'refused'], []],
    ['halves split over two reports on one day: refused together', [labRead('f0', { values: bp(400, 80).slice(0, 1) }), labRead('f1', { values: bp(400, 80).slice(1) })], ['refused', 'refused'], []],
    // A report that repeats a half on one day: the half's pair is the reading that lands, so the good pair saves.
    ['a repeated top number, one out of range: the good pair saves', [labRead('f0', { values: [...bp(400, 80), half('systolic_bp', 120)] })], ['refused', 'saves', 'saves'], [`diastolic_bp ${DAY} 80`, `systolic_bp ${DAY} 120`]],
  ])('%s', async (_, files, statuses, written) => {
    const s = open(files);
    const { list, view } = see(s);
    expect(list.rows.map((r) => r.status.kind)).toEqual(statuses);
    if (statuses.every((k) => k === 'refused')) expect(view.save).toMatchObject({ enabled: false, why: UPLOAD_TEXT.saveNothing, blockers: [] });
    expect(await pressures(s)).toEqual(written);
  });

  it('the other half shows the approved words on the list and the phone\'s row; with an LDL to save, Save writes the LDL alone', async () => {
    const s = open([labRead('f0', { values: [...bp(400, 80), core({})] })]);
    const { list, view } = see(s);
    expect(list.rows[1]).toMatchObject({ key: 'f0:v1', status: { kind: 'refused' }, error: PRESSURE_NEEDS_BOTH, caption: PRESSURE_NEEDS_BOTH, saves: false });
    expect(phoneError(view, 'v1')).toBe(PRESSURE_NEEDS_BOTH);
    expect(view.save).toMatchObject({ enabled: true, label: IMPORT_REVIEW_TEXT.save(1) });
    expect(await pressures(s)).toEqual([]);
    expect(await save(s)).toMatchObject({ wrote: ['ldl'], values: 1 });
  });

  it('a correction: Replace on both halves of a held pair, the top out of range, leaves the held pair as it was', async () => {
    const record = recordWith([{ kind: 'measurement', metricType: 'systolic_bp', value: 120 }, { kind: 'measurement', metricType: 'diastolic_bp', value: 80 }]);
    const id = (metric: string) => record.measurements.find((m) => m.metricType === metric)!.id;
    let s: UploadState = open([labRead('f0', { values: bp(400, 85) })]);
    s = chose(s, { replace: 'v0', correctsId: id('systolic_bp') });
    s = chose(s, { replace: 'v1', correctsId: id('diastolic_bp') });
    const { list, view } = see(s, record);
    expect(list.rows.map((r) => r.status.kind)).toEqual(['refused', 'refused']);
    expect(list.rows[1]).toMatchObject({ error: PRESSURE_NEEDS_BOTH });
    expect(view.save).toMatchObject({ enabled: false, why: UPLOAD_TEXT.saveNothing });
    expect(await pressures(s, record)).toEqual([`diastolic_bp ${DAY} 80`, `systolic_bp ${DAY} 120`]);
  });
});

describe('US-13 AC27: the done screen names each row the list refused, as it names the commit\'s refusals', () => {
  it('an out-of-range value, a half it took with it, and a pair the wrong way up', async () => {
    expect(await doneLines(report(500))).toEqual([`${METRIC_LABELS.ldl}: ${NOT_SAVED_TEXT.misread}`]);
    expect(await doneLines(open([labRead('f0', { values: [...bp(400, 80), core({})] })]))).toEqual([`${METRIC_LABELS.systolic_bp}: ${NOT_SAVED_TEXT.misread}`, PRESSURE_NEEDS_BOTH]);
    expect(await doneLines(open([labRead('f0', { values: [...bp(70, 90), core({})] })]))).toEqual([
      `Blood pressure not saved: ${PRESSURE_ORDER[0].toLowerCase()}${PRESSURE_ORDER.slice(1)} Check the report, then enter it again.`]);
  });

  it('the usage codes stay the commit\'s own: rows the list refused were never sent', async () => {
    const { outcome } = await outcomeOf(report(500));
    expect(outcome).toMatchObject({ values: 1, refused: [{ label: METRIC_LABELS.ldl, reason: 'misread' }] });
    expect(outcome).not.toHaveProperty('refusedCodes');
  });
});

describe('US-13 AC27: a retry after a failed Save writes something or waits', () => {
  it('every ticked row refused: Save stays off, saying there is nothing new to save; with something to write, it is offered', () => {
    const failed: UploadState = { ...report(500), files: [labRead('f0', { values: [core({ valueSI: 500, displayValue: 500 })] })], phase: 'saveFailed', attempt: 1, message: 'The cloud refused the write.' };
    expect(see(failed).view.save).toMatchObject({ enabled: false, why: UPLOAD_TEXT.saveNothing, error: 'The cloud refused the write.' });
    const some: UploadState = { ...report(500), phase: 'saveFailed', attempt: 1, message: 'The cloud refused the write.' };
    expect(see(some).view.save).toMatchObject({ enabled: true, why: null });
  });
});
