import { describe, expect, it } from 'vitest';
import { add as addDay, FakeDrive, FakeDropbox, phone, relaunch, withOtherCopy, type Server } from './cloud.test-helpers';
import { newRecord } from './my-data';
import type { RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { removeValues } from '../../packages/health-core/src/record-remove';

const D = '2026-12-20';
const at = (hm: string, day = D) => `${day}T${hm}:00.000Z`;
const blank = () => newRecord(at('06:00', '2026-12-01'), 'web', 'en-NZ', 'Pacific/Auckland');
type Device = Awaited<ReturnType<typeof phone>> & { erase: string };

async function device(cloud: Server, name: string, provider = 'dropbox'): Promise<Device> {
  const p = await phone(cloud) as Device;
  p.erase = (JSON.parse(await p.engine.cloudOpen(provider, name, false, false)) as { erase: string }).erase;
  return p;
}
const edit = (d: Device, change: object, now: string) => expect(JSON.parse(d.engine.cloudEdit(JSON.stringify(change), d.erase, 'si', now))).toMatchObject({ ok: true });
const onPaper = (d: Awaited<ReturnType<typeof phone>>, record: string, change: object, now: string) =>
  (JSON.parse(d.engine.applyEditJson(record, JSON.stringify(change), now, 'iphone')) as { record: string }).record;
const phoneCopy = (d: Awaited<ReturnType<typeof phone>>) => JSON.parse(d.state.phoneText!) as RoadmapFile;

let n = 0;
const sample = (metricType: string, value: number, measuredAt: string, extra = {}) => ({ externalId: `hk-${++n}`, metricType, value, measuredAt, ...extra });
const health = (...samples: object[]) => ({ kind: 'appleHealth', samples });
interface Kind { typed(v: number): object; read(v: number, t: string): object; metric: string; t: number; h: number }
const KINDS: Record<'weight' | 'waist' | 'blood pressure', Kind> = {
  weight: { typed: (v: number) => ({ kind: 'add', metric: 'weight', value: v, day: D }), read: (v: number, t: string) => health(sample('weight', v, t)), metric: 'weight', t: 82, h: 85 },
  waist: { typed: (v: number) => ({ kind: 'add', metric: 'waist', value: v, day: D }), read: (v: number, t: string) => health(sample('waist', v, t)), metric: 'waist', t: 90, h: 94 },
  'blood pressure': {
    typed: (v: number) => ({ kind: 'bloodPressure', systolic: v, diastolic: v - 45, day: D }),
    read: (v: number, t: string) => { const pairId = `p-${++n}`; return health(sample('systolic_bp', v, t, { pairId }), sample('diastolic_bp', v - 45, t, { pairId })); },
    metric: 'systolic_bp', t: 130, h: 145,
  },
};
const WEIGHT = KINDS.weight;
const on = (f: RoadmapFile, metric = 'weight', day = D) => f.measurements.filter((r) => r.metricType === metric && r.status === 'active' && r.recordedAt.startsWith(day)).map((r) => r.value);
const all = (f: RoadmapFile, metric = 'weight') => f.measurements.filter((r) => r.metricType === metric).map((r) => r.value).sort();
async function settle(...devices: Device[]) {
  for (const d of [...devices, ...devices]) { expect(await d.engine.cloudFlush()).toBe('saved'); await d.engine.cloudRefresh(); }
}
async function start(record = blank()) {
  const drop = new FakeDropbox();
  drop.put(record);
  return { drop, web: await device(drop, 'web'), iphone: await device(drop, 'iphone') };
}
/** Typed on the website and saved; the phone has not read it. */
async function typedFirst(kind = WEIGHT) {
  const s = await start();
  edit(s.web, kind.typed(kind.t), at('11:00'));
  expect(await s.web.engine.cloudFlush()).toBe('saved');
  return s;
}

describe('US-25 AC13j: typed on the website, then the iPhone imports before it reads the cloud', () => {
  for (const [name, kind] of Object.entries(KINDS)) {
    it.each([
      ['taken after the typing', at('19:00'), at('19:05')],
      ['taken before the typing', at('07:00'), at('19:05')],
      ['on a phone whose clock is behind', at('07:00'), at('07:30')],
    ])(`${name}: a reading %s`, async (_name, measuredAt, now) => {
      const { drop, web, iphone } = await typedFirst(kind);
      edit(iphone, kind.read(kind.h, measuredAt), now);
      expect(on(phoneCopy(iphone), kind.metric)).toEqual([kind.h]); // shown at once, before the save
      await settle(iphone, web);
      for (const file of [drop.record, phoneCopy(iphone), phoneCopy(web)]) {
        expect(on(file, kind.metric)).toEqual([kind.t]);
        expect(all(file, kind.metric)).toEqual([kind.t, kind.h].sort());
      }
      if (name === 'blood pressure') expect(on(drop.record, 'diastolic_bp')).toEqual([kind.t - 45]);
      // The same reading handed over again adds nothing.
      const again = drop.record.measurements.filter((r) => r.source === 'apple_health');
      const before = JSON.stringify(drop.record.measurements);
      edit(iphone, health(...again.map((r) => sample(r.metricType, r.value, r.recordedAt, { externalId: r.externalId, ...(again.length > 1 ? { pairId: 'again' } : null) }))), at('20:00'));
      await settle(iphone, web);
      expect(JSON.stringify(drop.record.measurements)).toBe(before);
    });

    it(`${name}: another day, older or newer, keeps both`, async () => {
      for (const day of ['2026-12-18', '2026-12-22']) {
        const { drop, web, iphone } = await typedFirst(kind);
        edit(iphone, kind.read(kind.h, at('07:00', day)), at('07:05', '2026-12-23'));
        await settle(iphone, web);
        expect([on(drop.record, kind.metric), on(drop.record, kind.metric, day)]).toEqual([[kind.t], [kind.h]]);
      }
    });

    it(`${name}: a phone that read the cloud first skips the reading, as before`, async () => {
      const { drop, web, iphone } = await typedFirst(kind);
      await iphone.engine.cloudRefresh();
      edit(iphone, kind.read(kind.h, at('19:00')), at('19:05'));
      await settle(iphone, web);
      expect(all(drop.record, kind.metric)).toEqual([kind.t]);
    });
  }
});

describe('US-25 AC13j: every way the phone\'s copy meets the cloud\'s', () => {
  it('coming on screen: the re-read and the import side by side', async () => {
    const { drop, web, iphone } = await typedFirst();
    drop.delay = 60;
    iphone.engine.cloudVisible();
    await new Promise((r) => setTimeout(r, 10));
    edit(iphone, WEIGHT.read(85, at('19:00')), at('19:05'));
    await new Promise((r) => setTimeout(r, 700));
    drop.delay = 0;
    await settle(iphone, web);
    expect(on(drop.record)).toEqual([82]);
  });

  it('a reading that lands while a save is on its way', async () => {
    const { drop, web, iphone } = await typedFirst();
    edit(iphone, JSON.parse(addDay('2026-12-10')) as object, at('19:00'));
    drop.delay = 60;
    const saving = iphone.engine.cloudFlush();
    await new Promise((r) => setTimeout(r, 90)); // the cloud is read, the write is out
    edit(iphone, WEIGHT.read(85, at('19:00')), at('19:05'));
    await saving;
    drop.delay = 0;
    await settle(iphone, web);
    expect([on(drop.record), on(phoneCopy(iphone))]).toEqual([[82], [82]]);
  });

  it('the website writes between the phone\'s read and its upload', async () => {
    const { drop, web, iphone } = await start();
    edit(web, WEIGHT.typed(82), at('11:00'));
    const typed = phoneCopy(web);
    edit(iphone, WEIGHT.read(85, at('19:00')), at('19:05'));
    drop.beforeNextUpload = () => drop.put(typed);
    expect(await iphone.engine.cloudFlush()).toBe('saved');
    expect(on(drop.record)).toEqual([82]);
  });

  it('a re-read finds a cloud file that lost the reading it had saved', async () => {
    const { drop, web, iphone } = await start();
    edit(web, WEIGHT.typed(82), at('11:00'));
    const typed = phoneCopy(web);
    edit(iphone, WEIGHT.read(85, at('19:00')), at('19:05'));
    expect(await iphone.engine.cloudFlush()).toBe('saved');
    drop.put(typed); // another writer's copy went over it
    await iphone.engine.cloudRefresh();
    await settle(iphone);
    expect([on(phoneCopy(iphone)), all(phoneCopy(iphone))]).toEqual([[82], [82, 85]]);
  });

  it('a second iPhone that saw the reading in a re-read, when a racing write takes it out of the cloud', async () => {
    const { drop, web, iphone } = await start();
    const second = await device(drop, 'iphone-2');
    edit(web, WEIGHT.typed(82), at('11:00'));
    const typed = phoneCopy(web);
    edit(iphone, WEIGHT.read(85, at('19:00')), at('19:05'));
    expect(await iphone.engine.cloudFlush()).toBe('saved');
    await second.engine.cloudRefresh();
    drop.put(typed);
    edit(second, JSON.parse(addDay('2026-12-10')) as object, at('19:30'));
    expect(await second.engine.cloudFlush()).toBe('saved');
    expect([on(drop.record), all(drop.record).filter((v) => v !== 81)]).toEqual([[82], [82, 85]]);
  });

  it('a second iPhone that saw the reading when it opened, the same', async () => {
    const { drop, web, iphone } = await start();
    edit(web, WEIGHT.typed(82), at('11:00'));
    const typed = phoneCopy(web);
    edit(iphone, WEIGHT.read(85, at('19:00')), at('19:05'));
    expect(await iphone.engine.cloudFlush()).toBe('saved');
    const second = await device(drop, 'iphone-2');
    drop.put(typed); // a racing write
    await second.engine.cloudRefresh();
    edit(second, JSON.parse(addDay('2026-12-10')) as object, at('19:30'));
    expect(await second.engine.cloudFlush()).toBe('saved');
    expect([on(drop.record), all(drop.record).filter((v) => v !== 81)]).toEqual([[82], [82, 85]]);
  });

  it('imported with no session open, the app closed, the next launch opens the pending copy', async () => {
    const { drop, web, iphone } = await typedFirst();
    const file = onPaper(iphone, JSON.stringify(blank()), WEIGHT.read(85, at('19:00')), at('19:05'));
    const next = await relaunch(drop, { ...iphone.state, pending: true, generation: 5 }, file) as Device;
    await next.engine.cloudOpen('dropbox', 'iphone', false, false);
    await settle(next, web);
    expect([on(drop.record), on(phoneCopy(next)), all(drop.record)]).toEqual([[82], [82], [82, 85]]);
  });

  it('imported offline and the app closed, sent at a later launch', async () => {
    const { drop, web, iphone } = await typedFirst();
    drop.online = false;
    edit(iphone, WEIGHT.read(85, at('19:00')), at('19:05'));
    expect(await iphone.engine.cloudFlush()).toBe('failed');
    drop.online = true;
    const next = await relaunch(drop, iphone.state) as Device;
    await next.engine.cloudOpen('dropbox', 'iphone', false, false);
    await settle(next, web);
    expect([on(drop.record), all(drop.record)]).toEqual([[82], [82, 85]]);
  });

  it('the app used alone with Apple Health, then connected: every past day keeps its typed value, other days their reading', async () => {
    const days = ['2026-12-05', '2026-12-08', '2026-12-11'];
    const maker = await phone(new FakeDropbox());
    let cloud = JSON.stringify(blank());
    for (const day of days) cloud = onPaper(maker, cloud, { kind: 'add', metric: 'weight', value: 82, day }, at('11:00', day));
    const drop = new FakeDropbox();
    drop.put(JSON.parse(cloud) as RoadmapFile);
    const solo = await phone(drop);
    const alone = JSON.stringify(newRecord(at('19:00'), 'iphone', 'en-NZ', 'Pacific/Auckland'));
    solo.state.phoneText = onPaper(solo, alone, health(...[...days, '2026-12-12'].map((day) => sample('weight', 85, at('07:00', day)))), at('19:05'));
    await solo.engine.cloudOpen('dropbox', 'iphone', true, false);
    await solo.engine.cloudFlush();
    expect(days.map((day) => on(drop.record, 'weight', day))).toEqual([[82], [82], [82]]);
    expect(on(drop.record, 'weight', '2026-12-12')).toEqual([85]);
    expect(drop.record.measurements).toHaveLength(7);
  });

  it('Disconnect with an import the cloud refused: the copy left on the phone keeps the typed value', async () => {
    const { drop, iphone } = await typedFirst();
    edit(iphone, WEIGHT.read(85, at('19:00')), at('19:05'));
    drop.full = true;
    expect(await iphone.engine.cloudClose(true)).toBe('copied');
    expect([on(phoneCopy(iphone)), all(phoneCopy(iphone))]).toEqual([[82], [82, 85]]);
  });

  it.each([[true], [false]])('Google Drive with two copies, the typed value in the one the app writes: %s', async (inFirst) => {
    const typed = JSON.parse(onPaper(await phone(new FakeDropbox()), JSON.stringify(blank()), WEIGHT.typed(82), at('11:00'))) as RoadmapFile;
    const drive = withOtherCopy(new FakeDrive(), JSON.stringify(inFirst ? blank() : typed));
    drive.put(blank());
    const iphone = await phone(drive) as Device;
    // The phone opens before the typed value is there.
    iphone.state.phoneText = onPaper(iphone, JSON.stringify(blank()), WEIGHT.read(85, at('19:00')), at('19:05'));
    iphone.state.pending = true;
    if (inFirst) drive.put(typed);
    await iphone.engine.cloudOpen('google-drive', 'iphone', false, false);
    expect(await iphone.engine.cloudFlush()).toBe('saved');
    expect([on(drive.record), all(drive.record), on(phoneCopy(iphone))]).toEqual([[82], [82, 85], [82]]);
  });
});

describe('US-25 AC13j: corrections, removals, erases', () => {
  async function imported() {
    const s = await start();
    edit(s.iphone, WEIGHT.read(85, at('07:00')), at('07:05'));
    await settle(s.iphone, s.web);
    return { ...s, row: s.drop.record.measurements[0] };
  }

  it('a typed correction holds against a second reading, and against a second iPhone importing the corrected one', async () => {
    const { drop, web, iphone, row } = await imported();
    const second = await device(new FakeDropbox(), 'iphone-2');
    edit(web, { kind: 'correct', id: row.id, value: 82 }, at('11:00'));
    expect(await web.engine.cloudFlush()).toBe('saved');
    edit(iphone, WEIGHT.read(86, at('19:00')), at('19:05'));
    await settle(iphone, web);
    expect(on(drop.record)).toEqual([82]);
    second.state.phoneText = onPaper(second, JSON.stringify(blank()), health(sample('weight', 85, at('07:00'), { externalId: row.externalId })), at('19:10'));
    const late = await relaunch(drop, { ...second.state, pending: true, generation: 5 }) as Device;
    await late.engine.cloudOpen('dropbox', 'iphone-2', false, false);
    await settle(late, web, iphone);
    expect(on(drop.record)).toEqual([82]);
  });

  it('a value the person removed: that reading never returns, a new one that day lands', async () => {
    const { drop, web, iphone, row } = await imported();
    const gone = removeValues(drop.record, [row.id], at('11:00'));
    if (!gone.ok) throw new Error('remove');
    drop.put(gone.file);
    await web.engine.cloudRefresh();
    edit(iphone, health(sample('weight', 85, at('07:00'), { externalId: row.externalId })), at('19:04'));
    await settle(iphone, web);
    expect(on(drop.record)).toEqual([]);
    edit(iphone, WEIGHT.read(86, at('19:00')), at('19:05'));
    await settle(iphone, web);
    expect(on(drop.record)).toEqual([86]);
  });

  it('erased on the website: a reading imported since lands, and gives way to a value typed after the erase', async () => {
    for (const typedAfter of [false, true]) {
      const { drop, web, iphone } = await typedFirst();
      await iphone.engine.cloudRefresh();
      const erased = JSON.parse(await web.engine.cloudErase(null, at('12:00'))) as { success: boolean };
      expect(erased.success).toBe(true);
      const now = new Date().toISOString();
      const day = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10); // past in every time zone
      web.erase = (JSON.parse(await web.engine.cloudOpen('dropbox', 'web', false, false)) as { erase: string }).erase;
      if (typedAfter) edit(web, { kind: 'add', metric: 'weight', value: 80, day }, now);
      expect(await web.engine.cloudFlush()).toBe('saved');
      edit(iphone, health(sample('weight', 86, `${day}T00:00:00Z`)), new Date().toISOString());
      expect(await iphone.engine.cloudFlush()).toBe('saved');
      expect(on(drop.record, 'weight', day)).toEqual([typedAfter ? 80 : 86]);
      expect(all(drop.record)).not.toContain(82);
    }
  });
});

