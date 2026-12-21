// The record's screening test history: one append-only row per test (roadmap-file.ts FileScreeningTest), beside
// the scalar answers in `screenings` that every plan reads and every form writes. The scalars are the only authority
// for the current test; the rows are a log (US-77 AC10). The one invariant: after a history write, the scalars' test
// has an active row. Every writer runs: adopt (the scalars' test into the log when no active row holds it exactly, a
// correction when a row holds its slot under another result; a row in another slot is never flipped), the row change,
// then the scalars:
//  - an edit of the current test (the written row corrects the current row, or takes its slot) is the person's word
//    about it: it stays current wherever its month falls. It writes only the keys the person changed, judged against
//    what they were shown before the edit (method, month, and the result the form shows), in the form's order; a
//    cleared result writes ''. Nothing read after the writes decides a write. The row then carries what the scalars
//    show, so history and scalars agree (a month fixed back under its follow-up shows the stored result again);
//  - the current row is retracted, or there is no current test (the form says "Not yet started", say): the newest
//    active row becomes current, or none and the scalars clear;
//  - the write recorded a new test that is later, or in the current month by another method: it becomes current.
// Anything else writes nothing to the scalars. A new test (the last two cases) is written as the form writes a new
// answer: method and month where they differ, then the result always, so the form's clears run. Only a screening
// whose test has a result keeps a history; prostate records a discussion. Consequences, by ruling: after a web date
// correction or a merge the scalars may be older than an active row (rows never overrule them); falling back to an
// older abnormal test after a retract cannot restore follow-up answers a later result cleared, so the plan asks again.
// Known race: one device adopting and retracting while another adopts the same legacy test can leave the scalars
// cleared beside an active row (screening-history.test.ts pins it). The plan never reads the rows.
import { monthLabel, shownColorectalResult } from './colonoscopy-schedule';
import { fileScreeningRows } from './file-inputs';
import { readScreening } from './input-form';
import { rowIsNewer } from './merge-rows';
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
  /** A result option value; null or '' when none was given. */
  result: string | null;
}

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
/** A stored test date's month: an upload may write a day (YYYY-MM-DD); the test is its month. */
export const monthOf = (date: string) => date.replace(/^(\d{4}-\d{2})-\d{2}$/, '$1');

type Option = { value: string; label: string; months?: number };
const methodsOf = (s: ScreeningTestId) => (ruleOf(s).choice.options as readonly Option[]).filter((o) => o.months !== undefined);
const resultsOf = (s: ScreeningTestId) => (ruleOf(s).result?.options ?? []) as readonly Option[];

/** A screening that keeps a test history: its test has a method, a month and a result. Prostate records a discussion. */
export const keepsHistory = (s: ScreeningTestId) => !!ruleOf(s)?.dateKey && !!ruleOf(s).result;

/** The latest month a test can be in at `now`: today's month in the furthest-ahead zone (UTC+14), as screeningDate
 *  reads a "last done" date, so no phone's picker offers a month this refuses. */
const latestMonth = (now: string) => new Date(Date.parse(now) + 14 * 3600_000).toISOString().slice(0, 7);

/** Whether `test` names a method, a month no later than `now`'s and a result the screening offers. */
export function isScreeningTest(test: ScreeningTest, now: string): boolean {
  if (!keepsHistory(test.screening) || !methodsOf(test.screening).some((o) => o.value === test.method)) return false;
  if (!MONTH.test(test.date) || test.date > latestMonth(now)) return false;
  return !test.result || resultsOf(test.screening).some((o) => o.value === test.result);
}

/** Record one test at `now`: adopt, the row (the same slot with the same result adds nothing; another result is a
 *  correction), then follow. A test the screening does not offer returns the file unchanged. */
