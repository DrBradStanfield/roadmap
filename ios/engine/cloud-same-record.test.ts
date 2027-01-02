import { describe, expect, it } from 'vitest';
import type { RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { add, days, FakeDrive, FakeDropbox, NOW, phone, recordWith, relaunch } from './cloud.test-helpers';

const SENTENCE = 'This account already has a different record. Nothing was changed. To use that record, export this one first if you want to keep it, then delete this app and install it again.';
const ON_A_SWITCH = 'This account already has a different record. To use that record, export this one first if you want to keep it, then delete this app and install it again.';
const ACCOUNT = '2026-10-01', PHONE = '2026-10-02';
const parsed = (text: string | null) => JSON.parse(text!) as RoadmapFile;
const settled = () => new Promise((done) => setTimeout(done, 50));

async function setUp(phoneRecord?: RoadmapFile) {
  const dropbox = new FakeDropbox();
  dropbox.put(await recordWith([ACCOUNT], 'web'));
  const device = await phone(dropbox, JSON.stringify(phoneRecord ?? await recordWith([PHONE], 'ios-1')));
  const open = (first = true, sameRecordOnly: boolean | null = true) => device.engine.cloudOpen('dropbox', 'ios-1', first, false, sameRecordOnly ?? undefined);
  return { dropbox, ...device, open };
}

describe('a reconnected cloud must hold the same record (US-25 AC87)', () => {
  it('uses the explicit rule ahead of the old flag on first connect', async () => {
    const { engine, dropbox } = await setUp();
    const open: typeof import('./cloud').cloudOpen = engine.cloudOpen;
    expect(JSON.parse(await open('dropbox', '', true, false, false, 'same-record'))).toMatchObject({ reason: 'different-record' });
    expect(JSON.parse(await open('dropbox', '', true, false, true, 'never-erased'))).toHaveProperty('record');
    expect(days(dropbox.record)).toEqual([ACCOUNT, PHONE]);
  });

  it.each(['dropbox', 'google-drive'] as const)('US-83 AC6: first connection to %s with a shared erased row', async (provider) => {
    const server = provider === 'dropbox' ? new FakeDropbox() : new FakeDrive();
    const own = await recordWith([PHONE], 'phone');
    const account = await recordWith([ACCOUNT], 'web');
    account.meta.eraseEpoch = 1;
    account.erasedRows = { fromEpoch: 1, ids: [own.measurements[0]!.id] };
    server.put(account);
    const { engine, state } = await phone(server, JSON.stringify(own));
    const before = [state.phoneText, server.file!.text];
    const open: typeof import('./cloud').cloudOpen = engine.cloudOpen;
    const answer = JSON.parse(await open(provider, '', true, false, false, 'never-erased'));
    if (provider === 'google-drive') {
      expect(answer).toMatchObject({ reason: 'different-record', message: SENTENCE });
      expect([state.phoneText, server.file!.text]).toEqual(before);
      expect(state.pending).toBe(false);
      return;
    }
    expect(answer).toHaveProperty('record');
    for (const file of [parsed(answer.record), parsed(state.phoneText), parsed(server.file!.text)]) {
      expect(days(file)).toEqual([ACCOUNT]);
      expect(file.meta.eraseEpoch).toBe(1);
      expect(file.erasedRows).toEqual(account.erasedRows);
    }
  });

  it.each(['dropbox', 'google-drive'])('refuses a different record on %s: no session, both records as they were', async (provider) => {
    const server = provider === 'dropbox' ? new FakeDropbox() : new FakeDrive();
    server.put(await recordWith([ACCOUNT], 'web'));
    const { engine, state } = await phone(server, JSON.stringify(await recordWith([PHONE], 'ios-1')));
    const before = [state.phoneText, server.file!.text];
    expect(JSON.parse(await engine.cloudOpen(provider, 'ios-1', true, false, true))).toEqual({ kind: 'cloud', ok: false, reason: 'different-record', message: SENTENCE, switchMessage: ON_A_SWITCH });
    await settled();
    expect([state.phoneText, server.file!.text]).toEqual(before);
    expect(state.pending).toBe(false);
    expect(await engine.cloudClose(true)).toBe('none');
    expect(state.phoneText).toBe(before[0]);
  });

  it('merges a record that shares a row', async () => {
    const own = await recordWith([PHONE], 'ios-1');
    const { dropbox, open } = await setUp(own);
    const newer = await recordWith([ACCOUNT], 'web');
    dropbox.put({ ...newer, measurements: [...newer.measurements, ...own.measurements] });
    const view = JSON.parse(await open()) as { record: string };
    expect(days(parsed(view.record))).toEqual([ACCOUNT, PHONE]);
  });

  it('opens an account for a new phone record, whose units nobody chose', async () => {
    const { dropbox, open } = await setUp(await recordWith([], 'ios-1'));
    expect(days(parsed((JSON.parse(await open()) as { record: string }).record))).toEqual([ACCOUNT]);
    expect(days(dropbox.record)).toEqual([ACCOUNT]);
  });

  it('a lift the cloud refused stops the open; the next one lifts', async () => {
    const own = await recordWith([PHONE], 'ios-1');
    const { dropbox, engine, state, open } = await setUp(own);
    dropbox.put({ ...own, measurements: [...own.measurements, ...(await recordWith([ACCOUNT], 'web')).measurements] });
    state.phoneText = JSON.stringify({ ...own, measurements: [...own.measurements, ...(await recordWith(['2026-10-03'], 'ios-1')).measurements] });
    dropbox.uploadsWork = false;
    expect(JSON.parse(await open())).toMatchObject({ ok: false, reason: 'unreachable' });
    expect(await engine.cloudClose(false)).toBe('none');
    expect(days(dropbox.record)).toEqual([ACCOUNT, PHONE]);
    dropbox.uploadsWork = true;
    await open();
    expect(days(dropbox.record)).toEqual([ACCOUNT, PHONE, '2026-10-03']);
  });

  it.each([true, false])('a phone file that could not be read once stops the open, and is checked at the next (marker set: %s)', async (marked) => {
    const { dropbox, engine, state, open } = await setUp();
    const before = [state.phoneText, dropbox.file!.text];
    Object.assign(state, { pending: marked, phoneReadFailures: 1 });
    expect(JSON.parse(await open())).toMatchObject({ ok: false, reason: 'unreachable' });
    await engine.cloudFlush();
    await settled();
    expect([state.phoneText, dropbox.file!.text]).toEqual(before);
    expect(JSON.parse(await open())).toMatchObject({ reason: 'different-record' });
    expect([state.phoneText, dropbox.file!.text]).toEqual(before);
  });

  it.each([true, false])('a phone file that is not JSON opens the account, keeps its bytes and never goes up (marker set: %s)', async (marked) => {
    const { dropbox, engine, state, open } = await setUp();
    const broken = state.phoneText!.slice(0, -1);
    Object.assign(state, { phoneText: broken, pending: marked });
    const view = JSON.parse(await open()) as { record: string; erase: string };
    expect(days(parsed(view.record))).toEqual([ACCOUNT]);
    await settled();
    expect(state.phoneText).toBe(broken);
    dropbox.uploadsWork = false;
    engine.cloudEdit(add('2026-10-05'), view.erase, 'si', NOW);
    await engine.cloudFlush();
    dropbox.uploadsWork = true;
    const next = await relaunch(dropbox, state);
    await next.engine.cloudOpen('dropbox', 'ios-1', false, false, true);
    await next.engine.cloudFlush();
    expect(days(dropbox.record)).toEqual([ACCOUNT]);
    expect(next.state.phoneText).toBe(broken);
  });

  it('checks nothing without the flag, or once the first connect has ended', async () => {
    for (const [first, sameRecordOnly] of [[true, false], [true, null], [false, true]] as const) {
      const { dropbox, engine, state, open } = await setUp();
      state.pending = true;
      expect(JSON.parse(await open(first, sameRecordOnly))).toHaveProperty('record');
      await engine.cloudFlush();
      expect(days(dropbox.record)).toEqual([ACCOUNT, PHONE]);
    }
  });
});

describe('an older app sends no sameRecordOnly', () => {
  it('cloudOpen answers and leaves both records as it does for undefined', async () => {
    const open = async (...flag: undefined[]) => {
      const { dropbox, state, doors } = await setUp();
      const answer = await (doors.cloudOpen as (...args: unknown[]) => Promise<{ ok: boolean; value: string }>)('dropbox', 'ios-1', true, false, ...flag);
      return [answer.ok, days(parsed((JSON.parse(answer.value) as { record: string }).record)), days(dropbox.record), state.events.map(([event]) => event)];
    };
    expect(await open()).toEqual(await open(undefined));
    expect((await open())[2]).toEqual([ACCOUNT, PHONE]);
  });
});
