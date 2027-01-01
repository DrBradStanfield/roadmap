import { describe, expect, it } from 'vitest';
import type { AppleHealthFile } from '../../packages/health-core/src/apple-health-file';
import { FakeDrive, FakeDropbox, NOW, phone, recordWith } from './cloud.test-helpers';

const PATH = '/apple-health.json';
const day = '2026-10-20';

async function openOn(dropbox: FakeDropbox, device = 'phone-a') {
  if (!dropbox.file) dropbox.put(await recordWith(['2026-10-01'], 'web'));
  const { engine, state } = await phone(dropbox);
  let { erase } = JSON.parse(await engine.cloudOpen('dropbox', device, false, false)) as { erase: string };
  return {
    engine, state,
    get erase() { return erase; },
    async ask(kind: string, more: object = {}) {
      return JSON.parse(await engine.appleHealthDaysJson(JSON.stringify({ kind, erase, ...more }))) as { kind: string; reason?: string; warning?: string };
    },
    save(readings: object) { return this.ask('save', { now: NOW, readings }); },
    async eraseDays() { return JSON.parse(await engine.appleHealthDaysJson('{"kind":"erase"}')) as { kind: string; warning: string }; },
    async eraseRecord() {
      const result = JSON.parse(await engine.cloudErase(null, NOW, () => '')) as { view: { erase: string }; warning?: string; cancel?: string[] };
      erase = result.view.erase;
      return result;
    },
  };
}
const saved = (dropbox: FakeDropbox) => JSON.parse(dropbox.health!.text) as AppleHealthFile;

