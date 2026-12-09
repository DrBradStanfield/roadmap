// The record's screening test history: one append-only row per test (roadmap-file.ts FileScreeningTest), beside
// the scalar answers in `screenings` that the plan reads. Recording a test writes both: the scalars through the
// form's own writer (saveRecordScreening, so the plan, its clears and resets behave as the form's), then one row.
// The plan never reads the rows. A reader of the history also shows the current scalar test when no row matches
// it (a file from before the rows, or an edit by the form or an older build), so nothing the user saw disappears.
import { monthLabel } from './colonoscopy-schedule';
import { fileScreeningRows } from './file-inputs';
import { readScreening } from './input-form';
import { newId, stampUpdatedAt } from './record-edits';
import { saveRecordScreening } from './record-writes';
import type { FileScreeningTest, RoadmapFile, ScreeningTestId } from './roadmap-file';
import { screeningsToInputs } from './screening-inputs';
import { ruleOf } from './screening-rules';

export interface ScreeningTest {
  screening: ScreeningTestId;
  /** A choice option value that is a test (one with a repeat interval), e.g. 'fit_annual'. */
  method: string;
  /** YYYY-MM. */
  date: string;
  /** A result option value; null or '' when none was given. Prostate has no result question. */
  result: string | null;
}

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

type Option = { value: string; label: string; months?: number };
const methodsOf = (s: ScreeningTestId) => (ruleOf(s).choice.options as readonly Option[]).filter((o) => o.months !== undefined);
const resultsOf = (s: ScreeningTestId) => (ruleOf(s).result?.options ?? []) as readonly Option[];

/** Whether `test` names a method, a month and a result the screening offers. */
export function isScreeningTest(test: ScreeningTest): boolean {
  const rule = ruleOf(test.screening);
  if (!rule?.dateKey || !methodsOf(test.screening).some((o) => o.value === test.method) || !MONTH.test(test.date)) return false;
  return !test.result || resultsOf(test.screening).some((o) => o.value === test.result);
}

/**
 * Record one screening test at `now`. The scalars are written as the form writes the same answers, in its order:
 * the method, the month, then the result (a missing result clears the held one, as a new test has none yet).
 * Then the history: the same (screening, method, date) with the same result adds nothing; with another result it
 * is a correction (a new row with `correctsId`, the old one flipped to entered-in-error); otherwise a new row.
 * A test the screening does not offer returns the file unchanged.
 */
export function recordScreeningTest(file: RoadmapFile, test: ScreeningTest, now: string): RoadmapFile {
  if (!isScreeningTest(test)) return file;
  const next = writeScalars(file, test, now);
  const held = activeIn(next, test);
  if (held && held.result === (test.result || null)) return next;
  return appendRow(next, test, held ? [held] : [], now);
}

/**
 * Correct one test by id: a new row with `correctsId`, the old one flipped to entered-in-error. An active row
 * already in the corrected test's slot is flipped too, as the new row supersedes it. When the old row is the test
 * the scalars show, they are rewritten to the corrected test through the form path. A null id corrects the
 * scalars' own test that no row holds (a derived entry): the form path plus one new row, as recordScreeningTest.
 * An unknown id, a row already corrected, an unchanged test, or a test the screening does not offer returns the
 * file unchanged.
 */
export function correctScreeningTest(file: RoadmapFile, id: string | null, test: ScreeningTest, now: string): RoadmapFile {
  if (!isScreeningTest(test)) return file;
  if (id === null) return recordScreeningTest(file, test, now);
  const old = file.screeningHistory.find((r) => r.id === id && r.status === 'active');
  if (!old || old.screening !== test.screening) return file;
  if (old.method === test.method && old.date === test.date && old.result === (test.result || null)) return file;
  const taken = activeIn(file, test);
  // The scalars follow when they show the corrected row, or the row its new slot replaces.
  const next = isCurrent(file, old) || (taken && isCurrent(file, taken)) ? writeScalars(file, test, now) : file;
  return appendRow(next, test, taken && taken.id !== old.id ? [old, taken] : [old], now);
}

/**
 * Retract one test by id: the row is flipped to entered-in-error, nothing appended. When it is the test the
 * scalars show, they move to the newest remaining active test, or are cleared through the form path when none
 * is left. A null id retracts the scalars' own test that no row holds (a derived entry) the same way.
 * An unknown id, a row already flipped, or a null id with no derived entry returns the file unchanged.
 */
export function retractScreeningTest(file: RoadmapFile, screening: ScreeningTestId, id: string | null, now: string): RoadmapFile {
  const row = id === null ? undefined : file.screeningHistory.find((r) => r.id === id && r.status === 'active' && r.screening === screening);
  if (id !== null && !row) return file;
  const current = currentTest(file, screening);
  if (id === null && (!current || activeIn(file, { screening, ...current }))) return file;
  if (row && !isCurrent(file, row)) return flip(file, [row], now);
  const next = row ? flip(file, [row], now) : file;
  const newest = next.screeningHistory.filter((r) => r.screening === screening && r.status === 'active')
    .sort((a, b) => cmpDesc(a.date, b.date) || cmpDesc(a.createdAt, b.createdAt))[0];
  if (newest) return writeScalars(next, newest, now);
  const rule = ruleOf(screening);
  const cleared = saveRecordScreening(next, rule.choice.key, '', now);
  // Prostate's choice clears no date: clear any date still held.
  return readScreening(answersOf(cleared), rule.dateKey!) ? saveRecordScreening(cleared, rule.dateKey!, '', now) : cleared;
}

