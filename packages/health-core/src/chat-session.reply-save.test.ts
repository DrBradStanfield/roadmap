/**
 * US-15 AC86: the chat-history session reports, per reply, whether a file it
 * wrote holds it (chat-save.ts). Held until a write that took it lands, then
 * saved or lost; lost at once when the session refuses to append it or its
 * working copy is replaced. The files it writes are unchanged.
 */
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChatSession } from './chat-session';
import { ConflictError, type ReadResult, type WriteResult } from './adapter';
import { MemoryAdapter, MemoryCloud } from './memory-adapter';
import type { RecordHost, SyncStorage } from './record-host';

let clock = Date.parse('2026-12-02T10:00:00.000Z');
const base = (store: MemoryAdapter) => ({
  store, deviceId: () => 'phone', clock: { now: () => (clock += 1) },
  timers: { set: () => 0, clear: () => {} }, remoteChanged: () => {}, failureCause: () => 'other', report: () => {},
  clearOffFileData: () => {}, clearedErase: () => null, noteCleared: () => {},
});
const cloudHost = (store: MemoryAdapter) => ({
  ...base(store), tier: 'cloud',
  mirror: { adapter: new MemoryAdapter(), pending: { get: () => false, set: () => {}, clear: () => {} }, writesStopped: () => false, wipe: async () => {}, opened: () => {} },
}) as RecordHost;

/** A cloud whose next write fails, once, and which keeps every file it took, as written. */
class Cloud extends MemoryAdapter {
  fail = false;
  written: string[] = [];
  async write(name: string, body: object, expected: string | null) {
    if (this.fail) { this.fail = false; throw new Error('synthetic write refused'); }
    const result = await super.write(name, body, expected);
    this.written.push(this.cloud.files.get(name)!.json);
    return result;
  }
}

/** A synchronous device store, as localStorage is on the web; its next write can fail once. */
class DeviceStore implements SyncStorage {
  files = new Map<string, { body: unknown; version: number }>();
  fail = false;
  written: string[] = [];
  readSync(name: string): ReadResult {
    const f = this.files.get(name);
    return f ? { body: structuredClone(f.body), version: String(f.version) } : { body: null, version: null };
  }
  writeSync(name: string, body: object, expected: string | null): WriteResult {
    if (this.fail) { this.fail = false; throw new Error('synthetic device full'); }
    const f = this.files.get(name);
    if ((f ? String(f.version) : null) !== expected) throw new ConflictError('moved');
    const version = (f?.version ?? 0) + 1;
    this.files.set(name, { body: structuredClone(body), version });
    this.written.push(JSON.stringify(body));
    return { version: String(version) };
  }
  revision(name: string) { return this.files.has(name) ? String(this.files.get(name)!.version) : null; }
}
const deviceHost = (sync: DeviceStore, state: { fence: string | null; open?: boolean }) => ({
  ...base(new MemoryAdapter()), tier: 'device', sync, clearNamedFiles: () => {}, eraseFence: () => state.fence,
  deviceFilesOpen: () => state.open !== false,
}) as RecordHost;

const turn = (s: ChatSession, conversationId: string, replyId: string, isNew = true) =>
  s.recordExchange({ conversationId, isNew, userText: 'synthetic question', assistantText: 'synthetic answer', assistantMessageId: replyId });

