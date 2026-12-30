// US-07 AC1l: "Not having it (agreed with my doctor)" on the website's store and the iPhone's engine, over one Dropbox.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConflictError } from '../../packages/health-core/src/adapter';
import { countedScreenings, fileScreeningRows, screeningFieldName } from '../../packages/health-core/src/file-inputs';
import { screeningWrites } from '../../packages/health-core/src/input-form';
import { MemoryAdapter } from '../../packages/health-core/src/memory-adapter';
import { computePlan } from '../../packages/health-core/src/plan';
import type { RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { screeningsToInputs } from '../../packages/health-core/src/screening-inputs';
import { RoadmapStore } from '../../widget-src/src/storage/roadmap-store';
import { FakeDropbox, phone, type Server } from './cloud.test-helpers';
import { applyEdit, newRecord } from './my-data';

const AGREED = 'agreed_not_having';
const METHOD = {
  colorectal: ['colorectal_method', 'fit_annual'], breast: ['breast_frequency', 'annual'], cervical: ['cervical_method', 'hpv_every_5yr'],
  lung: ['lung_screening', 'annual_ldct'], dexa: ['dexa_screening', 'dexa_scan'],
} as const;
type Id = keyof typeof METHOD;
const IDS = Object.keys(METHOD) as Id[];
const NOW = new Date('2026-12-28T12:00:00.000Z');
const at = (day: number, second = 0) => new Date(Date.UTC(2026, 11, day, 9, 0, second)).toISOString();

function tested(): RoadmapFile {
  let second = 0;
  const answers = [['lung_smoking_history', 'former_smoker'], ['lung_pack_years', '30'],
    ...IDS.flatMap((id) => [METHOD[id], [`${id}_last_date`, '2026-06'], [`${id}_result`, id === 'dexa' ? 'osteoporosis' : 'abnormal']])];
  return [{ kind: 'profile', sex: 'female', birthYear: 1966, birthMonth: 1, height: 165 } as const, ...answers.map(([key, value]) => ({ kind: 'screening', key, value }) as const)]
    .reduce((file, edit) => {
      const out = applyEdit(file, edit, at(1, second++));
      if (!out.ok) throw new Error(out.message);
      return out.file;
    }, newRecord(at(1), 'seed', 'en-NZ', 'Pacific/Auckland'));
}

interface Device { file(): RoadmapFile; save(key: string, value: string, now: string): void; online(on: boolean): void; sync(): Promise<void> }

async function website(box: FakeDropbox): Promise<Device> {
  let on = true;
  const reach = () => { if (!on) throw new TypeError('Failed to fetch'); };
  class Cloud extends MemoryAdapter {
    async read() { reach(); return { body: JSON.parse(box.file!.text), version: String(box.file!.rev) }; }
    async write(_name: string, body: object, version: string | null) {
      reach();
      if (version !== String(box.file!.rev)) throw new ConflictError('moved');
      box.put(body as RoadmapFile);
      return { version: String(box.file!.rev) };
    }
  }
  const store = await RoadmapStore.create(new Cloud());
  return {
    file: () => store.file,
    save(key, value, now) {
      vi.setSystemTime(new Date(now));
      for (const [k, v] of screeningWrites(screeningsToInputs(fileScreeningRows(store.file.screenings), new Date(now)), key, value)) store.saveScreening(k, v, store.shownErase);
      vi.setSystemTime(NOW);
    },
    online: (value) => { on = value; },
    async sync() { await store.flush(); await store.refreshSaved(); await store.flush(); },
  };
}

async function iphone(box: FakeDropbox, name = 'phone'): Promise<Device> {
  const server: Server = { online: true, answer: (url, headers, body) => box.answer(url, headers, body) };
  const { engine, state } = await phone(server);
  const opened = JSON.parse(await engine.cloudOpen('dropbox', name, false, false)) as { record: string; erase: string };
  let text = opened.record;
  let told = 0;
  return {
    file: () => JSON.parse(text) as RoadmapFile,
    save(key, value, now) {
      const out = JSON.parse(engine.cloudEdit(JSON.stringify({ kind: 'screening', key, value }), opened.erase, 'si', now));
      if (!out.ok) throw new Error(JSON.stringify(out));
      text = out.record;
      told = state.events.length;
    },
    online: (value) => { server.online = value; },
    async sync() {
      await engine.cloudFlush(); await engine.cloudRefresh(); await engine.cloudFlush();
      const news = state.events.slice(told).filter(([event]) => event === 'changed').at(-1);
      if (news) text = (JSON.parse(news[1]) as { record: string }).record;
    },
  };
}

const reads = (file: RoadmapFile, id: Id) => [countedScreenings(file.screenings)[screeningFieldName(`${id}_followup_status`)] ?? null,
  computePlan(file, NOW).results.suggestions.some((c) => c.id.startsWith(`screening-${id}`) && c.priority === 'urgent')];
const box = () => { const dropbox = new FakeDropbox(); dropbox.put(tested()); return dropbox; };

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW); });
afterEach(() => { vi.useRealTimers(); });

describe.each(IDS)('US-07 AC1l: the answer over one cloud, %s', (id) => {
  const status = `${id}_followup_status`;

  it.each([
    ['website, then iPhone', [website, iphone]], ['iPhone, then website', [iphone, website]], ['two iPhones', [iphone, iphone]], ['website and two iPhones', [website, iphone, iphone]],
  ])('it counts only for the test it was given for, in both sync orders: %s', async (_pair, kinds) => {
    for (const turned of [false, true]) {
      const dropbox = box();
      const devices = await Promise.all(kinds.map((make, i) => make(dropbox, `device${i}`)));
      const [answering, entering, third] = devices;
      for (const d of devices) d.online(false);
      entering.save(`${id}_last_date`, '2026-12', at(15));
      third?.save('endometrial_discussion', 'discussed', at(16));
      answering.save(status, 'not_organized', at(20));
      answering.save(status, AGREED, at(21));
      expect(reads(answering.file(), id)).toEqual([AGREED, false]);
      const order = turned ? [...devices].reverse() : devices;
      for (const d of [...order, ...order]) { d.online(true); await d.sync(); }
      for (const file of [dropbox.record, ...devices.map((d) => d.file())]) {
        expect(file.screenings[screeningFieldName(`${id}_last_date`)]).toBe('2026-12');
        expect(reads(file, id)).toEqual([null, true]);
      }
      answering.save(status, AGREED, at(22));
      await answering.sync();
      for (const file of [dropbox.record, answering.file()]) expect(reads(file, id), 'given for the new test').toEqual([AGREED, false]);
    }
  });

  it.each([['website', website], ['iPhone', iphone]])('on a clock that is behind it stands after the sync: %s', async (_name, make) => {
    for (const before of ['not_organized', 'scheduled']) {
      const dropbox = box();
      const [behind, right] = [await make(dropbox), await iphone(dropbox, 'right')];
      right.save(status, before, at(21));
      await right.sync(); await behind.sync();
      expect(reads(behind.file(), id)[0]).toBe(before);
      behind.save(status, AGREED, at(11));
      for (const d of [behind, right, behind]) await d.sync();
      for (const file of [dropbox.record, behind.file(), right.file()]) expect(reads(file, id), before).toEqual([AGREED, false]);
    }
  });

  it('the website and the iPhone give it the same stamp', async () => {
    const [site, app] = [await website(box()), await iphone(box())];
    for (const d of [site, app]) { d.save('endometrial_discussion', 'discussed', at(20)); d.save(status, AGREED, at(21)); }
    expect(site.file().screenings).toEqual(app.file().screenings);
  });
});
