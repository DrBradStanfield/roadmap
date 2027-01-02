/**
 * The lift on connect and the copy-down before a switch, in the engine
 * (US-09 AC2, AC3, AC4, AC23). The widget's connect-migrate tests pin the
 * same rules through standalone/connect.ts.
 */
import { describe, expect, it } from 'vitest';
import { stampProfile } from './state-edits';
import { medicationDigest } from './medication-digest';
import { RECORDS } from './record-preservation.fixtures';
import { newId } from './record-edit-rules';
import { migrateFile } from './migrate';
import { mergeFiles } from './merge';
import { importDeviceSamples } from './device-import';
import { buildErasedFile } from './erase';
import { copyCloudDown, DifferentRecordError, liftDeviceCopy } from './record-transfer';
import { fitReview, writeScreeningDates } from './upload-screening';
import { MemoryAdapter, MemoryCloud } from './memory-adapter';
import { ROADMAP_FILE_NAME, StorageError } from './adapter';
import type { RecordHost } from './record-host';
import { createEmptyFile, createMeasurement, type RoadmapFile } from './roadmap-file';

const NOW = Date.parse('2026-10-21T10:00:00.000Z');

function host(cloud: MemoryAdapter, device: MemoryAdapter) {
  const pending = { value: false };
  const h = {
    tier: 'cloud', store: cloud, deviceId: () => 'phone', clock: { now: () => NOW },
    timers: { set: () => 0, clear: () => {} }, remoteChanged: () => {}, failureCause: () => 'other', report: () => {},
    clearOffFileData: () => {},
    mirror: {
      adapter: device, writesStopped: () => false, wipe: async () => {}, opened: () => {},
      pending: { get: () => pending.value, set: () => { pending.value = true; }, clear: () => { pending.value = false; } },
    },
  } as Extract<RecordHost, { tier: 'cloud' }>;
  return { host: h, pending };
}

function record(ids: string[], epoch = 0): RoadmapFile {
  const file = createEmptyFile({ deviceId: 'd', now: '2026-10-01T00:00:00.000Z' });
  file.meta.eraseEpoch = epoch;
  file.measurements = ids.map((id, i) => createMeasurement({ id, metricType: 'weight', value: 70 + i, recordedAt: `2026-10-0${i + 1}`, createdAt: '2026-10-01T00:00:00.000Z' }));
  return file;
}
const put = (a: MemoryAdapter, file: RoadmapFile) => a.cloud.files.set(ROADMAP_FILE_NAME, { json: JSON.stringify(file), version: 1 });
const get = (a: MemoryAdapter): RoadmapFile => JSON.parse(a.cloud.files.get(ROADMAP_FILE_NAME)!.json);
const ids = (file: RoadmapFile) => file.measurements.map((m) => m.id).sort();

