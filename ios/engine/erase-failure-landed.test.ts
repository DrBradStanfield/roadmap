// US-25 AC34: a failed save of an erase whose write may have reached the cloud reads 'unknown'
// for cloudEraseHeld, never 'definite'. Run through the real SyncManager, with a fake adapter
// whose answers are scripted. A refusal before anything was written stays 'definite', and the
// passing failures stay 'transient' (AC16i).
import { describe, expect, it } from 'vitest';
import { answerOutcome, StorageError, type StorageAdapter } from '../../packages/health-core/src/adapter';
import { SyncManager } from '../../packages/health-core/src/sync-manager';
import { ROADMAP_DOC } from '../../packages/health-core/src/roadmap-doc';
import { eraseFailure } from './cloud-adapters';
import { add, FakeDropbox, NOW, phone, recordWith } from './cloud.test-helpers';

const CTX = { deviceId: 'ios-1', now: '2026-12-02T00:00:00.000Z' };

/** A provider's answer to a call, as its adapter throws it. */
const answered = (code: number, upload: boolean) =>
  new StorageError(`write failed (${code})`, undefined, undefined, code, undefined, answerOutcome(code, upload));

interface Script {
  /** Thrown by the save's first read, before any write. */
  firstRead?: StorageError;
  /** Thrown by the write; otherwise the write lands. */
  write?: StorageError;
  /** Thrown by the read after a write that landed (the verify read). */
  verifyRead?: StorageError;
}

/** Save once through SyncManager; the error it throws, and whether a write landed. The adapter has
 *  Dropbox's shape: one upload, then SyncManager's own read-back. It skips the phone's token layer
 *  (PhoneCloudAdapter: its 401 retry) and each provider's own steps inside a write. */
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
    expect(landed).toBe(false); // the fake never confirms it; the provider's answer leaves it open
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

// The whole erase, through the engine (cloud.ts, the record session's saves, the fake native):
// once an erase reached or may have reached the cloud, a later refusal never reads definite.
interface Erased { success: boolean; erased: boolean; view: { erase: string } | null }

async function dropboxOpen() {
  const dropbox = new FakeDropbox();
  dropbox.put(await recordWith(['2026-10-01'], 'web'));
  const { engine, state } = await phone(dropbox);
  await engine.cloudOpen('dropbox', 'ios-1', false, false);
  return { dropbox, engine, state };
}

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
    expect(dropbox.record.meta.eraseEpoch).toBe(1); // it landed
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

  it('B: a pass carries the erase and lands, an edit made meanwhile is refused in the next pass: unknown', async () => {
    const { dropbox, engine } = await dropboxOpen();
    dropbox.full = true; // the erase is refused, nothing written: held
    const result = JSON.parse(await engine.cloudErase(null, NOW, () => '')) as Erased;
    expect(result).toMatchObject({ success: false, erased: true });
    dropbox.full = false;
    dropbox.beforeNextUpload = () => {
      expect((JSON.parse(engine.cloudEdit(add('2026-10-05'), result.view!.erase, 'si', NOW)) as { ok: boolean }).ok).toBe(true);
      dropbox.full = true; // the next pass, the edit's, is refused
    };
    expect(await engine.cloudEraseHeld()).toBe('unknown');
    expect(dropbox.record.meta.eraseEpoch).toBe(1); // the erase is in the cloud
  });

  it('a passing failure after the erase may have landed still holds: transient', async () => {
    const { dropbox, engine } = await dropboxOpen();
    dropbox.uploadsWork = false; // a 500 on an upload: it may have landed
    expect(JSON.parse(await engine.cloudErase(null, NOW, () => '')) as Erased).toMatchObject({ success: false, erased: true });
    expect(await engine.cloudEraseHeld()).toBe('transient');
  });
});
