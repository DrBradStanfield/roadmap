/**
 * US-77 AC10, the current test (2026-12-10 ruling): an edit of the current test is the person's word about their
 * current test. A written row that takes the current row's place becomes current wherever its month falls, and is
 * written as the form writes the fields that changed. Only a retract falls back to the newest row left. Synthetic
 * records only.
 */
import { describe, expect, it } from 'vitest';
import { mergeFiles } from './merge';
import { saveRecordScreening } from './record-writes';
import { createEmptyFile, type RoadmapFile } from './roadmap-file';
import { computePlan } from './plan';
import { computeRecordPlan } from './record-plan';
import { writeScreeningDates } from './upload-screening';
import { correctScreeningTest, recordScreeningTest, retractScreeningTest, screeningHistory, type ScreeningTest } from './screening-history';

const ctx = { deviceId: 'd', now: '2026-01-01T00:00:00.000Z' };
const T = (n: number) => new Date(Date.UTC(2026, 1, n, 10)).toISOString();
const NOW = new Date('2026-07-01T00:00:00.000Z');
const person = (): RoadmapFile => {
  const f = createEmptyFile(ctx);
  return { ...f, profile: { ...f.profile, sex: 'male', birthYear: 1965, birthMonth: 4, heightCm: 178 } };
};
const fit = (date: string, result: string | null = 'normal'): ScreeningTest => ({ screening: 'colorectal', method: 'fit_annual', date, result });
const colo = (date: string, result: string | null = 'normal'): ScreeningTest => ({ screening: 'colorectal', method: 'colonoscopy_10yr', date, result });
const active = (f: RoadmapFile) => f.screeningHistory.filter((r) => r.status === 'active' && r.screening === 'colorectal');
const rowAt = (f: RoadmapFile, method: string, date: string) => active(f).find((r) => r.method === method && r.date === date)!;
const plans = (f: RoadmapFile) => {
  const bare = { ...f, screeningHistory: [] };
  return { full: computePlan(bare, NOW).results.suggestions, record: computeRecordPlan(bare, NOW)?.suggestions };
};
const form = (f: RoadmapFile, pairs: string[][], at: string) => pairs.reduce((g, [k, v]) => saveRecordScreening(g, k, v, at), f);
/** The history write lands exactly where the form's own writes land: the same scalars and both plans. */
const asForm = (after: RoadmapFile, viaForm: RoadmapFile) => {
  expect(after.screenings).toEqual(viaForm.screenings);
  expect(plans(after)).toEqual(plans(viaForm));
};

