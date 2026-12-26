// `screenings` scalars are the only authority the plan reads; rows are a log and never overrule them.
// After a history write, the current test for that screening must have an active row.
import { monthLabel, shownScreeningResult } from './colonoscopy-schedule';
import { fileScreeningRows, screeningFieldName } from './file-inputs';
import { readScreening } from './input-form';
import { fieldWrittenAfter, fieldWrittenAt, stampFields } from './merge-fields';
import { rowIsNewer } from './merge-rows';
import { newId, stampUpdatedAt } from './record-edits';
import { timeOf } from './record-time';
import { saveRecordScreening } from './record-writes';
import type { FileScreeningTest, RoadmapFile, ScreeningTestId } from './roadmap-file';
import { screeningsToInputs } from './screening-inputs';
import { chainKeys, followupStatusKey, opensFollowup, ruleOf } from './screening-rules';

export interface ScreeningTest {
  screening: ScreeningTestId;
  method: string; // Choice option value with a repeat interval.
  /** YYYY-MM. */
  date: string;
  /** Result option value, null or '' when none was given. */
  result: string | null;
}

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
// An upload may supply a day. The test slot uses only its month.
export const monthOf = (date: string) => date.replace(/^(\d{4}-\d{2})-\d{2}$/, '$1');

type Option = { value: string; label: string; months?: number };
const methodsOf = (s: ScreeningTestId) => (ruleOf(s).choice.options as readonly Option[]).filter((o) => o.months !== undefined);
const resultsOf = (s: ScreeningTestId) => (ruleOf(s).result?.options ?? []) as readonly Option[];

export const keepsHistory = (s: ScreeningTestId) => !!ruleOf(s)?.dateKey && !!ruleOf(s).result;

/** UTC+14 (furthest-ahead timezone) so no device picker offers a month this refuses. */
const latestMonth = (now: string) => new Date(Date.parse(now) + 14 * 3600_000).toISOString().slice(0, 7);

export function isScreeningTest(test: ScreeningTest, now: string): boolean {
  if (!keepsHistory(test.screening) || !methodsOf(test.screening).some((o) => o.value === test.method)) return false;
  if (!MONTH.test(test.date) || test.date > latestMonth(now)) return false;
  return !test.result || resultsOf(test.screening).some((o) => o.value === test.result);
}

export function recordScreeningTest(file: RoadmapFile, test: ScreeningTest, now: string): RoadmapFile {
  if (!isScreeningTest(test, now)) return file;
  const adopted = adopt(file, test.screening, now);
  const held = activeIn(adopted, test);
  if (held && unchanged(adopted, held, test.result || null)) return follow(adopted, adopted, test.screening, held, now);
  if (held && held.id === currentRow(adopted, test.screening)?.id) return editCurrent(adopted, test, [held], now);
  const written = appendRow(adopted, test, held ? [held] : [], now);
  return follow(adopted, written, test.screening, lastRow(written), now);
}

/** A null `id` targets the scalars' test when no active row holds it. */
export function correctScreeningTest(file: RoadmapFile, id: string | null, test: ScreeningTest, now: string): RoadmapFile {
  if (!isScreeningTest(test, now)) return file;
  const adopted = adopt(file, test.screening, now);
  const old = rowFor(adopted, file, test.screening, id);
  if (!old) return file;
  if (old.method === test.method && old.date === test.date && unchanged(adopted, old, test.result || null)) return follow(adopted, adopted, test.screening, null, now);
  // Moving onto an occupied slot retracts both rows. The new row corrects the edited one.
  const taken = activeIn(adopted, test);
  const replaced = taken && taken.id !== old.id ? [old, taken] : [old];
  const cur = currentRow(adopted, test.screening);
  if (cur && old.id === cur.id) return editCurrent(adopted, test, replaced, now);
  if (cur && taken?.id === cur.id) return editCurrent(adopted, test, replaced, now, old);
  const written = appendRow(adopted, test, replaced, now);
  return follow(adopted, written, test.screening, lastRow(written), now);
}

/** A null `id` retracts the scalars' test when no active row holds it. */
export function retractScreeningTest(file: RoadmapFile, screening: ScreeningTestId, id: string | null, now: string): RoadmapFile {
  if (!keepsHistory(screening)) return file;
  // Falling back to an older abnormal test cannot restore follow-up answers a later result cleared.
  const adopted = adopt(file, screening, now);
  const row = rowFor(adopted, file, screening, id);
  if (!row) return file;
  return follow(adopted, flip(adopted, [row], now), screening, null, now);
}

// Adoption can correct a row after a form edit. Its correction then stands for the original id.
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

// If two devices adopt the same test and only one retracts it, merge can leave
// cleared scalars beside an active row.
function adopt(file: RoadmapFile, screening: ScreeningTestId, now: string): RoadmapFile {
  const current = scalarTest(file, screening), test = current && { ...current, result: loggedResult(file, screening) };
  if (!test || !isScreeningTest(test, now)) return file;
  const held = activeIn(file, test);
  if (held && (held.result === test.result || savedResult(file, held))) return file;
  return appendRow(file, test, held ? [held] : [], now);
}