describe('US-81 the iPhone\'s apple-health.json door', () => {
  it('an open record alone never asks for the file', async () => {
    const dropbox = new FakeDropbox();
    const a = await openOn(dropbox);
    await a.engine.cloudFlush();
    await a.engine.cloudRefresh();
    expect(dropbox.paths).not.toContain(PATH);
  });

  it('AC5 a status reads and never writes; a yes turns it on in this phone\'s name', async () => {
    const dropbox = new FakeDropbox();
    const a = await openOn(dropbox);
    expect(await a.ask('status')).toEqual({ kind: 'off' });
    expect(dropbox.health).toBeNull();
    expect(await a.save({ days: { [day]: { steps: 1 } } })).toEqual({ kind: 'off' });
    expect(dropbox.health).toBeNull();
    expect(await a.ask('turnOn')).toEqual({ kind: 'mine' });
    expect(saved(dropbox).sharing).toMatchObject({ on: true, writer: 'phone-a' });
    expect(await a.ask('turnOn')).toEqual({ kind: 'mine' });
    expect(dropbox.health!.rev).toBe(1);
  });

  it('AC3 AC4 saves changed days, keeps a measure left out, deletes only what it is told, and writes nothing for the same values', async () => {
    const dropbox = new FakeDropbox();
    const a = await openOn(dropbox);
    await a.ask('turnOn');
    expect(await a.save({ days: { [day]: { steps: 100, vo2Max: 40 } } })).toEqual({ kind: 'mine' });
    expect(await a.save({ days: { [day]: { steps: 90 } } })).toEqual({ kind: 'mine' });
    expect(saved(dropbox).days[day]).toMatchObject({ steps: 90, vo2Max: 40, w: 'phone-a' });
    const { rev } = dropbox.health!;
    expect(await a.save({ days: { [day]: { steps: 90 } } })).toEqual({ kind: 'mine' });
    expect(dropbox.health!.rev).toBe(rev);
    await a.save({ deleted: [{ day, measure: 'steps' }] });
    expect(saved(dropbox).days[day].steps).toBeUndefined();
    expect(saved(dropbox).days[day].vo2Max).toBe(40);
  });

  it('AC2 another phone sees it is taken, takes over, and the first phone\'s save then writes nothing', async () => {
    const dropbox = new FakeDropbox();
    const a = await openOn(dropbox);
    await a.ask('turnOn');
    await a.save({ days: { [day]: { steps: 100 } } });
    const b = await openOn(dropbox, 'phone-b');
    expect(await b.ask('status')).toEqual({ kind: 'other' });
    expect(await b.ask('turnOn')).toEqual({ kind: 'other' });
    expect(await b.ask('takeOver', { today: '2026-10-21' })).toEqual({ kind: 'mine' });
    expect(saved(dropbox)).toMatchObject({ sharing: { writer: 'phone-b', from: '2026-10-22' }, days: { [day]: { steps: 100 } } });
    const { rev } = dropbox.health!;
    expect(await a.save({ days: { [day]: { steps: 5 } } })).toEqual({ kind: 'other' });
    expect(await a.ask('turnOff')).toEqual({ kind: 'other' });
    expect(dropbox.health!.rev).toBe(rev);
  });

  it('AC2 a takeover landing between the read and the write stops the save', async () => {
    const dropbox = new FakeDropbox();
    const a = await openOn(dropbox);
    const b = await openOn(dropbox, 'phone-b');
    await a.ask('turnOn');
    const before = dropbox.health!;
    await b.ask('takeOver', { today: '2026-10-21' });
    const taken = { ...dropbox.health! };
    dropbox.health = before;
    dropbox.beforeNextUpload = () => { dropbox.health = taken; };
    expect(await a.save({ days: { [day]: { steps: 5 } } })).toEqual({ kind: 'other' });
    expect(saved(dropbox).days).toEqual({});
  });

  it('AC7 turning off empties the file; one that fails says so and changes nothing', async () => {
    const dropbox = new FakeDropbox();
    const a = await openOn(dropbox);
    await a.ask('turnOn');
    await a.save({ days: { [day]: { steps: 100 } } });
    dropbox.healthAnswers = false;
    expect(await a.ask('turnOff')).toMatchObject({ kind: 'cloud', reason: 'unreachable' });
    dropbox.healthAnswers = true;
    expect(saved(dropbox).days[day].steps).toBe(100);
    expect(await a.ask('turnOff')).toEqual({ kind: 'off' });
    expect(saved(dropbox)).toMatchObject({ sharing: { on: false, writer: null }, days: {} });
  });

  it('AC6 a yes given under another erase identity is refused before any request', async () => {
    const dropbox = new FakeDropbox();
    const a = await openOn(dropbox);
    await a.ask('turnOn');
    dropbox.paths = [];
    expect(await a.ask('save', { erase: '[9,null]', now: NOW, readings: { days: { [day]: { steps: 1 } } } })).toEqual({ kind: 'recordChanged' });
    expect(dropbox.paths).toEqual([]);
  });

  it('AC6 US-11 AC4c the erase answers its reminders to stop before any request for this file; the file\'s own erase then empties it', async () => {
    const dropbox = new FakeDropbox();
    const record = await recordWith(['2026-10-01'], 'web');
    dropbox.put({ ...record, reminderOptIn: { status: 'active', token: 'test-token-good', email: 'user@example.com', provider: 'dropbox', updatedAt: '2026-08-01T00:00:00.000Z', lamport: 3 } });
    const a = await openOn(dropbox);
    await a.ask('turnOn');
    await a.save({ days: { [day]: { steps: 100 } } });
    dropbox.paths = [];
    expect((await a.eraseRecord()).cancel).toEqual(['test-token-good']);
    expect(dropbox.paths).not.toContain(PATH);
    expect(await a.eraseDays()).toEqual({ kind: 'erased', warning: '' });
    expect(saved(dropbox)).toMatchObject({ sharing: { on: false, writer: null }, days: {}, meta: { eraseEpoch: 1 } });
  });

  it('AC6 a save already on its way lands before the erase empties the file', async () => {
    const dropbox = new FakeDropbox();
    const a = await openOn(dropbox);
    await a.ask('turnOn');
    dropbox.delayFor = (_url, headers) => (headers['dropbox-api-arg'].includes(PATH) ? 30 : undefined);
    const save = a.save({ days: { [day]: { steps: 100 } } });
    await a.eraseRecord();
    await a.eraseDays();
    await save;
    expect(saved(dropbox).days).toEqual({});
  });

  it('AC6 an erase that cannot reach the file says so', async () => {
    const dropbox = new FakeDropbox();
    const a = await openOn(dropbox);
    await a.ask('turnOn');
    await a.eraseRecord();
    dropbox.healthAnswers = false;
    expect((await a.eraseDays()).warning).toContain('may not have been deleted');
    await a.engine.cloudClose(false);
    expect((await a.eraseDays()).warning).toContain('may not have been deleted');
  });

  it('AC6 AC7 every Drive copy is emptied', async () => {
    const drive = new FakeDrive();
    drive.put(await recordWith([], 'web'));
    const { engine } = await phone(drive);
    const { erase } = JSON.parse(await engine.cloudOpen('google-drive', 'phone-a', false, false)) as { erase: string };
    const box = new FakeDropbox();
    const other = await openOn(box);
    await other.ask('turnOn');
    await other.save({ days: { [day]: { steps: 100 } } });
    const text = box.health!.text.replaceAll(other.erase.slice(1, -1), erase.slice(1, -1));
    const copies = new Map([['copy-1', { text, version: 1 }], ['copy-2', { text, version: 1 }]]);
    const answer = drive.answer.bind(drive);
    drive.answer = (url, headers, body, method) => {
      const u = new URL(url);
      const ok = (json: unknown) => ({ status: 200, headers: {}, body: JSON.stringify(json) });
      if (u.searchParams.get('q')?.includes('apple-health.json')) return ok({ files: [...copies.keys()].map((id) => ({ id })) });
      const copy = copies.get(u.pathname.split('/').at(-1)!);
      if (!copy) return answer(url, headers, body, method);
      if (method === 'PATCH') Object.assign(copy, { text: body, version: copy.version + 1 });
      return u.searchParams.get('alt') === 'media' ? { status: 200, headers: {}, body: copy.text } : ok({ version: String(copy.version), name: 'apple-health.json' });
    };
    expect(JSON.parse(await engine.appleHealthDaysJson(JSON.stringify({ kind: 'turnOff', erase })))).toEqual({ kind: 'off' });
    for (const copy of copies.values()) {
      expect(JSON.parse(copy.text)).toMatchObject({ sharing: { on: false, writer: null }, days: {} });
      copy.text = text;
    }
    await engine.cloudErase(null, NOW, () => '');
    expect(JSON.parse(await engine.appleHealthDaysJson('{"kind":"erase"}'))).toEqual({ kind: 'erased', warning: '' });
    for (const copy of copies.values()) expect(JSON.parse(copy.text)).toMatchObject({ sharing: { on: false, writer: null }, days: {}, meta: { eraseEpoch: 1 } });
  });

  it('AC6 AC7 a Drive token that lapses after the copies are found is refreshed for each read and write', async () => {
    const drive = new FakeDrive();
    drive.put(await recordWith([], 'web'));
    const { engine, state } = await phone(drive);
    const { erase } = JSON.parse(await engine.cloudOpen('google-drive', 'phone-a', false, false)) as { erase: string };
    const box = new FakeDropbox();
    const other = await openOn(box);
    await other.ask('turnOn');
    await other.save({ days: { [day]: { steps: 100 } } });
    const full = box.health!.text.replaceAll(other.erase.slice(1, -1), erase.slice(1, -1));
    const copy = { text: full, version: 1 };
    let tokens = 1;
    let lapseAtPatch = false;
    const lapse = () => { drive.bearer = state.refreshedToken = `token-${++tokens}`; };
    const answer = drive.answer.bind(drive);
    drive.answer = (url, headers, body, method) => {
      const u = new URL(url);
      const ok = (json: unknown) => ({ status: 200, headers: {}, body: JSON.stringify(json) });
      const mine = u.pathname.endsWith('/copy-1');
      if (mine && method === 'PATCH' && lapseAtPatch) {
        lapseAtPatch = false;
        lapse();
      }
      if (headers.authorization !== `Bearer ${drive.bearer}`) return answer(url, headers, body, method);
      if (u.searchParams.get('q')?.includes('apple-health.json')) {
        lapse();
        return ok({ files: [{ id: 'copy-1' }] });
      }
      if (!mine) return answer(url, headers, body, method);
      if (method === 'PATCH') Object.assign(copy, { text: body, version: copy.version + 1 });
      return u.searchParams.get('alt') === 'media' ? { status: 200, headers: {}, body: copy.text } : ok({ version: String(copy.version), name: 'apple-health.json' });
    };
    const turnOff = async () => JSON.parse(await engine.appleHealthDaysJson(JSON.stringify({ kind: 'turnOff', erase }))) as object;
    expect(await turnOff()).toEqual({ kind: 'off' });
    expect(JSON.parse(copy.text)).toMatchObject({ sharing: { on: false, writer: null }, days: {} });
    copy.text = full;
    lapseAtPatch = true;
    expect(await turnOff()).toEqual({ kind: 'off' });
    expect(JSON.parse(copy.text)).toMatchObject({ sharing: { on: false, writer: null }, days: {} });
  });
});

