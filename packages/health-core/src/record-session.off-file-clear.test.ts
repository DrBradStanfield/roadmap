/**
 * US-11 AC6, AC18: this device's off-file data (drafts, kept answers, stored
 * originals) is stored with the erase each entry was written under, and the
 * session clears for the erase its record is at, at each open, save, re-read
 * and erase: every entry written under an earlier erase goes, every entry
 * written under that erase or a later one stays, whatever order the tabs take
 * the erase in. At open, entries written before they carried an erase take
 * the record's (the web host first offers the erase older pages kept, in
 * widget-src/src/storage/web-record-host.off-file-stamps.test.ts).
 *
 * The fake host below models the web host's rule (one owner: the store this
 * device has chosen, with no log-off since load; a clear removes only earlier
 * entries); the browser itself is pinned in
 * widget-src/src/storage/off-file-clear-pins.test.tsx.
 */
import { describe, expect, it } from 'vitest';
import { ROADMAP_FILE_NAME } from './adapter';
import { eraseLater } from './erase-identity';
import { MemoryAdapter, MemoryCloud } from './memory-adapter';
import { RecordSession } from './record-session';
import type { RecordHost } from './record-host';
import { createMeasurement, type FileDocument } from './roadmap-file';

let clock = Date.parse('2026-10-21T10:00:00.000Z');
const later = () => { clock += 60_000; };

type Kind = 'draft' | 'answer' | 'original';
/** One device: the store it has chosen, and each entry it keeps with the erase it was written under (null: none). */
interface Device {
  chosen: string;
  loggedOff: boolean;
  entries: Map<string, { kind: Kind; erase: string | null }>;
}

const newDevice = (chosen: string): Device => ({ chosen, loggedOff: false, entries: new Map() });

/** A MemoryAdapter standing for the store `id`. */
function provider(cloud: MemoryCloud, id: string): MemoryAdapter {
  return Object.defineProperty(new MemoryAdapter(cloud), 'id', { value: id });
}

function fakeHost(store: MemoryAdapter, device: Device) {
  const clears = { calls: 0, failing: false, erases: [] as string[] };
  const reports: Array<{ op: string; repeat: boolean }> = [];
  const mirrorCloud = new MemoryCloud();
  let pending = false;
  const owns = () => !device.loggedOff && device.chosen === store.id;
  const host = {
    tier: 'cloud',
    store,
    clearOffFileData: (keep: ReadonlySet<string>, erase: string) => {
      clears.erases.push(erase);
      if (!owns()) return;
      clears.calls += 1;
      if (clears.failing) throw new Error('clear refused');
      for (const [name, entry] of [...device.entries]) {
        // A plain entry counts as the earliest; an original a live document names stays.
        if (eraseLater(erase, entry.erase ?? '') && !(entry.kind === 'original' && keep.has(name))) device.entries.delete(name);
      }
    },
    adoptLegacyOffFile: (erase: string) => {
      if (!owns()) return;
      for (const entry of device.entries.values()) entry.erase ??= erase;
    },
    ownsOffFileData: owns,
    deviceId: () => 'phone',
    clock: { now: () => clock },
    timers: { set: () => ({}), clear: () => {} },
    remoteChanged: () => {},
    failureCause: () => 'other',
    report: (_error: unknown, at: { op: string; repeat: boolean }) => void reports.push({ op: at.op, repeat: at.repeat }),
    mirror: {
      adapter: new MemoryAdapter(mirrorCloud),
      pending: { get: () => pending, set: () => { pending = true; }, clear: () => { pending = false; } },
      writesStopped: () => false,
      wipe: async () => mirrorCloud.files.clear(),
      opened: () => {},
    },
  } as unknown as RecordHost;
  return { host, device, clears, reports, mirrorCloud };
}

const weight = (id: string, day: string) =>
  createMeasurement({ id, metricType: 'weight', value: 80, recordedAt: day, createdAt: new Date(clock).toISOString() });
const doc = (id: string, fileRef: string): FileDocument => ({
  id, title: id, type: 'pathology_report', date: '2026-10-20', fileRef, contentHash: 'sha256-x', mimeType: 'application/pdf',
  extractedText: '', addedAt: new Date(clock).toISOString(), metadata: {}, sourceFileName: `${id}.pdf`,
});
const epoch = (identity: string) => (JSON.parse(identity) as [number, string | null])[0];
/** An entry a page wrote under the erase it showed. */
const write = (device: Device, name: string, erase: string | null, kind: Kind = 'draft') => void device.entries.set(name, { kind, erase });
const names = (device: Device) => [...device.entries.keys()].sort();