/** The scalars of one test, written as the form writes method, month and result in turn; a missing result clears the held one. */
function writeScalars(file: RoadmapFile, test: ScreeningTest, now: string): RoadmapFile {
  const rule = ruleOf(test.screening);
  let next = saveRecordScreening(file, rule.choice.key, test.method, now);
  next = saveRecordScreening(next, rule.dateKey!, test.date, now);
  return rule.result ? saveRecordScreening(next, rule.result.key, test.result || '', now) : next;
}

/** The active row in a test's slot (screening, method, date), if any. */
function activeIn(file: RoadmapFile, test: Pick<ScreeningTest, 'screening' | 'method' | 'date'>): FileScreeningTest | undefined {
  return file.screeningHistory.find((r) => r.status === 'active' && r.screening === test.screening && r.method === test.method && r.date === test.date);
}

function flip(file: RoadmapFile, rows: readonly FileScreeningTest[], now: string): RoadmapFile {
  const ids = new Set(rows.map((r) => r.id));
  const screeningHistory = file.screeningHistory.map((r) => (ids.has(r.id) && r.status === 'active' ? { ...r, status: 'entered-in-error' as const } : r));
  return stampUpdatedAt({ ...file, screeningHistory }, now);
}

/** Append one active row for `test`, flipping `replaced`; the first replaced is the row it corrects. */
function appendRow(file: RoadmapFile, test: ScreeningTest, replaced: readonly FileScreeningTest[], now: string): RoadmapFile {
  const row: FileScreeningTest = {
    id: newId(), screening: test.screening, method: test.method, date: test.date, result: test.result || null,
    createdAt: now, status: 'active', correctsId: replaced[0]?.id ?? null,
  };
  const flipped = flip(file, replaced, now);
  // Stamped after the append, so the first row lifts the copy to version 4 before any save.
  return stampUpdatedAt({ ...flipped, screeningHistory: [...flipped.screeningHistory, row] }, now);
}

const answersOf = (file: RoadmapFile) => screeningsToInputs(fileScreeningRows(file.screenings), new Date(file.meta.updatedAt));
const cmpDesc = (a: string, b: string) => (a < b ? 1 : a > b ? -1 : 0);

/** The test the scalars show (method and month), or null when they hold none. */
function currentTest(file: RoadmapFile, screening: ScreeningTestId): { method: string; date: string } | null {
  const rule = ruleOf(screening);
  const answers = answersOf(file);
  const method = readScreening(answers, rule.choice.key);
  const date = rule.dateKey ? readScreening(answers, rule.dateKey) : '';
  return method && method !== rule.notStarted && MONTH.test(date) ? { method, date } : null;
}

function isCurrent(file: RoadmapFile, row: FileScreeningTest): boolean {
  const current = currentTest(file, row.screening);
  return current !== null && current.method === row.method && current.date === row.date;
}

export interface ScreeningHistoryEntry {
  /** The row's id; null for the current scalar test that no row holds (`derived`). */
  id: string | null;
  method: string;
  methodLabel: string;
  date: string;
  /** 'Sep 2025'. */
  dateLabel: string;
  result: string | null;
  resultLabel: string | null;
  /** True for the scalar answers shown as an entry: not written to the file. */
  derived: boolean;
}

/**
 * One screening's tests, newest month first (then newest written): the active rows, plus the current scalar test
 * when no active row has its method and month. Where a row has them, the scalar result is shown on it: the
 * scalars are the current answer, and the form or an older build may have changed the result since the row.
 */
export function screeningHistory(file: RoadmapFile, screening: ScreeningTestId): ScreeningHistoryEntry[] {
  const rule = ruleOf(screening);
  const scalarResult = (rule.result && readScreening(answersOf(file), rule.result.key)) || null;
  const current = currentTest(file, screening);

  const rows = (file.screeningHistory ?? []).filter((r) => r.screening === screening && r.status === 'active');
  const entries = rows.map((r) => {
    const isCurrent = current !== null && r.method === current.method && r.date === current.date;
    return entry(screening, r.id, r.method, r.date, isCurrent ? scalarResult : r.result, false, r.createdAt);
  });
  if (current && !rows.some((r) => r.method === current.method && r.date === current.date)) {
    entries.push(entry(screening, null, current.method, current.date, scalarResult, true, ''));
  }
  return entries
    .sort((a, b) => cmpDesc(a.date, b.date) || cmpDesc(a.at, b.at))
    .map(({ at: _at, ...e }) => e);
}

function entry(screening: ScreeningTestId, id: string | null, method: string, date: string, result: string | null, derived: boolean, at: string) {
  const [year, month] = date.split('-').map(Number);
  return {
    id, method, methodLabel: methodsOf(screening).find((o) => o.value === method)?.label ?? method,
    date, dateLabel: monthLabel(new Date(year, month - 1)),
    result, resultLabel: result === null ? null : resultsOf(screening).find((o) => o.value === result)?.label ?? result,
    derived, at,
  };
}