// The form asks this test's result again. The row keeps its result only if that result was
// written after the date and the method, and no later than the row.
function savedResult(file: RoadmapFile, row: FileScreeningTest): boolean {
  const { result, dateKey, choice } = ruleOf(row.screening);
  const [resultField, ...others] = [result!.key, dateKey!, choice.key].map(screeningFieldName);
  return row.result === readScreening(answersOf(file), result!.key) && fieldWrittenAfter(file.screenings, resultField, others)
    && timeOf(row.createdAt) >= timeOf(fieldWrittenAt(file.screenings, resultField));
}

function currentRow(file: RoadmapFile, screening: ScreeningTestId): FileScreeningTest | undefined {
  const current = scalarTest(file, screening);
  return current ? activeIn(file, current) : undefined;
}

// The current test is judged by the result the form shows. While that is blank, the row's own result saved again is a new answer.
const unchanged = (file: RoadmapFile, row: FileScreeningTest, result: string | null) => (currentRow(file, row.screening)?.id === row.id
  ? row.result === loggedResult(file, row.screening) && result === shownResult(file, row.screening) : row.result === result);

// A corrected current test stays current even when moved to an earlier month.
// Judge changes against the row shown before the edit, before any form clears run.
function editCurrent(adopted: RoadmapFile, test: ScreeningTest, replaced: readonly FileScreeningTest[], now: string,
  shown: Pick<ScreeningTest, 'method' | 'date' | 'result'> = scalarTest(adopted, test.screening)!): RoadmapFile {
  const rule = ruleOf(test.screening);
  const held = answersOf(adopted);
  let next = adopted;
  if (test.method !== shown.method && readScreening(held, rule.choice.key) !== test.method) next = saveRecordScreening(next, rule.choice.key, test.method, now);
  if (test.date !== shown.date && monthOf(readScreening(held, rule.dateKey!)) !== test.date) next = saveRecordScreening(next, rule.dateKey!, test.date, now);
  // Correcting a test's month is not a new test (US-07 AC1j): its result and its follow-up stay. Only a follow-up month now before the test is asked again.
  if (rule.newAbnormalRestarts && rule.id !== 'colorectal' && test.result === shown.result && !shownResult(next, test.screening)) next = saveRecordScreening(next, `${rule.id}_followup_date`, '', now);
  // Colorectal: moving past a follow-up can hide the result. Resending the old result then counts as a new edit.
  if ((test.result || null) !== shown.result) next = saveRecordScreening(next, rule.result!.key, test.result || '', now);
  return appendRow(next, { ...test, result: loggedResult(next, test.screening) }, replaced, now);
}

// before must already include the adopted test. written breaks ties in the same month.
function follow(before: RoadmapFile, after: RoadmapFile, screening: ScreeningTestId, written: FileScreeningTest | null, now: string): RoadmapFile {
  const current = scalarTest(before, screening);
  const cur = current ? activeIn(before, current) : undefined;
  const stillCurrent = cur !== undefined && after.screeningHistory.some((r) => r.id === cur.id && r.status === 'active');
  let target: FileScreeningTest | undefined;
  if (!current || !stillCurrent) target = newest(after, screening, written);
  else if (written && (written.date > current.date || (written.date === current.date && written.method !== current.method))) target = written;
  else return after;
  if (target) return writeTarget(after, target, now, target === written ? followedMonth(before, cur, target) : '');
  // Clearing the choice also clears the month and result chain.
  return current ? saveRecordScreening(after, ruleOf(screening).choice.key, '', now) : after;
}

function newest(file: RoadmapFile, screening: ScreeningTestId, written: FileScreeningTest | null): FileScreeningTest | undefined {
  return file.screeningHistory.filter((r) => r.screening === screening && r.status === 'active').reduce<FileScreeningTest | undefined>((best, r) => {
    if (!best || r.date > best.date) return r;
    if (r.date < best.date) return best;
    if (written && (r.id === written.id || best.id === written.id)) return r.id === written.id ? r : best;
    return rowIsNewer(r, best) ? r : best;
  }, undefined);
}

// The month of the completed follow-up of `cur`, when `test` is a separate, later abnormal test. '' when the record does not prove that (US-07 AC1o).
function followedMonth(before: RoadmapFile, cur: FileScreeningTest | undefined, test: FileScreeningTest): string {
  const rule = ruleOf(test.screening), held = answersOf(before), month = monthOf(readScreening(held, `${rule.id}_followup_date`));
  return rule.newAbnormalRestarts === 'discuss' && cur && !test.correctsId && opensFollowup(rule, cur.result ?? '') && opensFollowup(rule, test.result ?? '')
    && readScreening(held, followupStatusKey(rule)) === 'completed' && MONTH.test(month) && cur.date <= month && month < test.date ? month : '';
}