describe('US-25 AC13j: a blood pressure is one reading', () => {
  it.each([[145, 98], [150, 92]])('typed 130/80 on the website; the phone imports 150/98 and it is corrected there to %s/%s before the sync: the later typed pair, whole', async (systolic, diastolic) => {
    const { drop, web, iphone } = await start();
    edit(web, { kind: 'bloodPressure', systolic: 130, diastolic: 80, day: D }, at('11:00'));
    expect(await web.engine.cloudFlush()).toBe('saved');
    drop.online = false;
    edit(iphone, health(sample('systolic_bp', 150, at('19:00'), { pairId: 'one' }), sample('diastolic_bp', 98, at('19:00'), { pairId: 'one' })), at('19:05'));
    const seenIds = phoneCopy(iphone).measurements.map((r) => r.id);
    edit(iphone, { kind: 'bloodPressure', systolic, diastolic, day: D, replace: true, seenIds }, at('19:10'));
    drop.online = true;
    await settle(iphone, web);
    for (const file of [drop.record, phoneCopy(iphone), phoneCopy(web)]) expect([on(file, 'systolic_bp'), on(file, 'diastolic_bp')].flat()).toEqual([systolic, diastolic]);
  });

  it.each([['before', false], ['after', true]])('the maintainer\'s case: 122/72 typed and corrected to 124 in a browser that syncs last, %s it read the cloud', async (_name, reads) => {
    const drop = new FakeDropbox();
    drop.put(blank());
    const [a, b, iphone] = [await device(drop, 'a'), await device(drop, 'b'), await device(drop, 'iphone')];
    drop.online = false;
    edit(a, { kind: 'bloodPressure', systolic: 122, diastolic: 72, day: D }, at('11:00'));
    edit(a, { kind: 'correct', id: phoneCopy(a).measurements.find((r) => r.metricType === 'systolic_bp')!.id, value: 124 }, at('13:00'));
    await a.engine.cloudFlush();
    drop.online = true;
    edit(b, { kind: 'bloodPressure', systolic: 135, diastolic: 85, day: D }, at('12:00'));
    expect(await b.engine.cloudFlush()).toBe('saved');
    edit(iphone, KINDS['blood pressure'].read(150, at('19:00')), at('19:05'));
    expect(await iphone.engine.cloudFlush()).toBe('saved');
    if (reads) await a.engine.cloudRefresh();
    await settle(a, b, iphone);
    for (const file of [drop.record, phoneCopy(a), phoneCopy(b), phoneCopy(iphone)]) expect([on(file, 'systolic_bp'), on(file, 'diastolic_bp')]).toEqual([[124], [72]]);
    expect(all(drop.record, 'systolic_bp')).toEqual([122, 124, 135, 150]);
  });

  it.each([['the correction', true], ['the import', false]])('145/95 imported, corrected to 130 on the website, 150/98 imported since: 130/95 when %s is sent first', async (_name, correctionFirst) => {
    const { drop, web, iphone } = await start();
    const cuff = (systolic: number, diastolic: number, t: string) => health(sample('systolic_bp', systolic, t, { pairId: t }), sample('diastolic_bp', diastolic, t, { pairId: t }));
    edit(iphone, cuff(145, 95, at('07:00')), at('07:05'));
    await settle(iphone, web);
    drop.online = false;
    edit(web, { kind: 'correct', id: phoneCopy(web).measurements.find((r) => r.metricType === 'systolic_bp')!.id, value: 130 }, at('11:00'));
    edit(iphone, cuff(150, 98, at('19:00')), at('19:05'));
    drop.online = true;
    await settle(...(correctionFirst ? [web, iphone] : [iphone, web]));
    for (const file of [drop.record, phoneCopy(web), phoneCopy(iphone)]) expect([on(file, 'systolic_bp'), on(file, 'diastolic_bp')]).toEqual([[130], [95]]);
  });
});

