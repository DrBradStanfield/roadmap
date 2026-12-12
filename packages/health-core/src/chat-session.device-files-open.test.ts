/**
 * US-09 AC2c: a page that may not write this device's health files does not
 * read them either, chat history included. The device host says so through
 * `deviceFilesOpen`, read at each use; a host that leaves it out is open.
 */
import { describe, expect, it, vi } from 'vitest';
import { ChatSession } from './chat-session';
import { ConflictError, type ReadResult, type WriteResult } from './adapter';
import { MemoryAdapter } from './memory-adapter';
import type { RecordHost, SyncStorage } from './record-host';

let clock = Date.parse('2026-11-13T10:00:00.000Z');

/** A synchronous device store, as localStorage is on the web, with spies on both paths. */
class DeviceStore implements SyncStorage {
  files = new Map<string, { body: unknown; version: number }>();
  readSync = vi.fn((name: string): ReadResult => {
    const f = this.files.get(name);
    return f ? { body: structuredClone(f.body), version: String(f.version) } : { body: null, version: null };
  });
  writeSync = vi.fn((name: string, body: object, expected: string | null): WriteResult => {
    const f = this.files.get(name);
    if ((f ? String(f.version) : null) !== expected) throw new ConflictError('moved');
    const version = (f?.version ?? 0) + 1;
    this.files.set(name, { body: structuredClone(body), version });
    return { version: String(version) };
  });
  revision(name: string) { return this.files.has(name) ? String(this.files.get(name)!.version) : null; }
}

/** `open` undefined: the host leaves the member out, as the iPhone's do. */
function host(sync: DeviceStore, state: { fence: string | null; open?: boolean }, omit = false): RecordHost {
  return {
    store: new MemoryAdapter(), deviceId: () => 'laptop', clock: { now: () => (clock += 1) },
    timers: { set: () => 0, clear: () => {} }, remoteChanged: () => {}, failureCause: () => 'other', report: () => {},
    clearOffFileData: () => {}, clearedErase: () => null, noteCleared: () => {},
    tier: 'device', sync, clearNamedFiles: () => {}, eraseFence: () => state.fence,
    ...(omit ? {} : { deviceFilesOpen: () => state.open !== false }),
  } as RecordHost;
}

const exchange = (s: ChatSession, id: string, text = 'synthetic question') =>
  s.recordExchange({ conversationId: id, isNew: true, userText: text, assistantText: 'synthetic answer' });

/** Another page saves a conversation to the device's file. */
async function otherPageSaves(sync: DeviceStore, id: string) {
  await exchange(await ChatSession.open(host(sync, { fence: 'g2' }, true)), id);
}

const ids = (s: ChatSession) => s.listConversations().map((c) => c.id).sort();

describe('US-09 AC2c: a page that may not write this device\'s chat file does not read it', () => {
  it.each([
    { name: 'closed', open: false, reads: false, shows: [] as string[] },
    { name: 'open', open: true, reads: true, shows: ['other'] },
  ])('when the erase fence moves on a $name page, it reads the file: $reads', async ({ open, reads, shows }) => {
    const sync = new DeviceStore();
    const state = { fence: 'g1', open: true };
    const page = await ChatSession.open(host(sync, state));
    await exchange(page, 'mine');
    state.fence = 'g2';
    state.open = open;
    sync.files.clear();
    await otherPageSaves(sync, 'other');
    sync.readSync.mockClear();
    expect(ids(page)).toEqual(shows);
    expect(sync.readSync.mock.calls.length > 0).toBe(reads);
  });

  it('a page that becomes closed after a re-read drops what it re-read and reads no more', async () => {
    const sync = new DeviceStore();
    const state = { fence: 'g1', open: true };
    const page = await ChatSession.open(host(sync, state));
    state.fence = 'g2';
    await otherPageSaves(sync, 'other');
    expect(ids(page)).toEqual(['other']); // re-read while open
    state.open = false;
    sync.readSync.mockClear();
    expect(ids(page)).toEqual([]);
    expect(page.getMessages('other')).toEqual([]);
    expect(sync.readSync).not.toHaveBeenCalled();
    await otherPageSaves(sync, 'later');
    state.fence = 'g3';
    sync.readSync.mockClear();
    expect(ids(page)).toEqual([]);
    expect(sync.readSync).not.toHaveBeenCalled();
  });

  it('a closed page keeps the turn it makes in its own list, and neither reads nor writes the file for it', async () => {
    const sync = new DeviceStore();
    await otherPageSaves(sync, 'other');
    const state = { fence: 'g2', open: true };
    const page = await ChatSession.open(host(sync, state));
    state.open = false;
    sync.readSync.mockClear();
    sync.writeSync.mockClear();
    await expect(exchange(page, 'now', 'synthetic follow-up')).resolves.toBe('closed'); // US-15 AC86
    expect(ids(page)).toEqual(['now']);
    expect(page.getMessages('now').map((m) => m.role)).toEqual(['user', 'assistant']);
    await expect(page.deleteConversation('now')).resolves.toBe('closed');
    await expect(page.eraseAll()).resolves.toBeUndefined();
    expect(sync.readSync).not.toHaveBeenCalled();
    expect(sync.writeSync).not.toHaveBeenCalled();
    expect(sync.files.get('chat-history.json')!.version).toBe(1); // the other page's save, untouched
  });

  it('a conversation begun before closing keeps its follow-up after closing, on this page only', async () => {
    const sync = new DeviceStore();
    const state = { fence: 'g1', open: true };
    const page = await ChatSession.open(host(sync, state));
    await exchange(page, 'talk', 'synthetic first question');
    state.open = false;
    sync.readSync.mockClear();
    sync.writeSync.mockClear();
    await page.recordExchange({ conversationId: 'talk', isNew: false, userText: 'synthetic follow-up', assistantText: 'synthetic reply' });
    expect(page.getMessages('talk').map((m) => m.content)).toEqual(['synthetic follow-up', 'synthetic reply']);
    expect(page.listConversations().map((c) => [c.id, c.title])).toEqual([['talk', 'Chat']]);
    expect(sync.readSync).not.toHaveBeenCalled();
    expect(sync.writeSync).not.toHaveBeenCalled();
  });

  // Reopening needs the log-off key cleared, which in practice clears the file too: the turns made while closed
  // are dropped, neither saved nor tombstoned.
  it('a closed page that opens again drops its closed turns unsaved and unerased, then reads and saves the file', async () => {
    const sync = new DeviceStore();
    const state = { fence: 'g1', open: false };
    const page = await ChatSession.open(host(sync, state));
    await exchange(page, 'closed-turn');
    await otherPageSaves(sync, 'other');
    expect(ids(page)).toEqual(['closed-turn']);
    state.open = true;
    sync.readSync.mockClear();
    expect(ids(page)).toEqual(['other']);
    expect(sync.readSync).toHaveBeenCalled();
    await exchange(page, 'reopened');
    const stored = sync.files.get('chat-history.json')!.body as { conversations: Array<{ id: string }> };
    expect(stored.conversations.map((c) => c.id).sort()).toEqual(['other', 'reopened']); // no tombstone of 'closed-turn'
    expect(page.getMessages('closed-turn')).toEqual([]);
  });

  it('a page closed at open starts empty and reads nothing', async () => {
    const sync = new DeviceStore();
    await otherPageSaves(sync, 'other');
    sync.readSync.mockClear();
    const page = await ChatSession.open(host(sync, { fence: 'g2', open: false }));
    expect(ids(page)).toEqual([]);
    expect(sync.readSync).not.toHaveBeenCalled();
  });

  it.each([
    { name: 'leaves the member out', omit: true },
    { name: 'stays open', omit: false },
  ])('a page whose host $name opens, refreshes and saves through the file', async ({ omit }) => {
    const sync = new DeviceStore();
    await otherPageSaves(sync, 'other');
    const state = { fence: 'g2', open: true };
    const page = await ChatSession.open(host(sync, state, omit));
    expect(ids(page)).toEqual(['other']);
    await exchange(page, 'mine');
    state.fence = 'g3';
    await otherPageSaves(sync, 'later');
    expect(ids(page)).toEqual(['later', 'mine', 'other']);
    expect(sync.writeSync).toHaveBeenCalled();
    const stored = sync.files.get('chat-history.json')!.body as { conversations: Array<{ id: string }> };
    expect(stored.conversations.map((c) => c.id).sort()).toEqual(['later', 'mine', 'other']);
  });
});