export function recordScreeningTest(file: RoadmapFile, test: ScreeningTest, now: string): RoadmapFile {
  if (!isScreeningTest(test, now)) return file;
  const adopted = adopt(file, test.screening, now);
  const held = activeIn(adopted, test);
  // The same test already held: nothing to append, but a non-current row recorded again may now be the newer test.
  if (held && held.result === (test.result || null)) return follow(adopted, adopted, test.screening, held, now);
  if (held && held.id === currentRow(adopted, test.screening)?.id) return editCurrent(adopted, test, [held], now);
  const written = appendRow(adopted, test, held ? [held] : [], now);
  return follow(adopted, written, test.screening, lastRow(written), now);
}

/** Correct one test by id: a new row with `correctsId`, the old one flipped; an active row already in the corrected
 *  test's slot is flipped too. Judged against the test as shown (adopting first). A null id names the scalars' own
 *  test, valid only when no active row held it. An edit of the current test writes the keys the person changed
 *  (editCurrent); any other correction leaves the scalars to follow. An unknown id, a row
 *  already corrected, or a test the screening does not offer returns the file unchanged; an unchanged test returns
 *  the adopted copy (the scalars' test written as a row, when none held it). A re-save of what the sheet now shows is
 *  a no-op; the same payload sent again after an edit moved the month past a follow-up (so the row now shows no
 *  result) is a new edit of the result, since the app sends what it shows. */
export function correctScreeningTest(file: RoadmapFile, id: string | null, test: ScreeningTest, now: string): RoadmapFile {
  if (!isScreeningTest(test, now)) return file;
  const adopted = adopt(file, test.screening, now);
  const old = rowFor(adopted, file, test.screening, id);
  if (!old) return file;
  if (old.method === test.method && old.date === test.date && old.result === (test.result || null)) return follow(adopted, adopted, test.screening, null, now);
  const taken = activeIn(adopted, test);
  const replaced = taken && taken.id !== old.id ? [old, taken] : [old];
  const cur = currentRow(adopted, test.screening);
  if (cur && old.id === cur.id) return editCurrent(adopted, test, replaced, now);
  // Another row moved onto the current test's slot: what the person changed is judged against that row as shown.
  if (cur && taken?.id === cur.id) return editCurrent(adopted, test, replaced, now, old);
  const written = appendRow(adopted, test, replaced, now);
  return follow(adopted, written, test.screening, lastRow(written), now);
}

/** Retract one test by id: the row is flipped to entered-in-error, nothing appended. A null id retracts the scalars'
 *  own test, valid only when no active row held it. Then follow. An unknown id, a row already flipped, or a null id
 *  that is not valid returns the file unchanged. */
export function retractScreeningTest(file: RoadmapFile, screening: ScreeningTestId, id: string | null, now: string): RoadmapFile {
  if (!keepsHistory(screening)) return file;
  const adopted = adopt(file, screening, now);
  const row = rowFor(adopted, file, screening, id);
  if (!row) return file;
  return follow(adopted, flip(adopted, [row], now), screening, null, now);
}

/** The active row `id` names in the adopted copy; adopting may have corrected it (a form result edit), and its
 *  correction then stands for it. A null id is the scalars' test, valid only when no active row held its month and
 *  method in the original file, as the reader shows a null id; adopting has written it as a row. */
function rowFor(adopted: RoadmapFile, original: RoadmapFile, screening: ScreeningTestId, id: string | null): FileScreeningTest | undefined {
  if (id === null) {
    const derived = scalarTest(original, screening);
    return derived && !activeIn(original, derived) ? activeIn(adopted, derived) : undefined;
  }
  const row = adopted.screeningHistory.find((r) => r.id === id && r.screening === screening);
  if (row?.status === 'active') return row;
  const wasActive = original.screeningHistory.some((r) => r.id === id && r.status === 'active' && r.screening === screening);
  return wasActive ? adopted.screeningHistory.find((r) => r.correctsId === id && r.status === 'active') : undefined;
}

/** The scalars' test into the log when no active row holds it exactly: a new row, or a correction of the row in its
 *  slot under another result. A row in another slot is never flipped. */
