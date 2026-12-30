/**
 * US-77 AC10, the property run (2026-12-10, round 5). After every history write, the scalars equal those of a small
 * model that never calls screening-history.ts: it reads the form answers before the write and applies the rule with
 * saveRecordScreening alone.
 *  - An edit of the current test writes the keys that differ from what was shown before (method, month, shown result).
 *  - A new test (later, or the current month by another method; or any write with no current test, which restarts the
 *    current test from the newest row left) writes method and month where they differ, then the result always.
 *  - A retract of the current test falls back to the newest row left, or clears the choice.
 *  - Anything else leaves the scalars. A refused write leaves the whole file.
 * Compared after every step: every answer of the five screenings that keep history and both plans. Three devices,
 * merges mid-run, form, follow-up and upload edits, and null, stale and unknown ids. The rows are read only to find
 * the newest row left, as the rule names it.
 */
import { describe, expect, it } from 'vitest';
import { shownColorectalResult } from './colonoscopy-schedule';
import { fileScreeningRows } from './file-inputs';
import { readScreening } from './input-form';
import { mergeFiles } from './merge';
import { computePlan } from './plan';
import { computeRecordPlan } from './record-plan';
import { saveRecordScreening } from './record-writes';
import { createEmptyFile, type FileScreeningTest, type RoadmapFile, type ScreeningTestId } from './roadmap-file';
import { screeningsToInputs } from './screening-inputs';
import { chainKeys, opensFollowup, ruleOf } from './screening-rules';
import { correctScreeningTest, recordScreeningTest, retractScreeningTest, type ScreeningTest } from './screening-history';
import { setScreening } from './state-edits';

const ctx = { deviceId: 'd', now: '2026-01-01T00:00:00.000Z' };
const NOW = new Date('2026-07-01T00:00:00.000Z');
const SCREENINGS: ScreeningTestId[] = ['colorectal', 'breast', 'cervical', 'lung', 'dexa'];
const DATES = ['2019-03', '2021-06', '2023-09', '2024-05', '2025-09', '2026-02', '2026-03'];
const RUNS = 300, STEPS = 15;

const woman = (): RoadmapFile => {
  const f = createEmptyFile(ctx);
  const g = { ...f, profile: { ...f.profile, sex: 'female' as const, birthYear: 1960, birthMonth: 4, heightCm: 165 } };
  return saveRecordScreening(saveRecordScreening(g, 'lung_smoking_history', 'former_smoker', ctx.now), 'lung_pack_years', '30', ctx.now);
};
const methodsOf = (s: ScreeningTestId) => (ruleOf(s).choice.options as ReadonlyArray<{ value: string; months?: number }>).filter((o) => o.months !== undefined).map((o) => o.value);
const resultsOf = (s: ScreeningTestId) => [...(ruleOf(s).result!.options as ReadonlyArray<{ value: string }>).map((o) => o.value), null];
const answers = (f: RoadmapFile) => screeningsToInputs(fileScreeningRows(f.screenings), new Date(f.meta.updatedAt));
const month = (d: string) => d.replace(/^(\d{4}-\d{2})-\d{2}$/, '$1');

// ---- the model: form answers and saveRecordScreening only ----
type Test = { method: string; date: string; result: string | null };
/** The test the form shows for a screening: method, month and the result shown; null when it holds none. */
function shownTest(f: RoadmapFile, s: ScreeningTestId): Test | null {
  const r = ruleOf(s), a = answers(f);
  const method = readScreening(a, r.choice.key), date = month(readScreening(a, r.dateKey!));
  if (!methodsOf(s).includes(method) || !/^\d{4}-(0[1-9]|1[0-2])$/.test(date)) return null;
  return { method, date, result: (s === 'colorectal' ? shownColorectalResult(a) : readScreening(a, r.result!.key)) || null };
}
const sameSlot = (a: { method: string; date: string }, b: Test | null) => !!b && a.method === b.method && a.date === b.date;
const later = (t: Test, c: Test) => t.date > c.date || (t.date === c.date && t.method !== c.method);
const newestOf = (rows: FileScreeningTest[], writtenId: string | null) => rows.reduce<FileScreeningTest | undefined>((b, r) => {
  if (!b || r.date > b.date) return r;
  if (r.date < b.date) return b;
  if (writtenId && (r.id === writtenId || b.id === writtenId)) return r.id === writtenId ? r : b;
  return (r.createdAt !== b.createdAt ? r.createdAt > b.createdAt : r.id > b.id) ? r : b;
}, undefined);