describe('an edit of the current test makes the written row current (US-77 AC10)', () => {
  it('A: after a form date edit, correcting the shown test\'s result (null id) lands as the form\'s result edit', () => {
    let f = recordScreeningTest(person(), colo('2024-01'), T(1));
    f = saveRecordScreening(f, 'colorectal_last_date', '2021-05', T(2));
    asForm(correctScreeningTest(f, null, colo('2021-05', 'abnormal'), T(3)), saveRecordScreening(f, 'colorectal_result', 'abnormal', T(3)));
  });

  it('A: recording the same month and method with another result lands as the form\'s result edit', () => {
    let f = recordScreeningTest(person(), colo('2024-01'), T(1));
    f = saveRecordScreening(f, 'colorectal_last_date', '2021-05', T(2));
    asForm(recordScreeningTest(f, colo('2021-05', 'abnormal'), T(3)), saveRecordScreening(f, 'colorectal_result', 'abnormal', T(3)));
  });

  it('A, FIT: a newer row stays out of it', () => {
    let f = recordScreeningTest(person(), fit('2025-09'), T(1));
    f = saveRecordScreening(f, 'colorectal_last_date', '2024-05', T(2));
    asForm(correctScreeningTest(f, null, fit('2024-05', 'abnormal'), T(3)), saveRecordScreening(f, 'colorectal_result', 'abnormal', T(3)));
  });

  it('B: a month typo fixed on the current test keeps its completed follow-up, as the form\'s date edit does', () => {
    let f = recordScreeningTest(recordScreeningTest(person(), fit('2024-09'), T(1)), fit('2025-09', 'abnormal'), T(2));
    f = form(f, [['colorectal_followup_status', 'completed'], ['colorectal_followup_date', '2025-11'], ['colorectal_followup_interval_years', '3']], T(3));
    const after = correctScreeningTest(f, rowAt(f, 'fit_annual', '2025-09').id, fit('2023-09', 'abnormal'), T(4));
    asForm(after, saveRecordScreening(f, 'colorectal_last_date', '2023-09', T(4)));
    expect(after.screenings.colorectalFollowupStatus).toBe('completed');
  });

  it('a method-only correction of the current test lands as the form\'s method edit', () => {
    const f = recordScreeningTest(recordScreeningTest(person(), colo('2025-09'), T(1)), fit('2024-09'), T(2));
    const after = correctScreeningTest(f, rowAt(f, 'colonoscopy_10yr', '2025-09').id, fit('2025-09'), T(3));
    asForm(after, saveRecordScreening(f, 'colorectal_method', 'fit_annual', T(3)));
  });

  it('another row corrected onto the current slot becomes current, as the form\'s result edit', () => {
    let f = recordScreeningTest(recordScreeningTest(person(), colo('2024-01'), T(1)), fit('2023-03'), T(2));
    f = saveRecordScreening(f, 'colorectal_last_date', '2021-05', T(3));
    const after = correctScreeningTest(f, rowAt(f, 'fit_annual', '2023-03').id, colo('2021-05', 'abnormal'), T(4));
    asForm(after, saveRecordScreening(f, 'colorectal_result', 'abnormal', T(4)));
  });

  it('a new later test still writes its result, so the form\'s clears run (unchanged)', () => {
    let f = recordScreeningTest(person(), fit('2023-01', 'abnormal'), T(1));
    f = form(f, [['colorectal_followup_status', 'completed'], ['colorectal_followup_date', '2023-03']], T(2));
    asForm(recordScreeningTest(f, fit('2025-06', 'abnormal'), T(3)), form(f, [['colorectal_last_date', '2025-06'], ['colorectal_result', 'abnormal']], T(3)));
  });

  it('a retract of the current test falls back to the newest row left (unchanged)', () => {
    const f = recordScreeningTest(recordScreeningTest(person(), fit('2024-09', 'abnormal'), T(1)), fit('2025-09'), T(2));
    const after = retractScreeningTest(f, 'colorectal', rowAt(f, 'fit_annual', '2025-09').id, T(3));
    expect([after.screenings.colorectalMethod, after.screenings.colorectalLastDate, after.screenings.colorectalResult]).toEqual(['fit_annual', '2024-09', 'abnormal']);
  });

  it('after the form sets "Not yet started" with rows kept, an older test makes the newest row current: there is no current test, so the entry restarts it', () => {
    let f = recordScreeningTest(person(), fit('2025-09'), T(1));
    f = saveRecordScreening(f, 'colorectal_method', 'not_yet_started', T(2));
    const after = recordScreeningTest(f, fit('2019-03'), T(3));
    expect([after.screenings.colorectalMethod, after.screenings.colorectalLastDate]).toEqual(['fit_annual', '2025-09']);
  });
});

describe('the history covers only screenings whose test has a result; prostate records a discussion (US-77 AC10)', () => {
  it('prostate: "elected not to" with a kept date lists nothing, and every history call leaves the file as it was', () => {
    const f = form(person(), [['prostate_discussion', 'will_screen'], ['prostate_last_date', '2025-09'], ['prostate_discussion', 'elected_not_to']], T(1));
    expect(f.screenings.prostateLastDate).toBe('2025-09');
    expect(screeningHistory(f, 'prostate')).toEqual([]);
    const psa = { screening: 'prostate' as const, method: 'will_screen', date: '2025-10', result: null };
    expect(recordScreeningTest(f, psa, T(2))).toBe(f);
    expect(correctScreeningTest(f, null, psa, T(2))).toBe(f);
    expect(retractScreeningTest(f, 'prostate', null, T(2))).toBe(f);
  });
});

describe('a month after today is refused, as the engine\'s picker refuses it (US-77 AC10)', () => {
  it('record and correct leave the file as it was; recording twice is idempotent at the bound', () => {
    const f = recordScreeningTest(person(), fit('2025-09'), T(1));
    expect(recordScreeningTest(f, fit('2026-03'), T(1))).toBe(f); // T(1) is in Feb 2026
    expect(correctScreeningTest(f, rowAt(f, 'fit_annual', '2025-09').id, fit('2026-03'), T(1))).toBe(f);
    const atBound = recordScreeningTest(f, fit('2026-02'), T(1));
    expect(recordScreeningTest(atBound, fit('2026-02'), T(1))).toBe(atBound);
  });
});