/** Always write the result last, even when blank, so form clears run with the new month in place. */
function writeTarget(file: RoadmapFile, test: FileScreeningTest, now: string, followed = ''): RoadmapFile {
  const rule = ruleOf(test.screening);
  let next = file;
  const stored = readScreening(answersOf(file), rule.choice.key);
  // When naming the method for an uploaded date, preserve the day within the same month.
  const naming = !methodsOf(test.screening).some((o) => o.value === stored);
  for (const [key, value] of [[rule.choice.key, test.method], [rule.dateKey!, test.date]] as const) {
    const held = readScreening(answersOf(next), key) || '';
    if (held !== value && !(naming && key === rule.dateKey && monthOf(held) === value)) next = saveRecordScreening(next, key, value, now);
  }
  if (!followed) return saveRecordScreening(next, rule.result!.key, test.result || '', now);
  // One save for the three: `countedScreenings` takes this month by the stamp it shares with the result.
  const [result, status, date] = chainKeys(rule).map(screeningFieldName);
  return stampUpdatedAt({ ...next, screenings: stampFields(next.screenings, { [result]: test.result, [status]: null, [date]: followed }, now) }, now);
}

function activeIn(file: RoadmapFile, test: Pick<ScreeningTest, 'screening' | 'method' | 'date'>): FileScreeningTest | undefined {
  return file.screeningHistory.find((r) => r.status === 'active' && r.screening === test.screening && r.method === test.method && r.date === test.date);
}

const lastRow = (file: RoadmapFile) => file.screeningHistory[file.screeningHistory.length - 1];

function flip(file: RoadmapFile, rows: readonly FileScreeningTest[], now: string): RoadmapFile {
  const ids = new Set(rows.map((r) => r.id));
  const screeningHistory = file.screeningHistory.map((r) => (ids.has(r.id) && r.status === 'active' ? { ...r, status: 'entered-in-error' as const } : r));
  return stampUpdatedAt({ ...file, screeningHistory }, now);
}

function appendRow(file: RoadmapFile, test: ScreeningTest, replaced: readonly FileScreeningTest[], now: string): RoadmapFile {
  const row: FileScreeningTest = {
    id: newId(), screening: test.screening, method: test.method, date: test.date, result: test.result || null,
    createdAt: now, status: 'active', correctsId: replaced[0]?.id ?? null,
  };
  const flipped = flip(file, replaced, now);
  // Stamp after append so the first save with history uses at least schema version 4.
  return stampUpdatedAt({ ...flipped, screeningHistory: [...flipped.screeningHistory, row] }, now);
}

const answersOf = (file: RoadmapFile) => screeningsToInputs(fileScreeningRows(file.screenings), new Date(file.meta.updatedAt));
const cmpDesc = (a: string, b: string) => (a < b ? 1 : a > b ? -1 : 0);

/** The result a row takes. While the form asks again, breast, lung and cervical log the stored result, so removing a later test
 *  brings its urgent card back. Colorectal logs what the form shows, so a stale result is not minted onto a newer month. */
const loggedResult = (file: RoadmapFile, screening: ScreeningTestId): string | null =>
  (screening === 'colorectal' ? shownResult(file, screening) : readScreening(answersOf(file), ruleOf(screening).result!.key) || null);

/** The current test's result as the form shows it: blank while the form asks it again. Edits are judged by it. */
function shownResult(file: RoadmapFile, screening: ScreeningTestId): string | null {
  const rule = ruleOf(screening);
  return rule.result ? shownScreeningResult(rule, answersOf(file)) || null : null;
}

function scalarTest(file: RoadmapFile, screening: ScreeningTestId): ScreeningTest | null {
  const current = currentTest(file, screening);
  return current ? { screening, ...current, result: shownResult(file, screening) } : null;
}

function currentTest(file: RoadmapFile, screening: ScreeningTestId): { method: string; date: string } | null {
  if (!keepsHistory(screening)) return null;
  const rule = ruleOf(screening);
  const answers = answersOf(file);
  const method = readScreening(answers, rule.choice.key);
  const date = monthOf(readScreening(answers, rule.dateKey!));
  return methodsOf(screening).some((o) => o.value === method) && MONTH.test(date) ? { method, date } : null;
}

export interface ScreeningHistoryEntry {
  /** null when `derived` is true (scalar test with no row). */
  id: string | null;
  method: string;
  methodLabel: string;
  date: string;
  dateLabel: string;
  result: string | null;
  resultLabel: string | null;
  /** True for a scalar-only entry not yet written as a row. */
  derived: boolean;
  /** True for the scalars' test used by the plan; at most one entry. */
  current: boolean;
}

// The form may have changed the current result since the row was written.
// Show the scalar result even when the row still holds the old one, and for breast, lung and cervical also while the form asks it again.
export function screeningHistory(file: RoadmapFile, screening: ScreeningTestId): ScreeningHistoryEntry[] {
  if (!keepsHistory(screening)) return [];
  const scalarResult = loggedResult(file, screening);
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