describe('US-25 AC13j: the reading reached the cloud first', () => {
  it('typed on a website that is offline', async () => {
    const { drop, web, iphone } = await start();
    edit(web, WEIGHT.typed(82), at('11:00'));
    edit(iphone, WEIGHT.read(85, at('19:00')), at('19:05'));
    await settle(iphone, web);
    expect([on(drop.record), all(drop.record)]).toEqual([[82], [82, 85]]);
  });

  it('a phone clock an hour ahead, its reading in the cloud first, the value typed without reading it', async () => {
    const { drop, web, iphone } = await start();
    edit(iphone, WEIGHT.read(85, at('07:00')), at('11:30'));
    expect(await iphone.engine.cloudFlush()).toBe('saved');
    edit(web, WEIGHT.typed(82), at('11:00'));
    await settle(web, iphone);
    expect([on(drop.record), all(drop.record)]).toEqual([[82], [82, 85]]);
  });

  it('limit: a second iPhone that never read the removal imports the removed reading as its own', async () => {
    const { drop, web, iphone } = await start();
    const reading = sample('weight', 85, at('07:00'));
    edit(iphone, health(reading), at('07:05'));
    await settle(iphone, web);
    const second = onPaper(iphone, JSON.stringify(blank()), health(reading), at('19:05'));
    const gone = removeValues(drop.record, [drop.record.measurements[0].id], at('11:00'));
    if (!gone.ok) throw new Error('remove');
    drop.put(gone.file);
    const late = await relaunch(drop, { ...iphone.state, pending: true, generation: 5 }, second) as Device;
    await late.engine.cloudOpen('dropbox', 'iphone-2', false, false);
    await late.engine.cloudFlush();
    expect(on(drop.record)).toEqual([85]);
  });
});