describe('US-15 AC86: each reply is reported against the file a write actually wrote', () => {
  it('(1) A\'s save failed and another device deleted A; B is written: A is lost, B is saved', async () => {
    const shared = new MemoryCloud();
    const store = new Cloud(shared);
    const s = await ChatSession.open(cloudHost(store));
    expect(await turn(s, 'A', 'a0')).toEqual([{ id: 'a0', state: 'saved' }]);
    store.fail = true;
    await expect(turn(s, 'A', 'a1', false)).rejects.toThrow('synthetic write refused');
    expect(s.heldChanges()).toEqual([{ id: 'a1', state: 'held' }]);
    const other = await ChatSession.open(cloudHost(new MemoryAdapter(shared)));
    await other.deleteConversation('A');
    expect(await turn(s, 'B', 'b1')).toEqual([{ id: 'a1', state: 'lost' }, { id: 'b1', state: 'saved' }]);
    expect(s.heldChanges()).toEqual([]);
  });

  it('(2) a held reply is written by a later delete\'s save: saved', async () => {
    const store = new Cloud();
    const s = await ChatSession.open(cloudHost(store));
    await turn(s, 'B', 'b0');
    store.fail = true;
    await expect(turn(s, 'A', 'a1')).rejects.toThrow();
    expect(await s.deleteConversation('B')).toEqual([{ id: 'a1', state: 'saved' }]);
  });

  it('(3) the 50-conversation cap drops a held reply\'s conversation: lost', async () => {
    const shared = new MemoryCloud();
    const store = new Cloud(shared);
    const s = await ChatSession.open(cloudHost(store));
    store.fail = true;
    await expect(turn(s, 'A', 'a1')).rejects.toThrow();
    const other = await ChatSession.open(cloudHost(new MemoryAdapter(shared)));
    for (let i = 0; i < 50; i++) await turn(other, `r${i}`, `ra${i}`);
    expect(await turn(s, 'B', 'b1')).toEqual([{ id: 'a1', state: 'lost' }, { id: 'b1', state: 'saved' }]);
  });

  it('(4) the working copy is replaced (a device erase): every held reply is lost, said with the next answer', async () => {
    const sync = new DeviceStore();
    const state = { fence: 'g1' as string | null };
    const s = await ChatSession.open(deviceHost(sync, state));
    sync.fail = true;
    await expect(turn(s, 'A', 'a1')).rejects.toThrow('synthetic device full');
    sync.fail = true;
    await expect(turn(s, 'B', 'b1')).rejects.toThrow('synthetic device full');
    expect(s.heldChanges()).toEqual([{ id: 'a1', state: 'held' }, { id: 'b1', state: 'held' }]);
    state.fence = 'g2';
    expect(s.listConversations()).toEqual([]); // the swap, seen by a read
    expect(await turn(s, 'C', 'c1')).toEqual([{ id: 'a1', state: 'lost' }, { id: 'b1', state: 'lost' }, { id: 'c1', state: 'saved' }]);
  });

  it('(4) a page that closes drops its copy: its held reply is lost', async () => {
    const sync = new DeviceStore();
    const state = { fence: 'g1' as string | null, open: true };
    const s = await ChatSession.open(deviceHost(sync, state));
    sync.fail = true;
    await expect(turn(s, 'A', 'a1')).rejects.toThrow();
    state.open = false;
    s.listConversations();
    expect(s.heldChanges()).toEqual([{ id: 'a1', state: 'lost' }]);
    expect(s.heldChanges()).toEqual([]);
  });

  it('(5) a closed page answers closed, holds nothing and reports nothing', async () => {
    const sync = new DeviceStore();
    const s = await ChatSession.open(deviceHost(sync, { fence: null, open: false }));
    expect(await turn(s, 'A', 'a1')).toBe('closed');
    expect(await s.deleteConversation('A')).toBe('closed');
    expect(s.heldChanges()).toEqual([]);
    expect(sync.written).toEqual([]);
  });

  it('(6) a refused append (the conversation was deleted) is lost and never held', async () => {
    const store = new Cloud();
    const s = await ChatSession.open(cloudHost(store));
    await turn(s, 'A', 'a0');
    await s.deleteConversation('A');
    const writes = store.written.length;
    expect(await turn(s, 'A', 'a1', false)).toEqual([{ id: 'a1', state: 'lost' }]);
    expect(store.written.length).toBe(writes);
    expect(s.heldChanges()).toEqual([]);
  });

  it('(6) a refused append (erased on this device while the answer was in flight) is lost and never held', async () => {
    const sync = new DeviceStore();
    const state = { fence: 'g1' as string | null };
    const s = await ChatSession.open(deviceHost(sync, state));
    await turn(s, 'A', 'a0');
    state.fence = 'g2';
    sync.files.clear();
    expect(await turn(s, 'A', 'a1', false)).toEqual([{ id: 'a1', state: 'lost' }]);
    expect(s.heldChanges()).toEqual([]);
  });

  /** A cloud whose first write waits at the gate after its bytes leave; a later write can fail once. */
  class HoldFirstWrite extends MemoryAdapter {
    held = true;
    failNext = false;
    release!: () => void;
    reached!: () => void;
    atWrite = new Promise<void>((r) => { this.reached = r; });
    gate = new Promise<void>((r) => { this.release = r; });
    async write(name: string, body: object, expected: string | null) {
      const sent = structuredClone(body); // the bytes leave now, as an upload serialises them
      if (this.failNext) { this.failNext = false; throw new Error('synthetic network drop'); }
      if (this.held) { this.held = false; this.reached(); await this.gate; }
      return super.write(name, sent, expected);
    }
  }
  const storedIds = async (store: MemoryAdapter) =>
    ((await store.read('chat-history.json')).body as { conversations: Array<{ messages: Array<{ id: string }> }> })
      .conversations.flatMap((c) => c.messages.map((m) => m.id));

  it('a reply added while an earlier save is uploading is not settled by that save; its own save reports it saved', async () => {
    const store = new HoldFirstWrite();
    const s = await ChatSession.open(cloudHost(store));
    const first = turn(s, 'A', 'a1');
    await store.atWrite; // A's merge is done; its upload waits
    const second = turn(s, 'B', 'b1');
    store.release();
    expect(await first).toEqual([{ id: 'a1', state: 'saved' }]);
    expect(await second).toEqual([{ id: 'b1', state: 'saved' }]);
  });

  it('a reply added to the same conversation while its first save uploads stays held; its own failed save leaves it held', async () => {
    const store = new HoldFirstWrite();
    const s = await ChatSession.open(cloudHost(store));
    const first = turn(s, 'A', 'a1');
    await store.atWrite;
    const second = turn(s, 'A', 'a2', false);
    store.failNext = true; // a2's own save fails
    store.release();
    expect(await first).toEqual([{ id: 'a1', state: 'saved' }]);
    await expect(second).rejects.toThrow('synthetic network drop');
    expect(await storedIds(store)).not.toContain('a2');
    expect(s.heldChanges()).toEqual([{ id: 'a2', state: 'held' }]);
  });

  it('a conversation deleted while its save uploads: the uploaded file holds the reply, so it is saved; the delete\'s own save decides the rest', async () => {
    const store = new HoldFirstWrite();
    const s = await ChatSession.open(cloudHost(store));
    const first = turn(s, 'A', 'a1');
    await store.atWrite;
    const deleting = s.deleteConversation('A');
    store.release();
    expect(await first).toEqual([{ id: 'a1', state: 'saved' }]);
    expect(await deleting).toEqual([]);
  });

  it('another device deletes the conversation during the upload; the write conflicts and retries: the retry\'s file decides, lost', async () => {
    const store = new HoldFirstWrite();
    store.held = false;
    const s = await ChatSession.open(cloudHost(store));
    await turn(s, 'A', 'a1');
    store.held = true;
    const second = turn(s, 'A', 'a2', false);
    await store.atWrite; // the first attempt's merge holds A live with a2
    await (await ChatSession.open(cloudHost(new MemoryAdapter(store.cloud)))).deleteConversation('A');
    store.release();
    expect(await second).toEqual([{ id: 'a2', state: 'lost' }]);
  });

  it('an erase\'s write settles a held reply as lost, said with the next answer', async () => {
    const store = new Cloud();
    const s = await ChatSession.open(cloudHost(store));
    store.fail = true;
    await expect(turn(s, 'A', 'a1')).rejects.toThrow();
    await s.eraseAll();
    expect(s.heldChanges()).toEqual([{ id: 'a1', state: 'lost' }]);
  });

  it('a delete that finds nothing to delete writes nothing and reports nothing', async () => {
    const s = await ChatSession.open(cloudHost(new Cloud()));
    expect(await s.deleteConversation('none')).toEqual([]);
  });
});