function adopt(file: RoadmapFile, screening: ScreeningTestId, now: string): RoadmapFile {
  const test = scalarTest(file, screening);
  if (!test || !isScreeningTest(test, now)) return file;
  const held = activeIn(file, test);
  if (held && held.result === test.result) return file;
  return appendRow(file, test, held ? [held] : [], now);
}

/** The active row holding the scalars' test, if any. */
function currentRow(file: RoadmapFile, screening: ScreeningTestId): FileScreeningTest | undefined {
  const current = scalarTest(file, screening);
  return current ? activeIn(file, current) : undefined;
}

/**
 * An edit of the current test (see the file's head): the keys the person changed, judged against the test as shown
 * before the edit (`shown`: the current test, or the row moved onto its slot), written in the form's order, a method
 * or month the scalars already hold left unwritten; then the row, as the scalars now show it, in place of `replaced`.
 */
function editCurrent(adopted: RoadmapFile, test: ScreeningTest, replaced: readonly FileScreeningTest[], now: string,
  shown: Pick<ScreeningTest, 'method' | 'date' | 'result'> = scalarTest(adopted, test.screening)!): RoadmapFile {
  const rule = ruleOf(test.screening);
  const held = answersOf(adopted);
  let next = adopted;
  if (test.method !== shown.method && readScreening(held, rule.choice.key) !== test.method) next = saveRecordScreening(next, rule.choice.key, test.method, now);
  if (test.date !== shown.date && monthOf(readScreening(held, rule.dateKey!)) !== test.date) next = saveRecordScreening(next, rule.dateKey!, test.date, now);
  if ((test.result || null) !== shown.result) next = saveRecordScreening(next, rule.result!.key, test.result || '', now);
  return appendRow(next, { ...test, result: shownResult(next, test.screening) }, replaced, now);
}

/**
 * Move the scalars only when the write concerns the current test (see the file's head). `before` is the adopted copy
 * (whose scalars' test has a row), `after` the copy with the row change, `written` the row the write appended.
 */
function follow(before: RoadmapFile, after: RoadmapFile, screening: ScreeningTestId, written: FileScreeningTest | null, now: string): RoadmapFile {
  const current = scalarTest(before, screening);
  const cur = current ? activeIn(before, current) : undefined;
  const stillCurrent = cur !== undefined && after.screeningHistory.some((r) => r.id === cur.id && r.status === 'active');
  let target: FileScreeningTest | undefined;
  if (!current || !stillCurrent) target = newest(after, screening, written);
  else if (written && (written.date > current.date || (written.date === current.date && written.method !== current.method))) target = written;
  else return after;
  if (target) return writeTarget(after, target, now);
  // Clearing the choice clears the month and the result chain too (input-form.ts screeningWrites, for every
  // screening that keeps a history).
  return current ? saveRecordScreening(after, ruleOf(screening).choice.key, '', now) : after;
}

/** The newest active row: by month, then the row just written, then merge's own order (createdAt, then id). */
function newest(file: RoadmapFile, screening: ScreeningTestId, written: FileScreeningTest | null): FileScreeningTest | undefined {
  return file.screeningHistory.filter((r) => r.screening === screening && r.status === 'active').reduce<FileScreeningTest | undefined>((best, r) => {
    if (!best || r.date > best.date) return r;
    if (r.date < best.date) return best;
    if (written && (r.id === written.id || best.id === written.id)) return r.id === written.id ? r : best;
    return rowIsNewer(r, best) ? r : best;
  }, undefined);
}

/** A new test written as the form writes a new answer: method and month where they differ, then the result always (a
 *  blank for none), so the form's clears run with the new month in place. */
function writeTarget(file: RoadmapFile, test: FileScreeningTest, now: string): RoadmapFile {
  const rule = ruleOf(test.screening);
  let next = file;
  // No test method stored (blank or "not yet started", as currentTest reads it): the test names the one behind a
  // stored date (an upload's day), which stays in its month.
  const stored = readScreening(answersOf(file), rule.choice.key);
  const naming = !methodsOf(test.screening).some((o) => o.value === stored);
  for (const [key, value] of [[rule.choice.key, test.method], [rule.dateKey!, test.date]] as const) {
    const held = readScreening(answersOf(next), key) || '';
    if (held !== value && !(naming && key === rule.dateKey && monthOf(held) === value)) next = saveRecordScreening(next, key, value, now);
  }
  return saveRecordScreening(next, rule.result!.key, test.result || '', now);
}