// The property run: three devices, merges mid-run in every order, form edits of method, month, result and the
// follow-up, uploads with day dates, and null, stale and unknown ids. Oracles: (1) a write that names or lands in the
// current slot ends with the scalars equal to the written test; (2) the plans after every step equal the plans after
// the same answers written through the form alone; (3) any other history write leaves the scalars byte for byte.
// Each oracle must fire more than 50 times, so none passes vacuously.
describe('property: the current test under random writes on three devices (US-77 AC10)', () => {
  const DATES = ['2019-03', '2021-06', '2023-09', '2024-05', '2025-09'];
  const RESULTS = ['normal', 'abnormal', null];
  const METHODS = ['fit_annual', 'colonoscopy_10yr', 'other'];
  const RUNS = 300, STEPS = 15;
  const keys = ['colorectal_method', 'colorectal_last_date', 'colorectal_result'] as const;
  const month = (d: unknown) => (typeof d === 'string' ? d.replace(/^(\d{4}-\d{2})-\d{2}$/, '$1') : '');
  const current = (f: RoadmapFile) => {
    const m = f.screenings.colorectalMethod ?? '', d = month(f.screenings.colorectalLastDate);
    return METHODS.includes(m) && /^\d{4}-\d{2}$/.test(d) ? { m, d } : null;
  };
  /** The result the record shows for the scalars' test (its entry in the list). */
  const shownResult = (f: RoadmapFile) => {
    const c = current(f);
    return (c && screeningHistory(f, 'colorectal').find((e) => e.method === c.m && e.date === c.d)?.result) || null;
  };

  it(`${RUNS} runs x ${STEPS} steps keep the three oracles, never mutate a row, and merge commutes and is idempotent`, () => {
    const hits = { named: 0, landed: 0, plans: 0, stays: 0, merges: 0 };
    for (let run = 0; run < RUNS; run++) {
      const seed0 = 5000 + run;
      let seed = seed0;
      const rand = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
      const devs = [person(), person(), person()];
      const seen = new Map<string, string>();
      const log: string[] = [];
      let clock = 0;
      try {
        for (let step = 0; step < STEPS; step++) {
          const d = rand(3);
          const before = devs[d];
          const at = new Date(Date.UTC(2026, 1, 1, 0, 0, clock++)).toISOString();
          const c = current(before);
          // One write in four aims at the current slot, so writes landing there are common.
          const aim = c && rand(4) === 0;
          const test: ScreeningTest = { screening: 'colorectal', method: aim ? c.m : METHODS[rand(3)], date: aim ? c.d : DATES[rand(5)], result: RESULTS[rand(3)] };
          const acts = active(before);
          const all = before.screeningHistory;
          const kind = rand(5);
          const pick = kind <= 2 ? acts[rand(Math.max(1, acts.length))] : kind === 3 ? all[rand(Math.max(1, all.length))] : undefined;
          const id = pick ? pick.id : rand(2) ? null : 'unknown';
          const op = rand(10);
          const curRow = c && acts.find((r) => r.method === c.m && r.date === c.d);
          // The scalars' test shown without a row is the one a null id names.
          const derived = c && !curRow;
          let f = before;
          if (op <= 1) f = recordScreeningTest(before, test, at);
          else if (op === 2) f = correctScreeningTest(before, id, test, at);
          else if (op === 3) f = retractScreeningTest(before, 'colorectal', id, at);
          else if (op === 4) {
            const k = rand(3);
            const values = [['fit_annual', 'colonoscopy_10yr', 'other', 'not_yet_started', ''], [...DATES, ''], ['normal', 'abnormal', '']][k];
            f = saveRecordScreening(before, keys[k], values[rand(values.length)], at);
          }
          else if (op === 5) {
            const k = rand(3);
            f = saveRecordScreening(before, ['colorectal_followup_status', 'colorectal_followup_date', 'colorectal_followup_interval_years'][k],
              [['completed', 'scheduled', 'not_organized'], ['2020-01', '2024-06', '2025-10'], ['3', '5', 'not_given']][k][rand(3)], at);
          } else if (op === 6) f = writeScreeningDates(before, [['colorectal_last_date', ['2024-05-15', '2025-10-03', '2025-09-20', '2026-01-02'][rand(4)]]], at).file;
          else { f = mergeFiles(before, devs[(d + 1 + rand(2)) % 3], { deviceId: `m${d}`, now: at }); hits.merges++; }
          devs[d] = f;
          const s = f.screenings;
          log.push(`d${d} op${op} ${JSON.stringify(test)} id=${pick ? `${pick.method} ${pick.date} ${pick.result} ${pick.status}` : id} => ${[s.colorectalMethod, s.colorectalLastDate, s.colorectalResult, s.colorectalFollowupStatus].join('|')} rows=${active(f).map((r) => `${r.method} ${r.date} ${r.result}`).join(', ')}`);
          if (op > 3) continue;

          const named = (op === 2 || op === 3) && pick?.status === 'active' && curRow && pick.id === curRow.id || (op >= 2 && id === null && derived);
          const intoCurrent = op <= 2 && c && test.method === c.m && test.date === c.d && (op <= 1 || named || pick?.status === 'active');
          const later = op <= 2 && c && (test.date > c.d || (test.date === c.d && test.method !== c.m)) && (op <= 1 || pick?.status === 'active' || (id === null && derived));
          if (op <= 1) expect(recordScreeningTest(f, test, at), 'a record is idempotent').toBe(f);
          if (id === 'unknown' && op >= 2) expect(f, 'an unknown id changes nothing').toBe(before);
          if (op >= 2 && pick && pick.status !== 'active') expect(f, 'a stale id changes nothing').toBe(before);
          // Oracle 1: a write that names or lands in the current slot shows the written test.
          if (f !== before && ((op === 2 && named) || intoCurrent)) {
            hits[intoCurrent ? 'landed' : 'named']++;
            expect([f.screenings.colorectalMethod, month(f.screenings.colorectalLastDate), shownResult(f)], 'the written test is current').toEqual([test.method, test.date, test.result]);
          }
          // Oracle 3: anything else that is not later or a retract of the current leaves the scalars.
          if (c && !named && !intoCurrent && !later) hits.stays++;
          if (c && !named && !intoCurrent && !later) expect(f.screenings, 'the scalars stay').toEqual(before.screenings);
          // Oracle 2: the plans equal the form's for the same answers.
          if (f.screenings !== before.screenings) {
            hits.plans++;
            const was = current(before);
            const now = current(f);
            const replaced = (op === 2 && named) || intoCurrent;
            let viaForm = before;
            for (const [k, field] of [[keys[0], 'colorectalMethod'], [keys[1], 'colorectalLastDate']] as const) {
              if ((before.screenings[field] ?? '') !== (f.screenings[field] ?? '')) viaForm = saveRecordScreening(viaForm, k, f.screenings[field] ?? '', at);
            }
            const newTest = now && (!was || !replaced);
            if (newTest || (shownResult(viaForm) ?? '') !== (now ? shownResult(f) ?? '' : '')) viaForm = saveRecordScreening(viaForm, keys[2], now ? shownResult(f) ?? '' : '', at);
            if (!now && (viaForm.screenings.colorectalLastDate ?? '') !== '') viaForm = saveRecordScreening(viaForm, keys[1], '', at);
            expect(plans(f), 'the plans equal the form\'s').toEqual(plans(viaForm));
          }
          const [m, dd] = [f.screenings.colorectalMethod ?? '', month(f.screenings.colorectalLastDate)];
          if (f !== before && METHODS.includes(m) && dd) expect(active(f).some((r) => r.method === m && r.date === dd), 'the scalars\' test has a row').toBe(true);
          for (const r of f.screeningHistory) {
            const key = JSON.stringify({ ...r, status: 'x' });
            const was = seen.get(r.id);
            if (was) expect(key, 'a row is never mutated').toBe(was); else seen.set(r.id, key);
          }
          const slots = active(f).map((r) => `${r.method}|${r.date}`);
          expect(new Set(slots).size, 'one active row per slot').toBe(slots.length);
        }
        const mc = { deviceId: 'z', now: '2026-03-01T00:00:00.000Z' };
        const key = (x: RoadmapFile) => JSON.stringify({ h: [...x.screeningHistory].sort((a, b) => a.id.localeCompare(b.id)), s: x.screenings });
        for (const [a, b] of [[devs[0], devs[1]], [devs[1], devs[2]], [devs[2], devs[0]]]) {
          const ab = mergeFiles(a, b, mc);
          expect(key(ab), 'merge commutes').toBe(key(mergeFiles(b, a, mc)));
          expect(key(mergeFiles(ab, ab, mc)), 'merge is idempotent').toBe(key(ab));
        }
      } catch (e) {
        throw new Error(`seed ${seed0}: ${(e as Error).message}\n${log.slice(-6).join('\n')}`);
      }
    }
    // Every oracle is exercised, not vacuously true.
        for (const [oracle, n] of Object.entries(hits)) expect(n, `${oracle} ${JSON.stringify(hits)}`).toBeGreaterThan(50);
  });
});