describe('US-15 AC86: the chat-history files written are byte-identical to before', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  /** One run of exchanges, a failed save, a delete, the cap and an erase, on a cloud and on a device. */
  async function scenario(): Promise<string[]> {
    clock = Date.parse('2026-12-02T12:00:00.000Z');
    vi.spyOn(crypto, 'randomUUID').mockReturnValue('00000000-0000-4000-8000-000000000000');
    const shared = new MemoryCloud();
    const store = new Cloud(shared);
    const s = await ChatSession.open(cloudHost(store));
    await s.recordExchange({ conversationId: 'A', isNew: true, userText: 'first question', assistantText: 'first answer', askedUnder: 'E0', askedMarks: [] });
    await s.recordExchange({ conversationId: 'A', isNew: false, userText: 'follow-up', assistantText: 'second answer', assistantMessageId: 'srv-1' });
    store.fail = true;
    await s.recordExchange({ conversationId: 'B', isNew: true, userText: 'lost first', assistantText: 'x', isFallback: true }).catch(() => undefined);
    const otherStore = new Cloud(shared);
    const other = await ChatSession.open(cloudHost(otherStore));
    for (let i = 0; i < 50; i++) await other.recordExchange({ conversationId: `r${i}`, isNew: true, userText: `q${i}`, assistantText: `a${i}` });
    await s.recordExchange({ conversationId: 'C', isNew: true, userText: 'third', assistantText: 'third answer' });
    await s.deleteConversation('C');
    await s.eraseAll();
    await s.recordExchange({ conversationId: 'D', isNew: true, userText: 'after erase', assistantText: 'd', askedMarks: [] });

    const sync = new DeviceStore();
    const state = { fence: 'g1' as string | null };
    const d = await ChatSession.open(deviceHost(sync, state));
    await d.recordExchange({ conversationId: 'A', isNew: true, userText: 'device q', assistantText: 'device a' });
    sync.fail = true;
    await d.recordExchange({ conversationId: 'B', isNew: true, userText: 'device lost', assistantText: 'b' }).catch(() => undefined);
    await d.deleteConversation('A');
    state.fence = 'g2';
    // Refused: B was erased under this answer. It writes nothing and reads no clock.
    await d.recordExchange({ conversationId: 'B', isNew: false, userText: 'late answer', assistantText: 'late' });
    await d.recordExchange({ conversationId: 'C', isNew: true, userText: 'after device erase', assistantText: 'c' });
    await d.eraseAll();
    return [...store.written, ...otherStore.written, ...sync.written];
  }

  it('the same inputs write the same bytes as before this change', async () => {
    const files = await scenario();
    expect(files.length).toBeGreaterThan(55);
    // The hash was taken from this scenario on main before ChatSession reported anything.
    expect(createHash('sha256').update(files.join('\n')).digest('hex')).toBe('8802e03da8b40f521e6c519b72934b726eb8a4d1029cbab450c5828c9c4202f6');
  });
});
