// US-77 AC10b: while the form asks a test's result again, a history write keeps the result its row was saved with.
// Synthetic. January: abnormal. One phone adds November's abnormal test; another, not synced, dates January's follow-up March.
import { describe, expect, it } from 'vitest';
import { fileScreeningRows, screeningFieldName } from './file-inputs';
import { mergeFiles } from './merge';
import { fieldWrittenAfter } from './merge-fields';
import { computePlan } from './plan';
import { computeRecordPlan } from './record-plan';
import { saveRecordScreening } from './record-writes';
import { computeReminderSchedule } from './reminder-schedule';
import { createEmptyFile, type RoadmapFile, type ScreeningTestId } from './roadmap-file';
import { correctScreeningTest, recordScreeningTest, retractScreeningTest, screeningHistory } from './screening-history';
import { screeningsToInputs } from './screening-inputs';
import { chainKeys, ruleOf } from './screening-rules';
import { setScreening } from './state-edits';

const at = (n: number) => new Date(Date.UTC(2027, 0, 1, 0, n)).toISOString();
const bad = (s: ScreeningTestId) => (s === 'dexa' ? 'osteoporosis' : 'abnormal');
const methods = (s: ScreeningTestId) => (ruleOf(s).choice.options as ReadonlyArray<{ value: string; months?: number }>).flatMap((o) => (o.months === undefined ? [] : [o.value]));
const keys = (s: ScreeningTestId) => { const [result, status, followed] = chainKeys(ruleOf(s)); return { method: ruleOf(s).choice.key, date: ruleOf(s).dateKey!, result, status, followed }; };
type Key = keyof ReturnType<typeof keys>;
const form = (f: RoadmapFile, s: ScreeningTestId, n: number, ...pairs: Array<[Key, string]>) => pairs.reduce((g, [k, v]) => saveRecordScreening(g, keys(s)[k], v, at(n)), f);
const upload = (f: RoadmapFile, s: ScreeningTestId, n: number, day: string) => setScreening(f, keys(s).date!, day, at(n));
const add = (f: RoadmapFile, s: ScreeningTestId, n: number, date: string, result = bad(s), method = methods(s)[0]) => recordScreeningTest(f, { screening: s, method, date, result }, at(n));
const orders = (a: RoadmapFile, b: RoadmapFile, n: number) => [mergeFiles(a, b, { deviceId: 'm', now: at(n) }), mergeFiles(b, a, { deviceId: 'm', now: at(n) })];
const empty = () => createEmptyFile({ deviceId: 'd', now: at(0) }), FOLLOWED: Array<[Key, string]> = [['status', 'completed'], ['followed', '2026-03']];
const shown = (f: RoadmapFile, s: ScreeningTestId) => screeningHistory(f, s).find((e) => e.current)?.result;
/** November's result in the history once a normal December test is added. */
const november = (f: RoadmapFile, s: ScreeningTestId, n = 90) => screeningHistory(add(f, s, n, '2026-12', 'normal'), s).filter((e) => e.date === '2026-11').map((e) => e.result);
const story = (s: ScreeningTestId) => { const jan = add(empty(), s, 1, '2026-01'); return orders(add(jan, s, 5, '2026-11'), form(jan, s, 9, ...FOLLOWED), 10); };
const LOGS_SHOWN = (s: ScreeningTestId) => s === 'colorectal'; // Breast, lung and cervical log the stored result (US-07 AC1j (g), AC1o).
const ALL: ScreeningTestId[] = ['colorectal', 'breast', 'lung', 'cervical', 'dexa'];
// The screenings whose form asks the result again, read from the code so a new one is covered here too.
const ASKS = ALL.filter((s) => shown(story(s)[0], s) === null);
it('colorectal asks the result again', () => expect(ASKS).toContain('colorectal'));

