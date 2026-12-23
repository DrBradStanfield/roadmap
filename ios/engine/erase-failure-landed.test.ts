import { describe, expect, it } from 'vitest';
import { answerOutcome, StorageError, type StorageAdapter } from '../../packages/health-core/src/adapter';
import { SyncManager } from '../../packages/health-core/src/sync-manager';
import { ROADMAP_DOC } from '../../packages/health-core/src/roadmap-doc';
import { eraseFailure } from './cloud-adapters';
import { add, FakeDrive, FakeDropbox, NOW, phone, recordWith, relaunch } from './cloud.test-helpers';

const CTX = { deviceId: 'ios-1', now: '2026-12-02T00:00:00.000Z' };

const answered = (code: number, upload: boolean) =>
  new StorageError(`write failed (${code})`, undefined, undefined, code, undefined, answerOutcome(code, upload));

interface Script {
  firstRead?: StorageError;
  write?: StorageError;
  verifyRead?: StorageError;
}

// The fake models one Dropbox upload and read-back.
// It skips the phone's 401 retry and provider steps inside a write.
async function save(script: Script): Promise<{ error: unknown; landed: boolean }> {
  let reads = 0;
  let landed = false;
  const adapter = {
    id: 'dropbox',
    label: 'Dropbox',
    async read() {
      reads++;
      const fail = reads === 1 ? script.firstRead : script.verifyRead;
      if (fail) throw fail;
      return { body: null, version: null };
    },
    async write() {
      if (script.write) throw script.write;
      landed = true;
      return { version: 'v2' };
    },
  } as unknown as StorageAdapter;
  const sync = new SyncManager(adapter, CTX.deviceId, ROADMAP_DOC);
  const error = await sync.save(ROADMAP_DOC.migrate(null, CTX)).then(() => null, (e: unknown) => e);
  return { error, landed };
}

describe('US-25 AC34: an erase that may have reached the cloud reads unknown', () => {
  it.each([401, 403, 404, 400])('the write landed, then the verify read was refused with %i: unknown', async (code) => {
    const { error, landed } = await save({ verifyRead: answered(code, false) });
    expect(landed).toBe(true);
    expect(eraseFailure(error)).toBe('unknown');
  });

  it('an upload answered with a status outside the refusals (410) may have landed: unknown', async () => {
    const { error, landed } = await save({ write: answered(410, true) });
    // The fake never confirms the write. The provider's answer leaves it open.
    expect(landed).toBe(false);
    expect((error as StorageError).outcome).toBe('may-have-landed');
    expect(eraseFailure(error)).toBe('unknown');
  });

  it('Drive-shaped: a record PATCH answered 401 may have landed (drive-rest-record.ts): unknown', async () => {
    const patch = new StorageError('record update failed.', undefined, answered(401, true), 401, 'auth', 'may-have-landed');
    const { error } = await save({ write: patch });
    expect(eraseFailure(error)).toBe('unknown');
  });
});

describe('US-25 AC34 controls: refusals before anything landed stay definite, passing failures transient', () => {
  it.each([401, 403, 404, 400, 413])('the write refused with %i: definite', async (code) => {
    const { error, landed } = await save({ write: answered(code, true) });
    expect(landed).toBe(false);
    expect(eraseFailure(error)).toBe('definite');
  });

  it.each([401, 403])('the first read refused with %i, before any write: definite', async (code) => {
    const { error, landed } = await save({ firstRead: answered(code, false) });
    expect(landed).toBe(false);
    expect(eraseFailure(error)).toBe('definite');
  });

  it.each([429, 503])('the write answered %i: transient', async (code) => {
    const { error } = await save({ write: answered(code, true) });
    expect(eraseFailure(error)).toBe('transient');
  });

  it.each([429, 503])('the write landed, then the verify read answered %i: transient', async (code) => {
    const { error, landed } = await save({ verifyRead: answered(code, false) });
    expect(landed).toBe(true);
    expect(eraseFailure(error)).toBe('transient');
  });
});

interface Erased { success: boolean; erased: boolean; view: { erase: string } | null }

async function dropboxOpen() {
  const dropbox = new FakeDropbox();
  dropbox.put(await recordWith(['2026-10-01'], 'web'));
  const { engine, state } = await phone(dropbox);
  await engine.cloudOpen('dropbox', 'ios-1', false, false);
  return { dropbox, engine, state };
}