/** An edit is judged against `shown`: the current test as the form shows it, or the row moved onto its slot. */
type Expect = { kind: 'refused' } | { kind: 'stays' } | { kind: 'edit'; t: Test; shown?: Test } | { kind: 'new'; t: Test } | { kind: 'clear' } | { kind: 'newest' };
function apply(before: RoadmapFile, s: ScreeningTestId, e: Expect, after: RoadmapFile, at: string): RoadmapFile {
  const r = ruleOf(s), a = answers(before), c = shownTest(before, s);
  const write = (g: RoadmapFile, pairs: Array<[string, string]>) => pairs.reduce((h, [k, v]) => saveRecordScreening(h, k, v, at), g);
  if (e.kind === 'refused' || e.kind === 'stays') return before;
  if (e.kind === 'clear') return write(before, [[r.choice.key, '']]);
  if (e.kind === 'newest') {
    const rows = after.screeningHistory.filter((x) => x.screening === s && x.status === 'active');
    const last = after.screeningHistory[after.screeningHistory.length - 1];
    const written = after.screeningHistory.length > before.screeningHistory.length && last.screening === s && last.status === 'active' ? last.id : null;
    const n = newestOf(rows, written);
    return n ? apply(before, s, { kind: 'new', t: n }, after, at) : c ? write(before, [[r.choice.key, '']]) : before;
  }
  const t = e.t, pairs: Array<[string, string]> = [];
  if (e.kind === 'edit') {
    // The keys the person changed; a method or month the form already holds is not written again.
    const shown = e.shown ?? c!;
    if (t.method !== shown.method && readScreening(a, r.choice.key) !== t.method) pairs.push([r.choice.key, t.method]);
    // A stored day (an upload's) in the month asked for is that month: the day stays.
    if (t.date !== shown.date && month(readScreening(a, r.dateKey!)) !== t.date) pairs.push([r.dateKey!, t.date]);
    if ((t.result || null) !== shown.result) pairs.push([r.result!.key, t.result || '']);
  } else {
    if (readScreening(a, r.choice.key) !== t.method) pairs.push([r.choice.key, t.method]);
    // No test method stored (blank or "not yet started"): the test names the one behind a stored date (an upload's
    // day), which stays in its month.
    const naming = !methodsOf(s).includes(readScreening(a, r.choice.key)) && month(readScreening(a, r.dateKey!)) === t.date;
    if (readScreening(a, r.dateKey!) !== t.date && !naming) pairs.push([r.dateKey!, t.date]);
    pairs.push([r.result!.key, t.result || '']);
  }
  return write(before, pairs);
}

/** What the rule expects of a history write, from the form answers before it and the rows it names. */
function expected(before: RoadmapFile, s: ScreeningTestId, op: 'record' | 'correct' | 'retract', t: Test, id: string | null, pick?: FileScreeningTest): Expect {
  const c = shownTest(before, s);
  const offered = methodsOf(s).includes(t.method) && t.date <= '2026-02' && (t.result === null || resultsOf(s).includes(t.result));
  const rows = before.screeningHistory.filter((x) => x.screening === s && x.status === 'active');
  const curRow = c ? rows.find((x) => sameSlot(x, c)) : undefined;
  // The row an id names: the scalars' own test for null (when no row holds it), else an active row.
  const named = id === null ? (c && !curRow ? { ...c, isCur: true } : null)
    : pick && pick.status === 'active' && pick.screening === s ? { method: pick.method, date: pick.date, result: sameSlot(pick, c) ? c!.result : pick.result, isCur: sameSlot(pick, c) } : null;
  if (op === 'record') {
    if (!offered) return { kind: 'refused' };
    if (sameSlot(t, c)) return (t.result || null) === c!.result ? { kind: 'stays' } : { kind: 'edit', t };
    if (!c) return { kind: 'newest' };
    return later(t, c) ? { kind: 'new', t } : { kind: 'stays' };
  }
  if (!named) return { kind: 'refused' };
  if (op === 'retract') return named.isCur ? { kind: 'newest' } : c ? { kind: 'stays' } : { kind: 'newest' };
  if (!offered) return { kind: 'refused' };
  if (named.method === t.method && named.date === t.date && named.result === (t.result || null)) return c ? { kind: 'stays' } : { kind: 'newest' };
  if (named.isCur) return { kind: 'edit', t };
  // A non-current row moved onto the current test's slot: judged against that row as shown, unless it brings a result
  // that opens a follow-up and the current test shows another. Then judged against the current test, so it is written.
  const finding = opensFollowup(ruleOf(s), t.result ?? '') && t.result !== c?.result;
  if (sameSlot(t, c)) return { kind: 'edit', t, shown: finding ? c! : { method: named.method, date: named.date, result: named.result } };
  if (!c) return { kind: 'newest' };
  return later(t, c) ? { kind: 'new', t } : { kind: 'stays' };
}