describe('US-25 AC13j: a blood pressure in the crisis range stands above a typed value', () => {
  const cuff = (systolic: number, diastolic: number, t: string, id = t) => health(sample('systolic_bp', systolic, t, { externalId: `s-${id}`, pairId: id }), sample('diastolic_bp', diastolic, t, { externalId: `d-${id}`, pairId: id }));
  const typedPair = (systolic: number, diastolic: number) => ({ kind: 'bloodPressure', systolic, diastolic, day: D });
  const shown = (file: RoadmapFile) => `${on(file, 'systolic_bp').join('+')}/${on(file, 'diastolic_bp').join('+')}`;
  const everywhere = async (drop: FakeDropbox, want: string, ...devices: Device[]) => { await settle(...devices); for (const file of [drop.record, ...devices.map(phoneCopy)]) expect(shown(file)).toBe(want); };

  it.each([['had read the typed value', true], ['had not read it', false]])('the phone %s, either one synced first', async (_name, reads) => {
    for (const webFirst of [true, false]) for (const [systolic, diastolic] of [[180, 80], [150, 120]]) {
      const { drop, web, iphone } = await start();
      drop.online = reads;
      edit(web, typedPair(125, 80), at('11:00'));
      if (reads) { await settle(web); await iphone.engine.cloudRefresh(); }
      edit(iphone, cuff(systolic, diastolic, at('19:00')), at('19:05'));
      drop.online = true;
      await everywhere(drop, `${systolic}/${diastolic}`, ...(webFirst ? [web, iphone] : [iphone, web]));
    }
  });

  it('just below the range the typed value stands', async () => {
    const { drop, web, iphone } = await start();
    edit(web, typedPair(125, 80), at('11:00'));
    edit(iphone, cuff(179, 119, at('19:00')), at('19:05'));
    await everywhere(drop, '125/80', web, iphone);
  });

  it('corrected on the website: the same reading from a second iPhone, and handed over again, does not return', async () => {
    const { drop, web, iphone } = await start();
    const second = await device(drop, 'iphone-2');
    edit(iphone, cuff(185, 125, at('19:00'), 'one'), at('19:05'));
    await settle(iphone, web);
    drop.online = false;
    edit(second, cuff(185, 125, at('19:00'), 'one'), at('19:40'));
    drop.online = true;
    edit(web, { ...typedPair(125, 80), replace: true, seenIds: phoneCopy(web).measurements.filter((r) => r.metricType.endsWith('_bp') && r.status === 'active').map((r) => r.id) }, at('19:30'));
    await everywhere(drop, '125/80', web, second, iphone);
    edit(iphone, cuff(185, 125, at('19:00'), 'one'), at('20:00'));
    await everywhere(drop, '125/80', iphone, web, second);
  });
});