// Once an erase may have reached the cloud, a later refusal must never make it definite.
describe('US-25 AC34: across the saves of one erase', () => {
  it('A: the erase upload lands but its answer is a gateway timeout, then the sign-in ends: unknown', async () => {
    const { dropbox, engine, state } = await dropboxOpen();
    const answer = dropbox.answer.bind(dropbox);
    let lost = true;
    dropbox.answer = (url, headers, body) => {
      const real = answer(url, headers, body);
      if (!lost || !url.endsWith('/files/upload') || !body?.includes('"eraseEpoch":1')) return real;
      lost = false;
      return { status: 504, headers: {}, body: 'gateway timeout' };
    };
    const result = JSON.parse(await engine.cloudErase(null, NOW, () => '')) as Erased;
    expect(result).toMatchObject({ success: false, erased: true });
    expect(dropbox.record.meta.eraseEpoch).toBe(1);
    state.signedOut = true;
    expect(await engine.cloudEraseHeld()).toBe('unknown');
  });

  it('A control: an erase refused before anything landed, then the sign-in ends: definite', async () => {
    const { dropbox, engine, state } = await dropboxOpen();
    dropbox.full = true;
    expect(JSON.parse(await engine.cloudErase(null, NOW, () => '')) as Erased).toMatchObject({ success: false, erased: true });
    state.signedOut = true;
    expect(await engine.cloudEraseHeld()).toBe('definite');
  });

  it.each(['full', '500'])('US-25 AC16i: verified erase, later edit pending (%s): none', async (failure) => {
    const { dropbox, engine, state } = await dropboxOpen();
    dropbox.full = true;
    const result = JSON.parse(await engine.cloudErase(null, NOW, () => '')) as Erased;
    expect(result).toMatchObject({ success: false, erased: true });
    dropbox.full = false;
    dropbox.beforeNextUpload = () => {
      expect((JSON.parse(engine.cloudEdit(add('2026-10-05'), result.view!.erase, 'si', NOW)) as { ok: boolean }).ok).toBe(true);
      if (failure === 'full') dropbox.full = true;
      else dropbox.uploadsWork = false;
    };
    expect(await engine.cloudEraseHeld()).toBe('none');
    expect(state.pending).toBe(true);
    expect(state.owed).toBe('');
    expect(dropbox.record.meta.eraseEpoch).toBe(1);
  });

  it('a passing failure after the erase may have landed still holds: transient', async () => {
    const { dropbox, engine } = await dropboxOpen();
    dropbox.uploadsWork = false;
    expect(JSON.parse(await engine.cloudErase(null, NOW, () => '')) as Erased).toMatchObject({ success: false, erased: true });
    expect(await engine.cloudEraseHeld()).toBe('transient');
  });
});

// Drive can report a lost update after a write lands if read-back finds no record
// or a create lands beside another copy.
describe('US-25 AC34: Google Drive', () => {
  async function driveOpen() {
    const drive = new FakeDrive();
    drive.put(await recordWith(['2026-10-01'], 'web'));
    const { engine, state } = await phone(drive);
    await engine.cloudOpen('google-drive', 'ios-1', false, false);
    return { drive, engine, state };
  }

  it('the erase PATCH lands, its read-back finds no record (a lost update), then the sign-in ends: unknown', async () => {
    const { drive, engine, state } = await driveOpen();
    const answer = drive.answer.bind(drive);
    let patched = false;
    drive.answer = (url, headers, body, method) => {
      if (patched && method === 'GET' && url.includes('/files/file-1') && url.includes('alt=media')) {
        patched = false;
        state.signedOut = true;
        return { status: 404, headers: {}, body: '' };
      }
      const real = answer(url, headers, body, method);
      if (method === 'PATCH' && body?.includes('"eraseEpoch":1')) patched = true;
      return real;
    };
    expect(JSON.parse(await engine.cloudErase(null, NOW, () => '')) as Erased).toMatchObject({ success: false, erased: true });
    expect(drive.record.meta.eraseEpoch).toBe(1);
    expect(await engine.cloudEraseHeld()).toBe('unknown');
  });

  it('control: the erase write meets a version conflict at its own check, nothing stored, then the sign-in ends: definite', async () => {
    const { drive, engine, state } = await driveOpen();
    const answer = drive.answer.bind(drive);
    let search = '';
    let previous = '';
    let checks = 0;
    let erasePatches = 0;
    drive.answer = (url, headers, body, method) => {
      const u = new URL(url);
      const at = `${method} ${u.pathname} ${u.searchParams.get('alt') ?? ''}`;
      if (u.pathname === '/drive/v3/files') search = u.searchParams.get('q') ?? '';
      // The second consecutive version read is the write check. A load reads bytes between them.
      const check = at === 'GET /drive/v3/files/file-1 ' && previous === at && search.includes('health-roadmap.json');
      previous = at;
      if (method === 'PATCH' && body?.includes('"eraseEpoch":1')) erasePatches += 1;
      if (check) {
        checks += 1;
        drive.file = { ...drive.file!, version: drive.file!.version + 1 };
      }
      return answer(url, headers, body, method);
    };
    expect(JSON.parse(await engine.cloudErase(null, NOW, () => '')) as Erased).toMatchObject({ success: false, erased: true });
    expect(checks).toBeGreaterThan(0);
    expect(erasePatches).toBe(0);
    expect(drive.file!.text).not.toContain('"eraseEpoch":1');
    expect(state.events.some(([event, payload]) => event === 'failed' && /conflict/i.test(payload))).toBe(true);
    state.signedOut = true;
    expect(await engine.cloudEraseHeld()).toBe('definite');
  });
});

