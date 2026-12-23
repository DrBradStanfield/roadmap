import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StorageError } from '../../packages/health-core/src/adapter';
import { uncertainWrite } from '../../packages/health-core/src/write-refusal';

const drive = { failWrite: null as Error | null };
vi.mock('../../packages/health-core/src/drive-rest', () => ({
  DriveAdapter: class {
    constructor(readonly token: string) {}
    async readDocument(): Promise<Blob> {
      return new Blob([this.token]);
    }
    async writeDocument(): Promise<void> {
      const error = drive.failWrite;
      drive.failWrite = null;
      if (error) throw error;
    }
  },
}));

const { PhoneCloudAdapter, refreshTransition } = await import('./cloud-adapters');

type Done = (token: string | null, error: string | null, signIn: boolean, cause?: string) => void;
let asks: Array<{ force: boolean; done: Done }> = [];
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
async function answer(token: string | null): Promise<void> {
  const ask = asks.shift()!;
  if (token) ask.done(token, null, false);
  else ask.done(null, 'Google Drive did not answer.', false, 'no-answer');
  await settle();
}
// The upload may have landed. Refresh the next token without retrying the write.
const lapsedAfterUpload = () => uncertainWrite(new StorageError('expired', undefined, undefined, 401, undefined, 'may-have-landed'));

beforeEach(() => {
  asks = [];
  drive.failWrite = null;
  (globalThis as { __native?: unknown }).__native = {
    accessToken: (_provider: string, force: boolean, done: Done) => asks.push({ force, done }),
    notify: () => {},
  };
});
afterEach(() => {
  delete (globalThis as { __native?: unknown }).__native;
});

describe('US-25 AC38: an owed token refresh survives a call that ran beside it', () => {
  it('a call whose token ask began before the unretried 401 does not cancel the refresh the next call owes', async () => {
    const cloud = new PhoneCloudAdapter('google-drive', 1);
    drive.failWrite = lapsedAfterUpload();
    const write = cloud.writeDocument('Letters/a.pdf', new Blob(['a'])).catch((error: unknown) => error);
    const read = cloud.readDocument('Letters/b.pdf');
    await settle();
    expect(asks.map((ask) => ask.force)).toEqual([false, false]);

    await answer('token-1');
    expect(await write).toBeInstanceOf(StorageError);
    await answer('token-1');
    expect(await (await read).text()).toBe('token-1');

    const next = cloud.readDocument('Letters/c.pdf');
    await settle();
    expect(asks.map((ask) => ask.force)).toEqual([true]);
    await answer('token-2');
    expect(await (await next).text()).toBe('token-2');
  });

  it('a forced ask that gets no answer leaves the refresh owed; one that gets a token pays it', async () => {
    const cloud = new PhoneCloudAdapter('google-drive', 1);
    drive.failWrite = lapsedAfterUpload();
    const write = cloud.writeDocument('Letters/a.pdf', new Blob(['a'])).catch((error: unknown) => error);
    await settle();
    await answer('token-1');
    await write;

    const lost = cloud.readDocument('Letters/b.pdf').catch((error: unknown) => error);
    await settle();
    expect(asks.map((ask) => ask.force)).toEqual([true]);
    await answer(null);
    expect(await lost).toBeInstanceOf(StorageError);

    const paid = cloud.readDocument('Letters/c.pdf');
    await settle();
    expect(asks.map((ask) => ask.force)).toEqual([true]);
    await answer('token-2');
    await paid;

    const after = cloud.readDocument('Letters/d.pdf');
    await settle();
    expect(asks.map((ask) => ask.force)).toEqual([false]);
    await answer('token-2');
    await after;
  });
});

describe('US-25 AC38: refreshTransition', () => {
  it.each([
    ['current', 'unretried-401', 'owed'],
    ['owed', 'unretried-401', 'owed'],
    ['current', 'claimed', 'current'],
    ['owed', 'claimed', 'current'],
    ['current', 'claim-failed', 'owed'],
    ['owed', 'claim-failed', 'owed'],
  ] as const)('%s + %s -> %s', (from, event, to) => {
    expect(refreshTransition({ kind: from }, { type: event })).toEqual({ kind: to });
  });
});