it.each(ALL)('US-77 AC10b: %s, November stays as saved with the add-a-test sheet, in both merge orders', (s) => {
  expect(story(s).map((f) => november(f, s))).toEqual([[bad(s)], [bad(s)]]);
});
describe.each(ASKS)('US-77 AC10b: %s', (s) => {
  const wrongMonth = () => form(add(empty(), s, 1, '2026-11'), s, 2, ['date', '2026-01']);
  const field = (k: Key) => screeningFieldName(keys(s)[k]);
  const restamp = (change: (stamps: Record<string, { updatedAt: string; lamport?: number }>) => void, top = {}) => { const f = structuredClone(story(s)[0]); change(f.screenings.fieldStamps!); return { ...f, screenings: { ...f.screenings, ...top } }; };
  const stories: Array<[string, () => RoadmapFile]> = [
    ['the form moves the date away, then dates a new test there', () => form(wrongMonth(), s, 3, ...FOLLOWED, ['date', '2026-11'])],
    ['the same, dated with a day', () => upload(form(wrongMonth(), s, 3, ...FOLLOWED), s, 4, '2026-11-10')],
    ['the first result was corrected to normal', () => upload(form(add(empty(), s, 1, '2026-11'), s, 2, ['result', 'normal'], ['date', '2026-01'], ['result', bad(s)], ...FOLLOWED), s, 4, '2026-11-10')],
    ['a day over a month with no row', () => upload(form(add(empty(), s, 1, '2026-01'), s, 2, ...FOLLOWED), s, 4, '2026-11-10')],
    ['a day added in the same month (a real result left blank)', () => upload(story(s)[0], s, 20, '2026-11-20')],
    ['the date moves away and back', () => form(story(s)[0], s, 20, ['date', '2026-10'], ['date', '2026-11'])],
    ...(methods(s).length > 1 ? [['the method moves away and back', () => form(story(s)[0], s, 20, ['method', methods(s)[1]], ['method', methods(s)[0]])] as [string, () => RoadmapFile]] : []),
    ['one device dates a new test, another answers the old one later', () => { const f = form(wrongMonth(), s, 3, ['result', 'awaiting']); return orders(upload(f, s, 10, '2026-11-10'), form(f, s, 11, ['result', bad(s)], ...FOLLOWED), 12)[0]; }],
    ['another device logged a different result for that month', () => { const jan = add(empty(), s, 1, '2026-01'); return orders(form(jan, s, 3, ['date', '2026-11'], ['result', bad(s)], ...FOLLOWED), add(add(jan, s, 2, '2026-12', 'normal'), s, 9, '2026-11', 'normal'), 10)[0]; }],
    ...(['result', 'date', 'method'] as const).flatMap((k): Array<[string, () => RoadmapFile]> => [
      [`no ${k} stamp`, () => restamp((t) => { delete t[field(k)]; })],
      [`an unreadable ${k} time`, () => restamp((t) => { t[field(k)] = { updatedAt: '', lamport: k === 'result' ? 99 : 0 }; })],
      ...(k === 'result' ? [] : [[`${k} and result stamps tie`, () => restamp((t) => { t[field(k)] = t[field('result')]; })] as [string, () => RoadmapFile]]),
    ]),
    ['an old client saves without field stamps', () => restamp(() => {}, { fieldStamps: undefined, updatedAt: at(20), lamport: 99 })],
    ['an old client leaves old field stamps', () => restamp(() => {}, { updatedAt: at(20), lamport: 99 })],
    ['the row has no readable time', () => { const f = story(s)[0]; return { ...f, screeningHistory: f.screeningHistory.map((r) => ({ ...r, createdAt: '' })) }; }],
  ];
  it.each(stories)(`${LOGS_SHOWN(s) ? 'no result is kept' : 'the stored result is logged'}: %s`, (_, make) => {
    const file = make();
    expect(shown(file, s)).toBeNull();
    expect(november(file, s)).toEqual([LOGS_SHOWN(s) ? null : bad(s)]);
  });
  it('saving abnormal again from the sheet, added or edited, or removing the December test, starts the follow-up again', () => {
    const file = story(s)[0], january = add(file, s, 20, '2026-01'), test = { screening: s, method: methods(s)[0], date: '2026-11', result: bad(s) };
    const id = screeningHistory(file, s).find((e) => e.current)!.id;
    expect(january.screeningHistory).toEqual(file.screeningHistory); // Saving an older test again adds no row.
    const later = add(file, s, 20, '2026-12', 'normal'), december = screeningHistory(later, s).find((e) => e.current)!.id;
    for (const after of [recordScreeningTest(file, test, at(20)), correctScreeningTest(file, id, test, at(20)), retractScreeningTest(later, s, december, at(21))]) {
      expect(shown(after, s)).toBe(bad(s));
      // Cervical keeps the old follow-up date for its own card (US-07 AC1o), unless a normal result cleared it.
      expect(fileScreeningRows(after.screenings).filter((r) => [keys(s).status, keys(s).followed].includes(r.screeningKey)).map((r) => r.value)).toEqual(s === 'cervical' && after.screenings.cervicalFollowupDate ? ['2026-03'] : []);
    }
  });
  it('after each of those the plans and the reminder follow the abnormal result again', () => {
    const person = (f: RoadmapFile): RoadmapFile => ({ ...f, profile: { ...f.profile, sex: 'female' as const, birthYear: 1966, birthMonth: 1, heightCm: 165 }, screenings: { ...f.screenings, lungSmokingHistory: 'current_smoker', lungPackYears: 30 } });
    const now = new Date(at(60)), of = (list: Array<{ id: string; priority: string }>) => list.filter((c) => c.id.startsWith(`screening-${s}`)).map((c) => `${c.priority} ${c.id}`);
    const reads = (f: RoadmapFile) => [of(computePlan(person(f), now).results.suggestions), of(computeRecordPlan(person(f), now)!.suggestions),
      computeReminderSchedule(person(f), now).filter((i) => i.category === `screening_${s}`).map((i) => i.dueAt)];
    const file = story(s)[0], test = { screening: s, method: methods(s)[0], date: '2026-11', result: bad(s) }, current = (f: RoadmapFile) => screeningHistory(f, s).find((e) => e.current)!.id;
    const later = add(file, s, 20, '2026-12', 'normal');
    expect(reads(later)).toEqual([[`info screening-${s}-upcoming`], [`info screening-${s}-upcoming`], [s === 'cervical' ? '2031-12-01' : '2027-12-01']]);
    for (const after of [recordScreeningTest(file, test, at(21)), correctScreeningTest(file, current(file), test, at(21)), retractScreeningTest(later, s, current(later), at(21))]) {
      expect(reads(after)).toEqual([[`${s === 'cervical' && after.screenings.cervicalFollowupDate ? 'attention' : 'urgent'} screening-${s}-followup`], [], ['2026-11-01']]);
    }
  });
  // Stated limit (iv).
  it('Edit on the asked test, saved with the result still blank, writes no answer and logs a colorectal test blank', () => {
    const file = story(s)[0], id = screeningHistory(file, s).find((e) => e.current)!.id;
    const edited = correctScreeningTest(file, id, { screening: s, method: methods(s)[0], date: '2026-11', result: '' }, at(20));
    expect([shown(edited, s), november(edited, s), edited.screenings, edited === file]).toEqual([null, [LOGS_SHOWN(s) ? null : bad(s)], file.screenings, !LOGS_SHOWN(s)]);
  });
  // The log of what was last said about each test is kept apart from the record. A date alone says nothing about its result.
  it.runIf(LOGS_SHOWN(s))('generated: two devices, both merge orders. A kept result is the last one given, unless unsynced devices wrote the date or method and the result', () => {
    type Said = Map<string, { n: number; value: string | null }>;
    type Device = { f: RoadmapFile; said: Said; wrote: Record<string, { n: number; by: string }> };
    const seen = { right: 0, mixed: 0 }, MONTHS = ['2026-01', '2026-05', '2026-08', '2026-11'], M = methods(s).slice(0, 2);
    const newer = <T extends { n: number }>(a: T | undefined, b: T | undefined) => (!a || (b && b.n > a.n) ? b! : a);
    for (let run = 0; run < 1500; run++) {
      let seed = run * 7 + 3, sync = 0, n = 1;
      const rand = (k: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * k); };
      const slot = (f: RoadmapFile) => { const e = screeningHistory(f, s).find((x) => x.current); return e && `${e.method} ${e.date}`; };
      let both: Device[] = [0, 1].map(() => ({ f: empty(), said: new Map(), wrote: {} }));
      const join = () => {
        const [a, b] = both, said: Said = new Map(), wrote: Device['wrote'] = {};
        for (const k of [...a.said.keys(), ...b.said.keys()]) said.set(k, newer(a.said.get(k), b.said.get(k)));
        for (const k of ['method', 'date', 'result']) wrote[k] = newer(a.wrote[k], b.wrote[k]);
        return orders(a.f, b.f, n).map((f) => ({ f, said, wrote }));
      };
      for (let step = 0; step < 10; step++, n++) {
        const w = rand(2), d = both[w], was = slot(d.f), op = was ? rand(13) : 0, month = MONTHS[rand(4)], method = M[rand(M.length)], value = [bad(s), bad(s), 'normal'][rand(3)];
        if (op === 12) { const [one] = join(); both = [one, one]; sync++; continue; }
        const f = op < 3 ? add(d.f, s, n, month, value, method) : op < 5 ? form(d.f, s, n, ['date', month]) : op < 7 ? form(d.f, s, n, ['result', value])
          : op === 7 ? upload(d.f, s, n, `${month}-15`) : op === 8 ? form(d.f, s, n, ['method', method]) : form(d.f, s, n, ['status', 'completed'], ['followed', ['2025-12', '2026-03', '2026-06'][rand(3)]]);
        const said = new Map(d.said), now = slot(f), changed = JSON.stringify([f.screenings, f.screeningHistory]) !== JSON.stringify([d.f.screenings, d.f.screeningHistory]);
        if (!changed) continue; // Saving what is already there says nothing new.
        if (op < 3) said.set(`${method} ${month}`, { n, value });
        else if (op === 5 || op === 6) said.set(was!, { n, value });
        else if (now !== was) { if (op !== 7) said.set(was!, { n, value: null }); if (now) said.set(now, { n, value: null }); }
        const moved = ['method', 'date', 'result'].filter((k) => JSON.stringify(f.screenings.fieldStamps?.[field(k as Key)]) !== JSON.stringify(d.f.screenings.fieldStamps?.[field(k as Key)]));
        both = both.map((x, i) => (i === w ? { f, said, wrote: { ...d.wrote, ...Object.fromEntries(moved.map((k) => [k, { n, by: `${sync} ${w}` }])) } } : x));
      }
      const ends = join(), { said, wrote } = ends[0], test = slot(ends[0].f);
      if (!test || shown(ends[0].f, s) !== null) continue;
      const kept = ends.map((e) => screeningHistory(add(e.f, s, n + 1, '2026-12', 'normal'), s).find((e) => `${e.method} ${e.date}` === test)?.result);
      expect(kept[0], `run ${run}: merge order`).toBe(kept[1]);
      if (kept[0] === null) continue;
      if (said.get(test)?.value === kept[0]) { seen.right++; continue; }
      const [byResult, ...others] = [wrote.result, wrote.date, wrote.method].map((x) => x.by.split(' ')); // [syncs before it, device]
      expect(others.some(([when, who]) => when === byResult[0] && who !== byResult[1]), `run ${run}: ${test} kept ${kept[0]}`).toBe(true);
      seen.mixed++;
    }
    expect([seen.right > 20, seen.mixed < seen.right / 10], JSON.stringify(seen)).toEqual([true, true]);
  }, 60_000);
});
// Stated limit (ii). Run 11915 of the generator above, which its 1,500 runs do not reach, step by step.
it('two devices not synced, the date and method on one and the result on the other: the result is kept for the wrong test', () => {
  const s = 'colorectal', [fit, colonoscopy] = methods(s);
  let a = form(add(empty(), s, 1, '2026-11'), s, 3, ['result', bad(s)]);
  a = form(form(form(a, s, 4, ['date', '2026-08']), s, 5, ['date', '2026-11']), s, 6, ['method', colonoscopy]);
  a = form(add(a, s, 8, '2026-05', bad(s), fit), s, 9, ['status', 'completed'], ['followed', '2025-12']);
  const b = add(form(add(empty(), s, 2, '2026-08', 'normal'), s, 7, ['result', bad(s)]), s, 10, '2026-01', 'normal'); // about August's FIT test
  for (const f of orders(a, b, 11)) {
    expect(shown(f, s)).toBeNull();
    expect(screeningHistory(add(f, s, 12, '2026-12', 'normal'), s).filter((e) => e.method === colonoscopy).map((e) => [e.date, e.result])).toEqual([['2026-11', bad(s)]]);
  }
});
it('fieldWrittenAfter: strictly later than each other field, by time then counter; false when a stamp is missing or the object stamp runs ahead', () => {
  const stamp = (n: number, lamport = n) => ({ updatedAt: at(n), lamport }), read = (own: number, fieldStamps: object) => fieldWrittenAfter({ a: 1, ...stamp(own), fieldStamps } as never, 'a', ['b', 'c']);
  const later = { a: stamp(9), b: stamp(1), c: stamp(2) }; expect([read(9, later), read(9, { ...later, b: stamp(9, 8) })]).toEqual([true, true]);
  expect([read(9, { ...later, a: stamp(5), b: stamp(9) }), read(9, { ...later, a: stamp(5), c: stamp(9) }), read(9, { b: stamp(1), c: stamp(2), d: stamp(9) }), read(10, later)]).toEqual([false, false, false, false]);
});