/** Another device on the cloud `id`: it owns its own stores, and erases there. */
async function otherDevice(cloud: MemoryCloud, id: string) {
  return RecordSession.open(fakeHost(provider(cloud, id), newDevice(id)).host);
}

/** The cloud `id` with one saved row, erased `times` times by another device; this device then opens it. */
async function cloudAtEpoch(times: number, id = 'cloud-a', device = newDevice(id)) {
  const cloud = new MemoryCloud();
  const other = await otherDevice(cloud, id);
  other.edit((file) => void file.measurements.push(weight('a', '2026-10-01')), other.shownErase);
  await other.flush();
  for (let i = 0; i < times; i += 1) {
    later();
    expect((await other.erase()).success).toBe(true);
  }
  later();
  const fake = fakeHost(provider(cloud, id), device);
  const session = await RecordSession.open(fake.host);
  return { cloud, other, fake, session, id };
}

describe('US-11 AC6: each clear is for the erase the record is at', () => {
  it('the session passes it at open, at a re-read and at an erase made here', async () => {
    const { other, fake, session } = await cloudAtEpoch(1);
    expect(fake.clears.erases).toEqual([session.eraseIdentity]);
    later();
    expect((await other.erase()).success).toBe(true);
    later();
    expect(await session.refreshFromRemote()).toBe(true);
    expect(fake.clears.erases.at(-1)).toBe(session.eraseIdentity);
    expect(epoch(session.eraseIdentity)).toBe(2);
    later();
    expect((await session.erase()).success).toBe(true);
    expect(fake.clears.erases.at(-1)).toBe(session.eraseIdentity);
    expect(epoch(session.eraseIdentity)).toBe(3);
  });
});

describe('US-11 AC6: an entry written before an erase goes; one written under it stays', () => {
  it('a page closed through an erase made elsewhere: its reload removes what it wrote before, and keeps what another tab wrote after', async () => {
    const { other, fake, session } = await cloudAtEpoch(1);
    write(fake.device, 'draft-before', session.shownErase);
    write(fake.device, 'answer-before', session.shownErase, 'answer');
    write(fake.device, 'original-before', session.shownErase, 'original');
    later();
    expect((await other.erase()).success).toBe(true);
    write(fake.device, 'draft-after', other.eraseIdentity); // a tab that took the erase in, then typed
    later();
    const reload = await RecordSession.open(fake.host);
    expect(epoch(reload.eraseIdentity)).toBe(2);
    expect(names(fake.device)).toEqual(['draft-after']);
  });

  it('an erase from another device, taken in by a re-read, removes what was written before it', async () => {
    const { other, fake, session } = await cloudAtEpoch(0);
    write(fake.device, 'draft-before', session.shownErase);
    later();
    expect((await other.erase()).success).toBe(true);
    later();
    expect(await session.refreshFromRemote()).toBe(true);
    expect(names(fake.device)).toEqual([]);
  });

  it('two owner tabs: X takes E3 in, then stores a draft under E3; Y taking E3 in late keeps it', async () => {
    const { other, fake: x, cloud, id } = await cloudAtEpoch(2);
    const tabX = await RecordSession.open(x.host);
    const y = fakeHost(provider(cloud, id), x.device);
    const tabY = await RecordSession.open(y.host);
    write(x.device, 'typed-before-e3', tabY.shownErase);
    later();
    expect((await other.erase()).success).toBe(true);
    later();
    expect(await tabX.refreshFromRemote()).toBe(true);
    const e3 = tabX.eraseIdentity;
    expect(epoch(e3)).toBe(3);
    write(x.device, 'typed-in-x-after-e3', e3);
    expect(await tabY.refreshFromRemote()).toBe(true);
    expect(tabY.eraseIdentity).toBe(e3);
    expect(y.clears.calls).toBeGreaterThan(0);
    expect(names(x.device)).toEqual(['typed-in-x-after-e3']);
  });

  it('a copy at an earlier erase than an entry (a lagging tab or store) removes nothing written under the later one', async () => {
    const { fake, session } = await cloudAtEpoch(1);
    const ahead = JSON.stringify([epoch(session.eraseIdentity) + 1, new Date(clock).toISOString()]);
    write(fake.device, 'typed-under-a-later-erase', ahead);
    later();
    await session.refreshFromRemote();
    await RecordSession.open(fake.host);
    expect(names(fake.device)).toEqual(['typed-under-a-later-erase']);
  });

  it('a stored original a live document names stays, whatever it was written under; one that is not live goes', async () => {
    const { other, fake, session } = await cloudAtEpoch(0);
    write(fake.device, 'Lab results/old.pdf', session.shownErase, 'original');
    write(fake.device, 'Lab results/kept.pdf', session.shownErase, 'original');
    later();
    expect((await other.erase()).success).toBe(true);
    later();
    // Another tab names the stored original in a document it saves after the erase (US-09 AC20, AC23).
    other.edit((file) => void file.documents.push(doc('kept', 'Lab results/kept.pdf')), other.eraseIdentity);
    await other.flush();
    later();
    expect(await session.refreshFromRemote()).toBe(true);
    expect(names(fake.device)).toEqual(['Lab results/kept.pdf']);
  });
});