describe('US-25 AC16i: an app whose marker native ignores the erase argument', () => {
  it('holds the unsent erase in the open session, and a relaunch reads none, as before', async () => {
    const { dropbox, engine, state } = await dropboxOpen();
    state.eraseIgnored = true;
    dropbox.uploadsWork = false;
    expect(JSON.parse(await engine.cloudErase(null, NOW, () => ''))).toMatchObject({ success: false, erased: true });
    expect(await engine.cloudEraseHeld()).toBe('transient');
    expect(state.owed).toBe('');
    expect(state.pending).toBe(true);
    const next = await relaunch(dropbox, state);
    expect(await next.engine.cloudEraseHeld()).toBe('none');
  });
});

// Without a readable phone copy, clearing the marker loses the unsent erase.
// The cloud keeps its unerased record.
describe('US-25 AC16i: a clear with no save drops the owed erase', () => {
  it.each([
    ['the marker is stale: no phone copy', null],
    ['the phone copy cannot be read', 'not a record'],
  ])('%s', async (_, phoneText) => {
    const { dropbox, engine, state } = await dropboxOpen();
    dropbox.uploadsWork = false;
    expect(JSON.parse(await engine.cloudErase(null, NOW, () => ''))).toMatchObject({ success: false, erased: true });
    expect(state).toMatchObject({ pending: true, owed: expect.stringContaining('"owed"') });
    const next = await relaunch(dropbox, state, phoneText);
    expect(await next.engine.cloudEraseHeld()).toBe('transient');
    dropbox.uploadsWork = true;
    await next.engine.cloudOpen('dropbox', 'ios-1', false, false);
    expect(next.state.pending).toBe(false);
    expect(next.state.owed).toBe('');
    expect(await next.engine.cloudEraseHeld()).toBe('none');
    expect(dropbox.record.meta.eraseEpoch ?? 0).toBe(0);
  });
});

// With no session open, the Disconnect check tries to send the owed erase before answering.
describe('US-25 AC16i: no session open, an owed erase is tried at the ask', () => {
  async function relaunchedOffline() {
    const { dropbox, engine, state } = await dropboxOpen();
    dropbox.uploadsWork = false;
    expect(JSON.parse(await engine.cloudErase(null, NOW, () => ''))).toMatchObject({ success: false, erased: true });
    const next = await relaunch(dropbox, state);
    dropbox.online = false;
    expect(JSON.parse(await next.engine.cloudOpen('dropbox', 'ios-1', false, false))).toMatchObject({ reason: 'unreachable' });
    dropbox.online = true;
    return { dropbox, next };
  }

  it('a cloud that answers takes it: none', async () => {
    const { dropbox, next } = await relaunchedOffline();
    dropbox.uploadsWork = true;
    expect(await next.engine.cloudEraseHeld()).toBe('none');
    expect(dropbox.record.meta.eraseEpoch).toBe(1);
    expect(next.state.owed).toBe('');
  });

  it('a send that fails again holds: transient, after an upload was tried', async () => {
    const { dropbox, next } = await relaunchedOffline();
    let tried = 0;
    const answer = dropbox.answer.bind(dropbox);
    dropbox.answer = (url, headers, body) => {
      if (url.endsWith('/files/upload')) tried += 1;
      return answer(url, headers, body);
    };
    expect(await next.engine.cloudEraseHeld()).toBe('transient');
    expect(tried).toBeGreaterThan(0);
    expect(dropbox.record.meta.eraseEpoch ?? 0).toBe(0);
  });
});