describe('US-83 AC58 an Android delete empties the days an iPhone saved to the same cloud', () => {
  async function shared() {
    const dropbox = new FakeDropbox();
    const iPhone = await openOn(dropbox);
    await iPhone.ask('turnOn');
    await iPhone.save({ days: { [day]: { steps: 100 } } });
    return { dropbox, other: await openOn(dropbox, 'phone-b') };
  }

  it('in the same step, once this phone holds its own erased copy', async () => {
    const { dropbox, other } = await shared();
    other.engine.placeName('phone');
    let onPhone: unknown;
    dropbox.beforeHealthUpload = () => { onPhone = (JSON.parse(other.state.phoneText!) as { meta: { eraseEpoch: number } }).meta.eraseEpoch; };
    const result = await other.eraseRecord();
    expect(onPhone).toBe(1);
    expect(result.warning).toBeUndefined();
    expect(saved(dropbox).days).toEqual({});
    expect(saved(dropbox).sharing).toMatchObject({ on: false, writer: null });
  });

  it('says so when the days could not be reached, and the record is still erased', async () => {
    const { dropbox, other } = await shared();
    other.engine.placeName('phone');
    dropbox.healthAnswers = false;
    const result = await other.eraseRecord();
    expect(result.warning).toContain('may not have been deleted');
    expect(dropbox.record.meta.eraseEpoch).toBe(1);
  });

  it('a cloud with no such file gets none', async () => {
    const dropbox = new FakeDropbox();
    const other = await openOn(dropbox, 'phone-b');
    other.engine.placeName('phone');
    expect((await other.eraseRecord()).warning).toBeUndefined();
    expect(dropbox.health).toBeNull();
  });

  it('the iPhone still asks for it itself, after its emails', async () => {
    const { dropbox, other } = await shared();
    await other.eraseRecord();
    expect(saved(dropbox).days).not.toEqual({});
  });
});
