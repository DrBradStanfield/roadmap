// US-07 AC1l: the stamp of "Not having it (agreed with my doctor)". Its counter is one above the test it is given for.
import { describe, expect, it } from 'vitest';
import { fileScreeningRows, screeningFieldName } from './file-inputs';
import { MCP_TOOLS } from './mcp-tool-catalogue';
import { mergeFiles } from './merge';
import { stampFields } from './merge-fields';
import { migrateFile } from './migrate';
import { cmpClock } from './record-time';
import { stampUpdatedAt } from './record-edits';
import { saveRecordScreening } from './record-writes';
import { createEmptyFile, type RoadmapFile } from './roadmap-file';
import { setScreening } from './state-edits';

const AGREED = 'agreed_not_having';
const METHOD = {
  colorectal: ['colorectal_method', 'fit_annual'], breast: ['breast_frequency', 'annual'], cervical: ['cervical_method', 'hpv_every_5yr'],
  lung: ['lung_screening', 'annual_ldct'], dexa: ['dexa_screening', 'dexa_scan'],
} as const;
type Id = keyof typeof METHOD;
const IDS = Object.keys(METHOD) as Id[];
const at = (second: number) => new Date(Date.UTC(2026, 11, 10, 0, 0, second)).toISOString();
const OPTS = { deviceId: 'b', now: '2026-12-23T12:00:00.000Z' };
const load = (file: RoadmapFile) => migrateFile(JSON.parse(JSON.stringify(file)), OPTS);
const synced = (a: RoadmapFile, b: RoadmapFile) => [load(mergeFiles(a, b, OPTS)), load(mergeFiles(b, a, OPTS))];

function tested(): RoadmapFile {
  let n = 0;
  return IDS.flatMap((id) => [[METHOD[id][0], METHOD[id][1]], [`${id}_last_date`, '2026-10'], [`${id}_result`, id === 'dexa' ? 'osteoporosis' : 'abnormal']])
    .reduce((file, [key, value]) => setScreening(file, key, value, at(n++)), createEmptyFile({ deviceId: 'a', now: at(0) }));
}
const statusKey = (id: Id) => `${id}_followup_status`;
const agree = (file: RoadmapFile, id: Id, when = 100) => saveRecordScreening(file, statusKey(id), AGREED, at(when));
const other = (file: RoadmapFile, when: number) => setScreening(file, 'endometrial_discussion', 'discussed', at(when));
const status = (file: RoadmapFile, id: Id) => fileScreeningRows(file.screenings).find((r) => r.screeningKey === statusKey(id))?.value;
const stampOf = (file: RoadmapFile, key: string) => ({ lamport: 0, ...file.screenings.fieldStamps![screeningFieldName(key)]! });
const testStamps = (file: RoadmapFile, id: Id) => [METHOD[id][0], `${id}_last_date`, `${id}_result`].map((key) => stampOf(file, key).lamport);
/** An answer stamped above every counter. */
const olderAgree = (file: RoadmapFile, id: Id, when = 100) =>
  stampUpdatedAt({ ...file, screenings: stampFields(file.screenings, { [screeningFieldName(statusKey(id))]: AGREED }, at(when)) }, at(when));

describe.each(IDS)('US-07 AC1l: the stamp of the answer, %s', (id) => {
  it('its counter is one above the test\'s, and the next save is above every counter', () => {
    const answered = agree(other(tested(), 50), id);
    expect(stampOf(answered, statusKey(id))).toEqual({ lamport: 1 + Math.max(...testStamps(answered, id)), updatedAt: at(100) });
    expect(status(answered, id)).toBe(AGREED);
    for (const [key, value] of [['endometrial_discussion', 'not_yet'], [statusKey(id), 'not_organized']]) {
      const next = setScreening(answered, key, value, at(110));
      const held = Object.values(answered.screenings.fieldStamps!).map((s) => s!.lamport ?? 0);
      expect(stampOf(next, key).lamport, key).toBe(1 + Math.max(...held));
      expect(status(next, id)).toBe(key === statusKey(id) ? 'not_organized' : AGREED);
    }
  });

  it('it counts only for the test it was given for, on two and on three devices', () => {
    for (const [key, value] of [[`${id}_last_date`, '2026-12'], [`${id}_result`, id === 'dexa' ? 'osteoporosis' : 'abnormal'], METHOD[id]]) {
      const answered = agree(other(other(tested(), 60), 70), id);
      const second = setScreening(tested(), key, value, at(90));
      const third = other(tested(), 95);
      for (const file of synced(answered, second)) {
        expect(status(file, id), key).toBeUndefined();
        expect(synced(file, third).map((f) => status(f, id)), `${key}, three devices`).toEqual([undefined, undefined]);
        expect(status(agree(file, id, 120), id), `${key}, answered for the new test`).toBe(AGREED);
      }
      for (const file of synced(third, second)) expect(synced(file, answered).map((f) => status(f, id)), `${key}, the answer last`).toEqual([undefined, undefined]);
    }
  });

  it('on a clock that is behind it stands over the status it replaces, after any sync', () => {
    for (const before of ['not_organized', 'scheduled', '']) {
      const cloud = saveRecordScreening(other(tested(), 50), statusKey(id), before, at(80));
      const replaced = stampOf(cloud, statusKey(id));
      const answered = agree(cloud, id, 40);
      expect(Date.parse(stampOf(answered, statusKey(id)).updatedAt) - Date.parse(replaced.updatedAt), before).toBe(1);
      expect(Date.parse(answered.meta.updatedAt)).toBeGreaterThan(Date.parse(replaced.updatedAt));
      expect([load(answered), ...synced(answered, cloud)].map((f) => status(f, id)), before).toEqual([AGREED, AGREED, AGREED]);
    }
  });

  it('it counts beside older rows that have no counter', () => {
    const bare = JSON.parse(JSON.stringify(other(tested(), 50), (key, value) => (key === 'lamport' ? undefined : value))) as RoadmapFile;
    const { fieldStamps: _none, ...plain } = bare.screenings;
    for (const old of [bare, { ...bare, screenings: plain }]) expect([agree(old, id), ...synced(agree(old, id), old)].map((f) => status(f, id))).toEqual([AGREED, AGREED, AGREED]);
  });

  it('a saved answer keeps its stamp and its reading', () => {
    const older = olderAgree(other(tested(), 50), id);
    const stamp = stampOf(older, statusKey(id));
    for (const file of [load(older), other(older, 110), ...synced(older, tested())]) {
      expect(stampOf(file, statusKey(id))).toEqual(stamp);
      expect(status(file, id)).toBe(AGREED);
    }
  });
});