describe('US-11 AC2, AC13: the device chat erase reads the stored history before deciding there is nothing to delete', () => {
  const name = 'chat-history.json';

  it('with no chat history stored, it writes no chat file', async () => {
    const sync = new DeviceStore();
    const page = await ChatSession.open(host(sync, { fence: 'g2' }));
    await page.eraseAll();
    expect(sync.writeSync).not.toHaveBeenCalled();
    expect(sync.files.has(name)).toBe(false);
  });

  it('on a tab that read an empty history, it tombstones a conversation another tab saved since', async () => {
    const sync = new DeviceStore();
    const device = host(sync, { fence: 'g2' });
    const page = await ChatSession.open(device);
    await otherPageSaves(sync, 'other');
    await page.eraseAll();
    expect(sync.readSync(name).body).toMatchObject({
      conversations: [{ id: 'other', deleted: true, title: '', messages: [] }],
    });
    expect(ids(await ChatSession.open(device))).toEqual([]);
  });

  it('after a write conflict, its retry tombstones a conversation saved between the read and the write', async () => {
    const sync = new DeviceStore();
    const device = host(sync, { fence: 'g2' });
    const page = await ChatSession.open(device);
    await otherPageSaves(sync, 'other');
    sync.writeSync.mockClear();
    sync.writeSync.mockImplementationOnce(() => {
      const f = sync.files.get(name)!;
      const body = f.body as { conversations: { id: string }[] };
      body.conversations.push({ ...body.conversations[0], id: 'late' });
      sync.files.set(name, { body, version: f.version + 1 });
      throw new ConflictError('moved');
    });
    await page.eraseAll();
    expect(sync.writeSync).toHaveBeenCalledTimes(2);
    const stored = sync.readSync(name).body as { conversations: { id: string; deleted?: boolean }[] };
    expect(stored.conversations.map((c) => [c.id, c.deleted]).sort()).toEqual([['late', true], ['other', true]]);
    expect(ids(await ChatSession.open(device))).toEqual([]);
  });

  it('rejects when its device write is refused', async () => {
    const sync = new DeviceStore();
    const page = await ChatSession.open(host(sync, { fence: 'g2' }));
    await otherPageSaves(sync, 'other');
    sync.writeSync.mockImplementationOnce(() => { throw new Error('full'); });
    await expect(page.eraseAll()).rejects.toThrow('full');
  });

  it('leaves the file absent when another erase moves the fence during its write (AC3b)', async () => {
    const sync = new DeviceStore();
    const state = { fence: 'g2' };
    const page = await ChatSession.open(host(sync, state));
    await otherPageSaves(sync, 'other');
    sync.writeSync.mockImplementationOnce(() => {
      sync.files.clear();
      state.fence = 'g3';
      throw new ConflictError('moved');
    });
    await page.eraseAll();
    expect(sync.files.has(name)).toBe(false);
    await exchange(page, 'fresh');
    expect(ids(await ChatSession.open(host(sync, state)))).toEqual(['fresh']);
  });
});
