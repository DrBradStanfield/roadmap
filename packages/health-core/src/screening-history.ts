// The record's screening test history: one append-only row per test (roadmap-file.ts FileScreeningTest), beside
// the scalar answers in `screenings` that the plan reads. The one rule (US-77 AC10): after any history write
// (record, correct, retract) the scalars hold the NEWEST ACTIVE test by (date desc, createdAt desc), and they are
// rewritten only when that test's (method, date, result) differs from what they hold, field by field through the
// form's own writer (saveRecordScreening). So adding or editing an older test never touches the scalars or any
// follow-up answer. When the newest test changes to a DIFFERENT test, the form path's clears apply: follow-up
// answers belong to the test they were given for. Before any write, the scalars' own test is adopted into the
// history when no active row represents it exactly (a file from before the rows, or a test or result edited on the
// web's form), so it is never lost. The plan never reads the rows.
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
 * Record one screening test at `now`: the scalars' test is adopted first, then the row is appended (the same slot
 * with the same result adds nothing; with another result it is a correction), then the scalars follow the newest
 * active test. A test the screening does not offer returns the file unchanged.
 */
export function recordScreeningTest(file: RoadmapFile, test: ScreeningTest, now: string): RoadmapFile {
  if (!isScreeningTest(test)) return file;
  const next = adopt(file, test.screening, now);
  const held = activeIn(next, test);
  const written = held && held.result === (test.result || null) ? next : appendRow(next, test, held ? [held] : [], now);
  return reconcile(written, test.screening, now);
}

/**
 * Correct one test by id: a new row with `correctsId`, the old one flipped to entered-in-error; an active row
 * already in the corrected test's slot is flipped too. "Unchanged" is judged against the test as shown (the
 * scalars' result on the current row, by adopting it first). A null id corrects the scalars' own test that no row
 * held. Then the scalars follow the newest active test. An unknown id, a row already corrected, an unchanged test,
 * or a test the screening does not offer returns the file unchanged.
 */
export function correctScreeningTest(file: RoadmapFile, id: string | null, test: ScreeningTest, now: string): RoadmapFile {
  if (!isScreeningTest(test)) return file;
  const adopted = adopt(file, test.screening, now);
  const old = rowFor(adopted, file, test.screening, id);
  if (!old) return file;
  if (old.method === test.method && old.date === test.date && old.result === (test.result || null)) return adopted === file ? file : reconcile(adopted, test.screening, now);
  const taken = activeIn(adopted, test);
  const written = appendRow(adopted, test, taken && taken.id !== old.id ? [old, taken] : [old], now);
  return reconcile(written, test.screening, now);
}

/**
 * Retract one test by id: the row is flipped to entered-in-error, nothing appended. A null id retracts the scalars'
 * own test that no row held (adopted first, then flipped). Then the scalars follow the newest active test, or are
 * cleared through the form path when none is left. An unknown id, a row already flipped, or a null id with no
 * scalar test returns the file unchanged.
 */
export function retractScreeningTest(file: RoadmapFile, screening: ScreeningTestId, id: string | null, now: string): RoadmapFile {
  const adopted = adopt(file, screening, now);
  const row = rowFor(adopted, file, screening, id);
  if (!row) return file;
  return reconcile(flip(adopted, [row], now), screening, now);
}

/**
 * The active row `id` names, in the adopted copy. Adopting can correct that row (the form changed its result): its
 * correction stands for it. A null id names the scalars' own test, which adopting has written as a row.
 */
function rowFor(adopted: RoadmapFile, original: RoadmapFile, screening: ScreeningTestId, id: string | null): FileScreeningTest | undefined {
  if (id === null) {
    const derived = scalarTest(original, screening);
    const held = derived && original.screeningHistory.some((r) => r.status === 'active' && sameTest(r, derived));
    return derived && !held ? activeIn(adopted, derived) : undefined;
  }
  const row = adopted.screeningHistory.find((r) => r.id === id && r.screening === screening);
  if (row?.status === 'active') return row;
  const wasActive = original.screeningHistory.some((r) => r.id === id && r.status === 'active' && r.screening === screening);
  return wasActive ? adopted.screeningHistory.find((r) => r.correctsId === id && r.status === 'active') : undefined;
}

/** The scalars' own test into the history when no active row represents it exactly. */
function adopt(file: RoadmapFile, screening: ScreeningTestId, now: string): RoadmapFile {
  const test = scalarTest(file, screening);
  if (!test || !isScreeningTest(test)) return file;
  const held = activeIn(file, test);
  if (held && held.result === test.result) return file;
  return appendRow(file, test, held ? [held] : [], now);
}

/** The one rule: the scalars hold the newest active test, rewritten only where they differ; none left clears them. */
function reconcile(file: RoadmapFile, screening: ScreeningTestId, now: string): RoadmapFile {
  const newest = newestActive(file, screening);
  if (newest) return writeScalars(file, newest, now);
  if (!scalarTest(file, screening)) return file;
  const rule = ruleOf(screening);
  const cleared = saveRecordScreening(file, rule.choice.key, '', now);
  // Prostate's choice clears no date: clear any date still held.
  return readScreening(answersOf(cleared), rule.dateKey!) ? saveRecordScreening(cleared, rule.dateKey!, '', now) : cleared;
}

function newestActive(file: RoadmapFile, screening: ScreeningTestId): FileScreeningTest | undefined {
  return file.screeningHistory.filter((r) => r.screening === screening && r.status === 'active')
    .sort((a, b) => cmpDesc(a.date, b.date) || cmpDesc(a.createdAt, b.createdAt))[0];
}

/** One test's scalars, each written through the form's writer only where it differs from what is held, in the
 *  form's order (method, month, result), read again after each write as a write can clear the next answer. */
function writeScalars(file: RoadmapFile, test: Pick<ScreeningTest, 'screening' | 'method' | 'date' | 'result'>, now: string): RoadmapFile {
  const rule = ruleOf(test.screening);
  const fields: Array<[string, string]> = [[rule.choice.key, test.method], [rule.dateKey!, test.date]];
  if (rule.result) fields.push([rule.result.key, test.result || '']);
  return fields.reduce((next, [key, value]) => ((readScreening(answersOf(next), key) || '') === value ? next : saveRecordScreening(next, key, value, now)), file);
}

/** The active row in a test's slot (screening, method, date), if any. */
function activeIn(file: RoadmapFile, test: Pick<ScreeningTest, 'screening' | 'method' | 'date'>): FileScreeningTest | undefined {
  return file.screeningHistory.find((r) => r.status === 'active' && r.screening === test.screening && r.method === test.method && r.date === test.date);
}

const sameTest = (row: FileScreeningTest, test: ScreeningTest) => row.screening === test.screening && row.method === test.method && row.date === test.date && row.result === test.result;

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

/** The test the scalars show (method, month and result), or null when they hold none. */
function scalarTest(file: RoadmapFile, screening: ScreeningTestId): ScreeningTest | null {
  const current = currentTest(file, screening);
  if (!current) return null;
  const rule = ruleOf(screening);
  return { screening, ...current, result: (rule.result && readScreening(answersOf(file), rule.result.key)) || null };
}

/** The test the scalars show (method and month), or null when they hold none. */
function currentTest(file: RoadmapFile, screening: ScreeningTestId): { method: string; date: string } | null {
  const rule = ruleOf(screening);
  const answers = answersOf(file);
  const method = readScreening(answers, rule.choice.key);
  const date = rule.dateKey ? readScreening(answers, rule.dateKey) : '';
  return method && method !== rule.notStarted && MONTH.test(date) ? { method, date } : null;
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