describe('US-11 AC6: an erase made in this tab whose clears both fail', () => {
  it('reports once; what was typed after the erase survives the next load, and what was typed before goes', async () => {
    const { fake, session } = await cloudAtEpoch(1);
    write(fake.device, 'typed-before', session.shownErase);
    fake.mirrorCloud.files.set(ROADMAP_FILE_NAME, { json: JSON.stringify(session.file), version: 1 });
    fake.clears.failing = true;
    later();
    const result = await session.erase();
    expect(result.success && result.warning).toBeFalsy();
    expect(fake.mirrorCloud.files.size).toBe(0); // the rest of the cleanup still ran
    session.tryClear(); // the page's own clear after the erase (clearOffFileAfterErase)
    expect(fake.reports[0]).toEqual({ op: 'clear-off-file', repeat: false }); // once per erase; each retry after is a repeat
    expect(fake.reports.slice(1).every((r) => r.op === 'clear-off-file' && r.repeat)).toBe(true);
    session.showErase(session.eraseIdentity);
    write(fake.device, 'typed-after', session.shownErase);
    fake.clears.failing = false;
    await RecordSession.open(fake.host);
    expect(names(fake.device)).toEqual(['typed-after']);
  });
});

describe('US-11 AC6: entries written before entries carried their erase', () => {
  it('are stamped at open with the record\'s erase, kept by that erase, and removed by a later one', async () => {
    const { other, fake, session } = await cloudAtEpoch(1);
    write(fake.device, 'legacy', null);
    const reload = await RecordSession.open(fake.host);
    expect(fake.device.entries.get('legacy')?.erase).toBe(reload.eraseIdentity);
    expect(names(fake.device)).toEqual(['legacy']);
    later();
    expect((await other.erase()).success).toBe(true);
    later();
    expect(await session.refreshFromRemote()).toBe(true);
    expect(names(fake.device)).toEqual([]);
  });

  it('a page that does not own the stores stamps and removes nothing', async () => {
    const { other, fake, id, cloud } = await cloudAtEpoch(1);
    write(fake.device, 'legacy', null);
    write(fake.device, 'stamped', '[0,null]');
    fake.device.chosen = 'cloud-b'; // another tab moved this browser to another cloud
    later();
    expect((await other.erase()).success).toBe(true);
    later();
    const page = await RecordSession.open(fakeHost(provider(cloud, id), fake.device).host);
    await page.refreshFromRemote();
    expect(fake.device.entries.get('legacy')?.erase).toBeNull();
    expect(names(fake.device)).toEqual(['legacy', 'stamped']);
  });
});

describe('US-11 AC6: another record', () => {
  it('switch away and back: an erase made on the first record meanwhile removes what was written there before it', async () => {
    const x = await cloudAtEpoch(3, 'cloud-x');
    const device = x.fake.device;
    write(device, 'typed-on-x', x.session.shownErase);
    device.chosen = 'cloud-y'; // the switch
    await RecordSession.open(fakeHost(provider(new MemoryCloud(), 'cloud-y'), device).host);
    expect(names(device)).toEqual(['typed-on-x']); // a record at an earlier erase removes nothing later
    later();
    expect((await x.other.erase()).success).toBe(true);
    later();
    device.chosen = 'cloud-x'; // the switch back
    const back = await RecordSession.open(x.fake.host);
    expect(epoch(back.eraseIdentity)).toBe(4);
    expect(names(device)).toEqual([]);
  });

  it('a record replaced by one at an earlier erase removes nothing written under the later one', async () => {
    const { fake, session, id } = await cloudAtEpoch(3);
    write(fake.device, 'typed-on-the-old-record', session.shownErase);
    const replaced = await RecordSession.open(fakeHost(provider(new MemoryCloud(), id), fake.device).host);
    expect(epoch(replaced.eraseIdentity)).toBe(0);
    expect(names(fake.device)).toEqual(['typed-on-the-old-record']);
  });
});