describe('liftDeviceCopy (US-09 AC3, AC4)', () => {
  it('merges the device copy into the cloud, never over it', async () => {
    const cloud = new MemoryAdapter(new MemoryCloud());
    const device = new MemoryAdapter(new MemoryCloud());
    put(cloud, record(['c']));
    put(device, record(['d']));
    expect(await liftDeviceCopy(host(cloud, device).host)).toBe('lifted');
    expect(ids(get(cloud))).toEqual(['c', 'd']);
  });

  it('writes nothing when the device holds no record, and skips one it cannot read', async () => {
    const cloud = new MemoryAdapter(new MemoryCloud());
    expect(await liftDeviceCopy(host(cloud, new MemoryAdapter(new MemoryCloud())).host)).toBe('empty');
    class Unreadable extends MemoryAdapter {
      async read(): Promise<never> { throw new StorageError('corrupt', undefined, undefined, undefined, undefined, 'no-answer'); }
    }
    expect(await liftDeviceCopy(host(cloud, new Unreadable()).host)).toBe('unreadable');
    expect(cloud.cloud.files.size).toBe(0);
  });

  it('marks the device copy pending when the cloud refuses, and throws for the caller to report', async () => {
    class Refusing extends MemoryAdapter {
      async write(): Promise<never> { throw new StorageError('refused', undefined, undefined, undefined, undefined, 'refused'); }
    }
    const device = new MemoryAdapter(new MemoryCloud());
    put(device, record(['d']));
    const { host: h, pending } = host(new Refusing(), device);
    await expect(liftDeviceCopy(h)).rejects.toThrow('refused');
    expect(pending.value).toBe(true);
  });

  it("keeps this device's rows when the cloud was erased elsewhere (AC23)", async () => {
    const cloud = new MemoryAdapter(new MemoryCloud());
    const device = new MemoryAdapter(new MemoryCloud());
    const erased = record([], 1);
    erased.schemaVersion = 2;
    erased.erasedRows = { fromEpoch: 1, ids: ['old'] };
    put(cloud, erased);
    put(device, record(['mine']));
    await liftDeviceCopy(host(cloud, device).host);
    expect(get(cloud).meta.eraseEpoch).toBe(1);
    expect(ids(get(cloud))).toEqual(['mine']);
  });

  // [the phone's epoch, the cloud's epoch]
  it.each([[0, 0], [1, 0], [0, 1], [2, 1]])('a second lift after the first landed changes nothing: phone epoch %i, cloud epoch %i (US-25 AC85)', async (phone, at) => {
    const cloud = new MemoryAdapter(new MemoryCloud());
    const device = new MemoryAdapter(new MemoryCloud());
    put(cloud, { ...record(['c'], at), ...(at ? { erasedRows: { fromEpoch: at, ids: ['old'] } } : {}) });
    put(device, { ...record(['d'], phone), ...(phone ? { erasedRows: { fromEpoch: phone, ids: ['gone'] } } : {}) });
    const { host: h } = host(cloud, device);
    await liftDeviceCopy(h);
    const first = get(cloud);
    expect(ids(first)).toContain('d');
    expect(first.meta.eraseEpoch).toBe(Math.max(phone, at));
    expect(await liftDeviceCopy(h)).toBe('lifted');
    const { meta: _, ...rows } = get(cloud);
    const { meta: __, ...before } = first;
    expect(rows).toEqual(before);
    expect(get(cloud).meta.eraseEpoch).toBe(first.meta.eraseEpoch);
  });

  it('a second lift does not bring back rows another device erased after the first (US-25 AC85)', async () => {
    const cloud = new MemoryAdapter(new MemoryCloud());
    const device = new MemoryAdapter(new MemoryCloud());
    put(device, record(['d']));
    const { host: h } = host(cloud, device);
    await liftDeviceCopy(h);
    put(cloud, { ...record([], 1), erasedRows: { fromEpoch: 1, ids: ['d'] } });
    await liftDeviceCopy(h);
    expect(ids(get(cloud))).toEqual([]);
    expect(get(cloud).meta.eraseEpoch).toBe(1);
  });
});

describe('copyCloudDown (US-09 AC2)', () => {
  it('merges the cloud record into the device copy and leaves the cloud as it was', async () => {
    const cloud = new MemoryAdapter(new MemoryCloud());
    const device = new MemoryAdapter(new MemoryCloud());
    put(cloud, record(['c']));
    put(device, record(['d']));
    const before = cloud.cloud.files.get(ROADMAP_FILE_NAME)!.json;
    await copyCloudDown(host(cloud, device).host);
    expect(ids(get(device))).toEqual(['c', 'd']);
    expect(cloud.cloud.files.get(ROADMAP_FILE_NAME)!.json).toBe(before);
  });

  it('does nothing for an empty cloud, and throws for one it cannot read', async () => {
    const device = new MemoryAdapter(new MemoryCloud());
    await copyCloudDown(host(new MemoryAdapter(new MemoryCloud()), device).host);
    expect(device.cloud.files.size).toBe(0);
    class Unreachable extends MemoryAdapter {
      async read(): Promise<never> { throw new StorageError('unreachable', undefined, undefined, undefined, undefined, 'no-answer'); }
    }
    await expect(copyCloudDown(host(new Unreachable(), device).host)).rejects.toThrow('unreachable');
  });
});

it.each([true, false])('US-82 AC14 carries inbox=%s through connect and an unrelated older-client save', async inbox => {
  const cloud = new MemoryAdapter(), device = new MemoryAdapter();
  const ctx = { deviceId: 'old', now: new Date(NOW).toISOString() };
  const local = stampProfile(record([]), { inbox, heightCm: 175 }, ctx.now);
  put(device, local);
  put(cloud, record(['existing']));
  await liftDeviceCopy(host(cloud, device).host);
  const connected = get(cloud);
  expect(connected.profile).toMatchObject({ inbox, heightCm: 175 });
  expect(connected.profile.fieldStamps?.inbox).toEqual(local.profile.fieldStamps?.inbox);
  const old = stampProfile(migrateFile(JSON.parse(JSON.stringify(connected)), ctx), { sex: 'female' }, ctx.now);
  expect(old.profile.inbox).toBe(inbox);
  expect(mergeFiles(record([]), old, ctx).profile).toMatchObject({ inbox, sex: 'female' });
});