it('US-07 AC1l: no connector tool takes the answer', () => {
  expect(JSON.stringify(MCP_TOOLS)).not.toMatch(/agreed_not_having|followup_?status/i);
});

// Each test date is written once, so the date in the record names the save that won.
it('US-07 AC1l: seeded histories on two and three devices: the answer counts exactly for a test it was given for', () => {
  let seed = 20261229;
  const pick = (n: number) => Math.floor((seed = (seed * 1103515245 + 12345) % 2147483648) / 65536) % n;
  const seen = { counts: 0, blank: 0 };
  for (let run = 0; run < 400; run++) {
    const id = IDS[run % IDS.length];
    const dateKey = `${id}_last_date`;
    const dateOf = (file: RoadmapFile) => file.screenings[screeningFieldName(dateKey)] as string;
    const devices = Array.from({ length: 2 + (run % 2) }, () => ({ file: tested(), read: new Set(['2026-10']), behind: run % 4 < 2 ? 0 : pick(3) * 25 }));
    let cloud = { file: tested(), read: new Set(['2026-10']) };
    const tests = new Map<string, Set<string>>();
    const answers = new Map<string, { about: string; read: Set<string> }>();
    const keyOf = (file: RoadmapFile) => JSON.stringify(stampOf(file, statusKey(id)));
    const sync = (d: (typeof devices)[number]) => {
      d.file = synced(d.file, cloud.file)[pick(2)];
      d.read = new Set([...d.read, ...cloud.read]);
      cloud = { file: d.file, read: d.read };
    };
    for (let step = 1; step <= 10; step++) {
      const d = devices[pick(devices.length)];
      const when = 100 + step * 10 - d.behind;
      const what = pick(5);
      if (what === 0) {
        const date = `20${10 + step}-01`;
        tests.set(date, d.read);
        d.file = setScreening(d.file, dateKey, date, at(when));
        d.read = new Set([...d.read, date]);
      } else if (what === 1) {
        d.file = agree(d.file, id, when);
        const same = answers.has(keyOf(d.file));
        answers.set(keyOf(d.file), { about: same ? '' : dateOf(d.file), read: d.read });
        expect(status(d.file, id)).toBe(AGREED);
      } else if (what === 2) d.file = saveRecordScreening(d.file, statusKey(id), 'not_organized', at(when));
      else d.file = other(d.file, when);
      const { fieldStamps, ...own } = d.file.screenings;
      expect(Object.values(fieldStamps!).every((s) => cmpClock({ lamport: 0, ...s! }, { ...own, lamport: own.lamport ?? 0 }) <= 0)).toBe(true);
      if (pick(2)) sync(d);
    }
    for (const d of [...devices, ...devices]) sync(d);
    for (const { file } of devices) {
      if (file.screenings[screeningFieldName(statusKey(id))] !== AGREED) continue;
      const answer = answers.get(keyOf(file))!;
      const date = dateOf(file);
      if (!answer.about) continue; // two answers with one stamp
      if (answer.read.has(date)) {
        // A test date that lost to another one is still read, so only the date it was given for is certain.
        if (answer.about === date) { seen.counts++; expect(status(file, id), `run ${run}`).toBe(AGREED); }
      } else if (tests.get(date)!.has(answer.about)) { seen.blank++; expect(status(file, id), `run ${run}`).toBeUndefined(); }
    }
  }
  expect(seen.counts).toBeGreaterThan(50);
  expect(seen.blank).toBeGreaterThan(10);
});
