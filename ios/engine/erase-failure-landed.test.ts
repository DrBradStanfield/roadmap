// US-25 AC34: a failed save of an erase whose write may have reached the cloud reads 'unknown'
// for cloudEraseHeld, never 'definite'. Run through the real SyncManager, with a fake adapter
// whose answers are scripted. A refusal before anything was written stays 'definite', and the
// passing failures stay 'transient' (AC16i).
import { describe, expect, it } from 'vitest';
import { answerOutcome, StorageError, type StorageAdapter } from '../../packages/health-core/src/adapter';
import { SyncManager } from '../../packages/health-core/src/sync-manager';
import { ROADMAP_DOC } from '../../packages/health-core/src/roadmap-doc';
import { eraseFailure } from './cloud-adapters';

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

/** Save once through SyncManager; the error it throws, and whether a write landed. */
async function save(script: Script): Promise<{ error: unknown; landed: boolean }> {
  let reads = 0;
  let landed = false;
  const adapter = {
    id: 'gdrive',
    label: 'Google Drive',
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