describe('liftDeviceCopy with a join rule (US-25 AC87)', () => {
  const NOW_ISO = new Date(NOW).toISOString();
  const ctx = { deviceId: 'd', now: NOW_ISO };
  const text = (a: MemoryAdapter) => a.cloud.files.get(ROADMAP_FILE_NAME)?.json;
  const erase = (own: RoadmapFile) => buildErasedFile({ stored: null, own, device: null, ctx });
  function pair(phone: RoadmapFile | null, account: RoadmapFile | null, cloud = new MemoryAdapter(new MemoryCloud())) {
    Object.defineProperty(cloud, 'id', { value: 'dropbox' });
    const device = new MemoryAdapter(new MemoryCloud());
    if (phone) put(device, phone);
    if (account) put(cloud, account);
    return { cloud, device, ...host(cloud, device) };
  }
  async function expectRefused(phone: RoadmapFile, account: RoadmapFile) {
    const { cloud, device, host: h, pending } = pair(phone, account);
    const before = [text(device), text(cloud)];
    const refusal = await liftDeviceCopy(h, 'same-record').catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(DifferentRecordError);
    expect((refusal as Error).message).toBe('This account already has a different record. Nothing was changed. To use that record, export this one first if you want to keep it, then delete this app and install it again.');
    expect((refusal as DifferentRecordError).switchMessage).toBe('This account already has a different record. To use that record, export this one first if you want to keep it, then delete this app and install it again.');
    expect([text(device), text(cloud)]).toEqual(before);
    expect(cloud.cloud.files.get(ROADMAP_FILE_NAME)!.version).toBe(1);
    expect(pending.value).toBe(false);
  }

  const blank = record([]);
  const one = record(['p']);
  const other = record(['a']);
  const erased = erase(one);
  const pairs = [
    // phone, account, same-record, never-erased
    [blank, blank, true, true],
    [blank, one, true, true],
    [one, blank, true, true],
    [blank, erased, true, true],
    [erased, blank, true, true],
    [one, one, true, true],
    [one, other, false, true],
    [one, erased, true, false],
    [erased, one, true, false],
    [other, erased, false, false],
    [erased, other, false, false],
    [erased, erased, true, false],
    [erased, erase(other), false, false],
  ] as const;

  it.each(['merge', 'same-record', 'never-erased'] as const)('US-83 AC6: %s checks every pair', async (rule) => {
    for (const [phone, account, same, never] of pairs) {
      const { cloud, device, host: h, pending } = pair(phone, account);
      const before = [text(device), text(cloud)];
      const lift = liftDeviceCopy(h, rule);
      if ({ merge: true, 'same-record': same, 'never-erased': never }[rule]) {
        expect(await lift).toBe('lifted');
        if (phone === one && account === other) expect(ids(get(cloud))).toEqual(['a', 'p']);
      } else {
        await expect(lift).rejects.toBeInstanceOf(DifferentRecordError);
        expect([text(device), text(cloud)]).toEqual(before);
        expect(pending.value).toBe(false);
      }
    }
  });

  describe('US-83 AC6: first Dropbox connection after an erase', () => {
    const shared = '3c82b8de-f886-463c-a50f-d7df4f19778a';
    const listed = (rows: string[], epoch: number, ...gone: string[]) => ({
      ...record(rows, epoch), erasedRows: { fromEpoch: 1, ids: gone },
    });

    async function refuse(a: RoadmapFile, b: RoadmapFile) {
      for (const [phone, account] of [[a, b], [b, a]] as const) {
        const { host: h, cloud, device, pending } = pair(phone, account);
        const before = [text(device), text(cloud)];
        await expect(liftDeviceCopy(h, 'never-erased')).rejects.toBeInstanceOf(DifferentRecordError);
        expect([text(device), text(cloud)]).toEqual(before);
        expect(cloud.cloud.files.get(ROADMAP_FILE_NAME)!.version).toBe(1);
        expect(pending.value).toBe(false);
      }
    }

    it.each([[1, 0], [0, 1], [1, 1], [1, 2], [2, 1]])('shared live row at epochs %i and %i', async (a, b) => {
      const side = (epoch: number, own: string, gone: string) => epoch
        ? listed([shared, own], epoch, gone) : record([shared, own]);
      const { host: h, cloud } = pair(side(a, 'p', 'old'), side(b, 'a', 'gone'));
      expect(await liftDeviceCopy(h, 'never-erased')).toBe('lifted');
      const joined = get(cloud);
      expect(joined.meta.eraseEpoch).toBe(Math.max(a, b));
      expect(joined.erasedRows?.ids).toEqual([...(b ? ['gone'] : []), ...(a ? ['old'] : [])]);
      expect(ids(joined)).toEqual([shared, 'a', 'p']);
      await refuse(a ? listed(['p'], a, 'old') : record(['p']), b ? listed(['a'], b, 'gone') : record(['a']));
    });

    it.each([true, false])('a shared listed root stays deleted (phone first: %s)', async (first) => {
      const a = listed(['p'], 2, shared, 'old');
      for (const b of [record([shared, shared + '#si', 'a']), listed(['a'], 1, shared, 'gone')]) {
        const { host: h, cloud } = first ? pair(a, b) : pair(b, a);
        expect(await liftDeviceCopy(h, 'never-erased')).toBe('lifted');
        const joined = get(cloud);
        expect(joined.meta.eraseEpoch).toBe(2);
        expect(joined.erasedRows?.ids).toEqual(b.erasedRows ? [shared, 'gone', 'old'] : [shared, 'old']);
        expect(ids(joined)).toEqual(['a', 'p']);
      }
    });

    it.each([
      ['measurements', 'manual, pressure pairs, device samples, Health Records and bulk edits'],
      ['labValues', 'manual, Health Records and bulk edits'],
      ['medications', 'medicine save'],
      ['medicationHistory', 'medicine change'],
      ['medicationDecisions', 'medicine review'],
      ['supplements', 'supplement save'],
      ['supplementHistory', 'supplement change'],
      ['screeningHistory', 'screening save or adoption'],
      ['documents', 'document save or import'],
    ] as const)('%s (%s) with a fresh app UUID matches its erase list', async (key, _path) => {
      const id = key === 'documents' ? crypto.randomUUID() : newId();
      const row = RECORDS.male()[key][0]!;
      const file = { ...record([]), [key]: [{ ...row, id }] };
      const { host: h, cloud } = pair(listed([], 1, id), file);
      expect(await liftDeviceCopy(h, 'never-erased')).toBe('lifted');
      const joined = get(cloud);
      expect(joined[key]).toEqual([]);
      expect(joined.erasedRows?.ids).toEqual([id]);
    });

    it.each([
      ['seed', 'seed-' + shared],
      ['default', 'default'],
      ['imported id', 'import-' + shared],
      ['Health Records medication digest', medicationDigest(['medicationRecords', 1, shared])],
      ['move', shared + '#mv-0123abcd'],
      ['unit conversion', shared + '#si'],
      ['core fold', shared + '#core'],
      ['quarantined duplicate', shared + '#dup-0123abcd'],
      ['other suffix', shared + '-copy'],
      ['wrong version', shared.replace('-463c', '-563c')],
      ['wrong variant', shared.replace('-a50f', '-750f')],
    ])('%s cannot establish a match', async (_, id) => {
      await refuse(listed([id], 1, 'old'), record([id]));
      await refuse(listed([], 1, id), listed([], 2, id));
      await refuse(listed([], 1, id), record([shared]));
      await refuse(listed([], 1, shared), record([id]));
    });

    it('a provider medication record cannot supply a personal id', async () => {
      const file = record([]);
      file.medicationRecords = [{ ...RECORDS.male().medicationRecords[0]!, id: shared }];
      await refuse(listed([], 1, shared), file);
    });

    it('ignores a common provider id on independently imported rows', async () => {
      const imported = (epoch: number) => {
        const file = record([newId()], epoch);
        Object.assign(file.measurements[0]!, { source: 'apple_health', externalId: shared });
        return file;
      };
      await refuse(imported(1), imported(0));
    });

    it.each([0, undefined])('legacy erase with count %s needs a positive epoch', async (epoch) => {
      const list = listed([], 0, shared);
      const dated = record([shared]);
      dated.meta.erasedAt = NOW_ISO;
      if (epoch === undefined) {
        delete dated.meta.eraseEpoch;
        delete list.meta.eraseEpoch;
      }
      await refuse(list, record([shared]));
      await refuse(dated, record([shared]));
    });

    it('checks the replacement after a conflict on a matching copy', async () => {
      const replacement = record(['other']);
      class Raced extends MemoryAdapter {
        async write(...args: Parameters<MemoryAdapter['write']>) {
          if (args[2] === '1') await super.write(ROADMAP_FILE_NAME, replacement, '1');
          return super.write(...args);
        }
      }
      const { host: h, cloud, device, pending } = pair(listed([], 1, shared), record([shared]), new Raced());
      const before = text(device);
      await expect(liftDeviceCopy(h, 'never-erased')).rejects.toBeInstanceOf(DifferentRecordError);
      expect(get(cloud)).toEqual(replacement);
      expect(text(device)).toBe(before);
      expect(pending.value).toBe(false);
    });
  });

  it('refuses two different records with rows, and writes neither', () => expectRefused(record(['p']), record(['a'])));

  it('refuses two records whose only common sign is a field clock at 1970: an imported height, a FIT letter', async () => {
    const height = (id: string) => importDeviceSamples(record([id]), [{ externalId: `h-${id}`, metricType: 'height', value: 175, measuredAt: '2026-10-02T08:00:00.000Z' }], { now: NOW_ISO, source: 'apple_health' }).file;
    const test = { name: 'FIT', result: 'Negative', day: '2026-10-02', symptoms: '', previous: false, range: '', flag: '', unit: '' };
    const fit = (id: string) => writeScreeningDates(record([id]), [{ ...fitReview([test], {}, { age: 62 }, record([id]), NOW_ISO)!.screening!, ticked: true }], NOW_ISO).file;
    for (const make of [height, fit]) {
      expect(JSON.stringify(make('p'))).toContain('1970-01-01T00:00:00.000Z');
      await expectRefused(make('p'), make('a'));
    }
  });

  it('refuses two records whose creation time was recovered as 1970', async () => {
    const answers = (sex: 'male' | 'female') => migrateFile({ schemaVersion: 1, profile: { sex } }, ctx);
    expect(answers('male').meta.createdAt).toBe('1970-01-01T00:00:00.000Z');
    await expectRefused(answers('male'), answers('female'));
  });

  it('joins on one shared row, a corrected or moved one included', async () => {
    const { cloud, host: h } = pair(record(['s', 'p']), record(['s#mv-0123abcd', 'a']));
    expect(await liftDeviceCopy(h, 'same-record')).toBe('lifted');
    expect(ids(get(cloud))).toEqual(expect.arrayContaining(['a', 'p']));
  });

  it("delivers an erase made on the phone, known by the phone's erase list", async () => {
    const { cloud, host: h } = pair(erase(record(['s'])), record(['s']));
    await liftDeviceCopy(h, 'same-record');
    expect(get(cloud).meta.eraseEpoch).toBe(1);
    expect(ids(get(cloud))).toEqual([]);
  });

  it("takes an erase made elsewhere, known by the account's erase list", async () => {
    const { cloud, host: h } = pair(record(['s', 'p']), erase(record(['s'])));
    await liftDeviceCopy(h, 'same-record');
    expect(ids(get(cloud))).toEqual(['p']);
  });

  it('knows a moved row an older app listed under its moved id alone', async () => {
    const list = { ...record([], 1), erasedRows: { fromEpoch: 1, ids: ['s#mv-0000000a'] } };
    const { cloud, host: h } = pair(record(['s', 'p']), list);
    expect(await liftDeviceCopy(h, 'same-record')).toBe('lifted');
    expect(get(cloud).measurements.map((row) => row.id)).toEqual(['p']);
  });

  it('counts a listed row as an erase, whatever the count says', async () => {
    const { host: h } = pair({ ...record([]), erasedRows: { fromEpoch: 1, ids: ['gone'] } }, record(['a']));
    await expect(liftDeviceCopy(h, 'same-record')).rejects.toThrow(DifferentRecordError);
  });

  it('refuses an erase with an empty list, on either side', async () => {
    const empty = erase(record([]));
    expect(empty.erasedRows?.ids).toEqual([]);
    await expectRefused(empty, record(['a']));
    await expectRefused(record(['p']), empty);
  });

  it('refuses a record of answers alone, even its own', async () => {
    const own = stampProfile(record([]), { sex: 'female' }, NOW_ISO);
    await expectRefused(own, own);
  });

  it.each<[string, (file: RoadmapFile) => RoadmapFile]>([
    ['an Inbox answer', (f) => stampProfile(f, { inbox: false }, NOW_ISO)],
    ['a cleared answer', (f) => stampProfile(f, { alcohol: null }, NOW_ISO)],
    ['a screening answer', (f) => ({ ...f, screenings: { ...f.screenings, colorectal_method: 'fit_annual' } as never })],
    ['a reminder sign-up', (f) => ({ ...f, reminderOptIn: { status: 'active', token: 't', email: 'a@example.com', updatedAt: NOW_ISO, lamport: 1 } as never })],
  ])('never counts %s as blank, on either side', async (_, answer) => {
    await expectRefused(answer(record([])), record(['a']));
    await expectRefused(record(['p']), answer(record([])));
  });

  const units = (): RoadmapFile => ({ ...record([]), profile: { ...record([]).profile, unitSystem: 'si' } });
  it.each<[string, RoadmapFile | null]>([['no file', null], ['an empty record', record([])], ['a record holding only its units', units()]])(
    'copies the phone up into an account with %s', async (_, account) => {
      const { cloud, host: h } = pair(record(['p']), account);
      expect(await liftDeviceCopy(h, 'same-record')).toBe('lifted');
      expect(ids(get(cloud))).toEqual(['p']);
    });

  it.each<[string, RoadmapFile]>([['an empty record', record([])], ['a record holding only its units', units()]])(
    'opens any account for a phone with %s', async (_, phone) => {
      const { cloud, host: h } = pair(phone, record(['a']));
      expect(await liftDeviceCopy(h, 'same-record')).toBe('lifted');
      expect(ids(get(cloud))).toEqual(['a']);
    });

  it.each(['same-record', 'never-erased'] as const)('%s checks again on the read after a conflict', async (rule) => {
    const incoming = rule === 'same-record' ? other : erased;
    class Raced extends MemoryAdapter {
      async write(...args: Parameters<MemoryAdapter['write']>) {
        if (this.cloud.files.size === 0) put(this, incoming);
        return super.write(...args);
      }
    }
    const { cloud, host: h } = pair(record(['p']), null, new Raced(new MemoryCloud()));
    await expect(liftDeviceCopy(h, rule)).rejects.toBeInstanceOf(DifferentRecordError);
    expect(get(cloud)).toEqual(incoming);
  });

  it('after a write that may have landed, a refusal is reported as that write, not as nothing changed', async () => {
    class Overwritten extends MemoryAdapter {
      async write(...args: Parameters<MemoryAdapter['write']>) {
        const landed = await super.write(...args);
        put(this, record(['a']));
        return landed;
      }
    }
    const { host: h, pending } = pair(record(['p']), null, new Overwritten(new MemoryCloud()));
    const failure = await liftDeviceCopy(h, 'same-record').catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(StorageError);
    expect(failure).not.toBeInstanceOf(DifferentRecordError);
    expect((failure as StorageError).outcome).toBe('may-have-landed');
    expect(pending.value).toBe(true);
  });

  it('stops on a phone copy that cannot be read now, and passes one that is not JSON', async () => {
    const failing = (error: StorageError) => {
      class Failing extends MemoryAdapter { async read(): Promise<never> { throw error; } }
      return host(new MemoryAdapter(new MemoryCloud()), new Failing()).host;
    };
    const native = new StorageError('no', undefined, undefined, undefined, undefined, 'refused');
    await expect(liftDeviceCopy(failing(native), 'same-record')).rejects.toBe(native);
    expect(await liftDeviceCopy(failing(native))).toBe('unreadable');
    expect(await liftDeviceCopy(failing(new StorageError('no', undefined, new SyntaxError('x'), undefined, undefined, 'no-answer')), 'same-record')).toBe('unreadable');
  });

  it('joins different records without the option, as before', async () => {
    const { cloud, host: h } = pair(record(['p']), record(['a']));
    await liftDeviceCopy(h);
    expect(ids(get(cloud))).toEqual(['a', 'p']);
  });
});