/** The active row in a test's slot (screening, method, date), if any. */
function activeIn(file: RoadmapFile, test: Pick<ScreeningTest, 'screening' | 'method' | 'date'>): FileScreeningTest | undefined {
  return file.screeningHistory.find((r) => r.status === 'active' && r.screening === test.screening && r.method === test.method && r.date === test.date);
}

const lastRow = (file: RoadmapFile) => file.screeningHistory[file.screeningHistory.length - 1];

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

/** The result the form shows for the scalars' test: colorectal's blank while a stored abnormal result belongs to an
 *  older test (shownColorectalResult), so no row is minted with a result the person did not give for that month. */
function shownResult(file: RoadmapFile, screening: ScreeningTestId): string | null {
  const rule = ruleOf(screening);
  if (!rule.result) return null;
  const answers = answersOf(file);
  return (screening === 'colorectal' ? shownColorectalResult(answers) : readScreening(answers, rule.result.key)) || null;
}

/** The test the scalars show (method, month and the result the form shows), or null when they hold none. */
function scalarTest(file: RoadmapFile, screening: ScreeningTestId): ScreeningTest | null {
  const current = currentTest(file, screening);
  return current ? { screening, ...current, result: shownResult(file, screening) } : null;
}

/** The test the scalars show (method and month), or null when they hold none. */
function currentTest(file: RoadmapFile, screening: ScreeningTestId): { method: string; date: string } | null {
  if (!keepsHistory(screening)) return null;
  const rule = ruleOf(screening);
  const answers = answersOf(file);
  const method = readScreening(answers, rule.choice.key);
  const date = monthOf(readScreening(answers, rule.dateKey!));
  return methodsOf(screening).some((o) => o.value === method) && MONTH.test(date) ? { method, date } : null;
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
  /** True for the scalars' test, the one the plan uses; at most one entry. */
  current: boolean;
}

/**
 * One screening's tests, newest month first (then newest written): the active rows, plus the current scalar test
 * when no active row has its method and month. Where a row has them, the scalar result is shown on it: the
 * scalars are the current answer, and the form or an older build may have changed the result since the row.
 */
export function screeningHistory(file: RoadmapFile, screening: ScreeningTestId): ScreeningHistoryEntry[] {
  if (!keepsHistory(screening)) return [];
  const scalarResult = shownResult(file, screening);
  const current = currentTest(file, screening);

  const rows = (file.screeningHistory ?? []).filter((r) => r.screening === screening && r.status === 'active');
  const entries = rows.map((r) => {
    const isCurrent = current !== null && r.method === current.method && r.date === current.date;
    return entry(screening, r.id, r.method, r.date, isCurrent ? scalarResult : r.result, false, r.createdAt, isCurrent);
  });
  if (current && !rows.some((r) => r.method === current.method && r.date === current.date)) {
    entries.push(entry(screening, null, current.method, current.date, scalarResult, true, '', true));
  }
  return entries
    .sort((a, b) => cmpDesc(a.date, b.date) || cmpDesc(a.at, b.at) || cmpDesc(a.id ?? '', b.id ?? ''))
    .map(({ at: _at, ...e }) => e);
}

function entry(screening: ScreeningTestId, id: string | null, method: string, date: string, result: string | null, derived: boolean, at: string, current: boolean) {
  const [year, month] = date.split('-').map(Number);
  return {
    id, method, methodLabel: methodsOf(screening).find((o) => o.value === method)?.label ?? method,
    date, dateLabel: monthLabel(new Date(year, month - 1)),
    result, resultLabel: result === null ? null : resultsOf(screening).find((o) => o.value === result)?.label ?? result,
    derived, current, at,
  };
}