const allAnswers = (f: RoadmapFile) => { const a = answers(f); return SCREENINGS.map((s) => { const r = ruleOf(s); return [r.choice.key, r.dateKey!, ...chainKeys(r)].map((k) => readScreening(a, k)); }); };
const plans = (f: RoadmapFile) => { const bare = { ...f, screeningHistory: [] }; return JSON.stringify([computePlan(bare, NOW).results.suggestions, computeRecordPlan(bare, NOW)?.suggestions]); };

describe('property: every history write lands where the form model says (US-77 AC10)', () => {
  it(`${RUNS} runs x ${STEPS} steps on three devices, five screenings`, () => {
    const hits: Record<string, number> = {};
    for (let run = 0; run < RUNS; run++) {
      const seed0 = 9000 + run;
      let seed = seed0;
      const rand = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
      // Each device starts from the same record: every screening answered through the form, no rows yet. In one run in
      // three, one screening holds only an uploaded day, its method blank or "not yet started"; in another, one holds its test as a row and a
      // later uploaded day as the current test.
      const bare = rand(3) === 0 ? SCREENINGS[rand(SCREENINGS.length)] : null;
      const dayed = rand(3) === 0 ? SCREENINGS[rand(SCREENINGS.length)] : null;
      const start = SCREENINGS.reduce((g, sc) => {
        const rule = ruleOf(sc);
        const upload = (h: RoadmapFile) => setScreening(h, rule.dateKey!, '2025-09-20', ctx.now);
        if (sc === bare) return upload(rand(2) ? saveRecordScreening(g, rule.choice.key, 'not_yet_started', ctx.now) : g);
        const h = [[rule.choice.key, methodsOf(sc)[0]], [rule.dateKey!, '2023-09'], [rule.result!.key, 'normal']].reduce((h, [k, v]) => saveRecordScreening(h, k, v, ctx.now), g);
        return sc === dayed ? upload(recordScreeningTest(h, { screening: sc, method: methodsOf(sc)[0], date: '2023-09', result: 'normal' }, ctx.now)) : h;
      }, woman());
      const devs = [start, start, start];
      const seen = new Map<string, string>();
      const log: string[] = [];
      let clock = 0;
      try {
        for (let step = 0; step < STEPS; step++) {
          const d = rand(3), before = devs[d];
          const at = new Date(Date.UTC(2026, 1, 1, 0, 0, clock++)).toISOString();
          const s = SCREENINGS[rand(SCREENINGS.length)], r = ruleOf(s), c = shownTest(before, s);
          const M = methodsOf(s), R = resultsOf(s);
          const aim = c && rand(3) === 0;
          // With no method stored, one write in two names the month of a stored day (an upload's).
          const day = readScreening(answers(before), r.dateKey!), aimDay = !c && day.length === 10 && rand(2) === 0;
          const t: Test = { method: aim && rand(2) ? c.method : M[rand(M.length)], date: aim && rand(2) ? c.date : aimDay ? month(day) : DATES[rand(DATES.length)], result: R[rand(R.length)] };
          const rows = before.screeningHistory.filter((x) => x.screening === s);
          const act = rows.filter((x) => x.status === 'active');
          const curRow = c ? act.find((x) => sameSlot(x, c)) : undefined;
          const k = rand(6);
          const pick = k <= 2 ? act[rand(Math.max(1, act.length))] : k === 3 ? rows[rand(Math.max(1, rows.length))] : k === 4 ? curRow : undefined;
          const id = pick ? pick.id : rand(3) ? null : 'unknown';
          // One correction in two moves another row onto the current test's slot, its result as shown; every one does
          // while the current test is a stored day.
          if (c && pick && pick.status === 'active' && !sameSlot(pick, c) && (day.length === 10 || rand(2) === 0)) Object.assign(t, { method: c.method, date: c.date, result: pick.result });
          const op = rand(12);
          const test: ScreeningTest = { screening: s, ...t };
          let f = before, kind: 'record' | 'correct' | 'retract' | null = null;
          if (op <= 2) { kind = 'record'; f = recordScreeningTest(before, test, at); }
          else if (op <= 4) { kind = 'correct'; f = correctScreeningTest(before, id, test, at); }
          else if (op === 5) { kind = 'retract'; f = retractScreeningTest(before, s, id, at); }
          else if (op === 6) {
            const j = rand(3);
            const values = [[...M, 'not_yet_started', ''], [...DATES.slice(0, 6), ''], R.map((x) => x ?? '')][j];
            f = saveRecordScreening(before, [r.choice.key, r.dateKey!, r.result!.key][j], values[rand(values.length)], at);
          } else if (op === 7) {
            const keys = chainKeys(r).slice(1), key = keys[rand(keys.length)];
            f = saveRecordScreening(before, key, key.endsWith('status') ? ['completed', 'scheduled', 'not_organized'][rand(3)] : key.endsWith('date') ? ['2020-01', '2024-06', '2025-10'][rand(3)] : ['3', '5', ''][rand(3)], at);
          } else if (op === 8) f = setScreening(before, r.dateKey!, ['2024-05-15', '2025-10-03', '2025-09-20', '2026-02-14'][rand(4)], at);
          else f = mergeFiles(before, devs[(d + 1 + rand(2)) % 3], { deviceId: `m${d}`, now: at });
          devs[d] = f;
          log.push(`d${d} ${kind ?? `op${op}`} ${s} ${JSON.stringify(t)} id=${pick ? `${pick.method} ${pick.date} ${pick.result} ${pick.status}` : id}`);
          if (!kind) continue;
          const e = expected(before, s, kind, t, id === 'unknown' ? 'unknown' : id, pick);
          hits[e.kind === 'edit' && e.shown ? 'onto' : e.kind] = (hits[e.kind === 'edit' && e.shown ? 'onto' : e.kind] ?? 0) + 1;
          if (e.kind === 'refused') { expect(f, 'a refused write leaves the file').toBe(before); continue; }
          const want = apply(before, s, e, f, at);
          // A write that keeps a stored day's month keeps the day; each route that once rewrote it is counted, so the
          // run fails without either fix: a row moved onto the current month, and a test named with no method stored.
          const dayAfter = readScreening(answers(f), r.dateKey!);
          if (day.length === 10 && month(day) === t.date) {
            if (e.kind === 'edit') expect(dayAfter, 'the stored day stays (edit)').toBe(day);
            if (e.kind === 'edit' && e.shown) hits.ontoDay = (hits.ontoDay ?? 0) + 1;
          }
          const held = readScreening(answers(before), r.choice.key);
          if (day.length === 10 && !methodsOf(s).includes(held) && methodsOf(s).includes(readScreening(answers(f), r.choice.key)) && month(dayAfter) === month(day)) {
            const route = held ? 'namingNotStarted' : 'naming';
            hits[route] = (hits[route] ?? 0) + 1;
            expect(dayAfter, 'the stored day stays (named)').toBe(day);
          }
          expect(allAnswers(f), `the answers (${e.kind})`).toEqual(allAnswers(want));
          if (f.screenings !== before.screenings || want.screenings !== before.screenings) expect(plans(f), `both plans (${e.kind})`).toBe(plans(want));
          for (const row of f.screeningHistory) {
            const key = JSON.stringify({ ...row, status: 'x' });
            const was = seen.get(row.id);
            if (was) expect(key, 'a row is never mutated').toBe(was); else seen.set(row.id, key);
          }
          const slots = f.screeningHistory.filter((x) => x.status === 'active').map((x) => `${x.screening}|${x.method}|${x.date}`);
          expect(new Set(slots).size, 'one active row per slot').toBe(slots.length);
        }
        const mc = { deviceId: 'z', now: '2026-03-01T00:00:00.000Z' };
        const key = (x: RoadmapFile) => JSON.stringify({ h: [...x.screeningHistory].sort((a, b) => a.id.localeCompare(b.id)), s: x.screenings });
        for (const [a, b] of [[devs[0], devs[1]], [devs[1], devs[2]], [devs[2], devs[0]]]) {
          const ab = mergeFiles(a, b, mc);
          expect(key(ab), 'merge commutes').toBe(key(mergeFiles(b, a, mc)));
          expect(key(mergeFiles(ab, ab, mc)), 'merge is idempotent').toBe(key(ab));
        }
      } catch (err) {
        throw new Error(`seed ${seed0}: ${(err as Error).message}\n${log.slice(-6).join('\n')}`);
      }
    }
    // Every kind of write is exercised, so the model is not vacuous.
    for (const kind of ['refused', 'stays', 'edit', 'onto', 'new', 'newest', 'ontoDay', 'naming', 'namingNotStarted']) expect(hits[kind] ?? 0, `${kind} ${JSON.stringify(hits)}`).toBeGreaterThan(kind === 'onto' ? 3 : ['ontoDay', 'naming', 'namingNotStarted'].includes(kind) ? 10 : 40);
  });
});
