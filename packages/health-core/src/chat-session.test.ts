/**
 * The chat history session in the engine (US-11 AC2, AC2b, AC3b; US-15
 * AC14), over a cloud host and a device host with an erase fence. The
 * widget's chat-history tests pin the same rules through the web host.
 */
import { describe, expect, it } from 'vitest';
import { ChatSession } from './chat-session';
import { ConflictError, type ReadResult, type WriteResult } from './adapter';
import { MemoryAdapter, MemoryCloud } from './memory-adapter';
import type { RecordHost, SyncStorage } from './record-host';

let clock = Date.parse('2026-10-21T10:00:00.000Z');
const base = (store: MemoryAdapter) => ({
  store, deviceId: () => 'phone', clock: { now: () => (clock += 1) },
  timers: { set: () => 0, clear: () => {} }, remoteChanged: () => {}, failureCause: () => 'other', report: () => {},
  clearOffFileData: () => {},
});
const cloudHost = (store: MemoryAdapter) => ({
  ...base(store), tier: 'cloud',
  mirror: { adapter: new MemoryAdapter(), pending: { get: () => false, set: () => {}, clear: () => {} }, writesStopped: () => false, wipe: async () => {}, opened: () => {} },
}) as RecordHost;

/** A synchronous device store, as localStorage is on the web. */
class DeviceStore implements SyncStorage {
  files = new Map<string, { body: unknown; version: number }>();
  readSync(name: string): ReadResult {
    const f = this.files.get(name);
    return f ? { body: structuredClone(f.body), version: String(f.version) } : { body: null, version: null };
  }
  writeSync(name: string, body: object, expected: string | null): WriteResult {
    const f = this.files.get(name);
    if ((f ? String(f.version) : null) !== expected) throw new ConflictError('moved');
    const version = (f?.version ?? 0) + 1;
    this.files.set(name, { body: structuredClone(body), version });
    return { version: String(version) };
  }
  revision(name: string) { return this.files.has(name) ? String(this.files.get(name)!.version) : null; }
}
const deviceHost = (sync: DeviceStore, fence: { value: string | null }) => ({
  ...base(new MemoryAdapter()), tier: 'device', sync, clearNamedFiles: () => {}, eraseFence: () => fence.value,
}) as RecordHost;

const exchange = (s: ChatSession, id: string, text = 'hello') =>
  s.recordExchange({ conversationId: id, isNew: true, userText: text, assistantText: 'ok' });

describe('ChatSession on a cloud', () => {
  it('saves an exchange, titles it from the first message, and reads it back', async () => {
    const cloud = new MemoryCloud();
    const s = await ChatSession.open(cloudHost(new MemoryAdapter(cloud)));
    await exchange(s, 'c1', 'my ldl is 3.2');
    const again = await ChatSession.open(cloudHost(new MemoryAdapter(cloud)));
    expect(again.listConversations().map((c) => [c.id, c.title])).toEqual([['c1', 'my ldl is 3.2']]);
    expect(again.getMessages('c1').map((m) => m.role)).toEqual(['user', 'assistant']);
  });

  it('cuts a long first message to an 80-character title, never through an emoji (US-15 AC26b)', async () => {
    const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
    const titles: Array<[string, string]> = [
      ['q'.repeat(90), 'q'.repeat(80)],
      [`${'q'.repeat(79)}\u{1F600} and more`, 'q'.repeat(79)], // the emoji's two units are 80 and 81: dropped
      [`${'q'.repeat(78)}\u{1F600} and more`, `${'q'.repeat(78)}\u{1F600}`], // units 79 and 80: kept whole
    ];
    for (const [i, [text, expected]] of titles.entries()) {
      const cloud = new MemoryCloud();
      await exchange(await ChatSession.open(cloudHost(new MemoryAdapter(cloud))), `c${i}`, text);
      const [title] = (await ChatSession.open(cloudHost(new MemoryAdapter(cloud)))).listConversations().map((c) => c.title);
      expect(title).toBe(expected);
      expect(LONE_SURROGATE.test(title)).toBe(false);
    }
  });

  it('keeps a delete made while an earlier save was in the air (US-11 AC2b)', async () => {
    class SlowFirst extends MemoryAdapter {
      held = true;
      release!: () => void;
      gate = new Promise<void>((r) => { this.release = r; });
      async write(name: string, body: object, expected: string | null) {
        const result = await super.write(name, body, expected);
        if (this.held) { this.held = false; await this.gate; }
        return result;
      }
    }
    const store = new SlowFirst();
    const s = await ChatSession.open(cloudHost(store));
    const first = exchange(s, 'c1');
    await new Promise((r) => setTimeout(r, 0));
    // This session's saves run one at a time, so these wait behind the held one.
    const second = exchange(s, 'c2');
    const deleting = s.deleteConversation('c1');
    expect(s.listConversations().map((c) => c.id)).toEqual(['c2']);
    store.release();
    await Promise.all([first, second, deleting]);
    expect(s.listConversations().map((c) => c.id)).toEqual(['c2']);
  });

  it('eraseAll tombstones every conversation, titles and messages blanked (US-11 AC2)', async () => {
    const cloud = new MemoryCloud();
    const s = await ChatSession.open(cloudHost(new MemoryAdapter(cloud)));
    await exchange(s, 'c1', 'private words');
    await s.eraseAll();
    const file = JSON.parse(cloud.files.get('chat-history.json')!.json) as { conversations: Array<{ id: string }> };
    // Beside the erase marker (chat-erase-marker.test.ts).
    expect(file.conversations.filter((c) => !c.id.startsWith('erase:'))).toEqual([expect.objectContaining({ id: 'c1', deleted: true, title: '', messages: [] })]);
  });

  describe('US-11 AC2e: eraseAll erases what is stored, not only what this page loaded', () => {
    /** The stored file's conversations, as a fresh device would read it, less the erase marker (chat-erase-marker.test.ts). */
    const storedOf = (cloud: MemoryCloud) => {
      const file = JSON.parse(cloud.files.get('chat-history.json')!.json) as { conversations: Array<{ id: string; deleted?: boolean; title: string; messages: unknown[] }> };
      return { conversations: file.conversations.filter((c) => !c.id.startsWith('erase:')) };
    };
    /** A cloud whose reads fail while `down`. */
    class ReadFails extends MemoryAdapter {
      down = false;
      async read(name: string, signal?: AbortSignal) {
        if (this.down) throw new Error('cloud down');
        return super.read(name, signal);
      }
    }

    it('tombstones a conversation another device saved after this page opened with nothing', async () => {
      const cloud = new MemoryCloud();
      const page = await ChatSession.open(cloudHost(new MemoryAdapter(cloud))); // opened before any chat
      await exchange(await ChatSession.open(cloudHost(new MemoryAdapter(cloud))), 'other', 'words from the laptop');
      await page.eraseAll();
      expect(storedOf(cloud).conversations).toEqual([expect.objectContaining({ id: 'other', deleted: true, title: '', messages: [] })]);
      expect(cloud.files.get('chat-history.json')!.json).not.toMatch(/laptop/);
      expect(page.listConversations()).toEqual([]);
    });

    it('tombstones the other device\'s conversation as well as this page\'s own', async () => {
      const cloud = new MemoryCloud();
      const page = await ChatSession.open(cloudHost(new MemoryAdapter(cloud)));
      await exchange(page, 'mine', 'words from the phone');
      await exchange(await ChatSession.open(cloudHost(new MemoryAdapter(cloud))), 'other', 'words from the laptop');
      await page.eraseAll();
      const stored = storedOf(cloud).conversations;
      expect(stored.map((c) => c.id).sort()).toEqual(['mine', 'other']);
      expect(stored.every((c) => c.deleted === true && c.title === '' && c.messages.length === 0)).toBe(true);
      expect((await ChatSession.open(cloudHost(new MemoryAdapter(cloud)))).listConversations()).toEqual([]);
    });

    it('fails, never reports done, when the stored file cannot be read', async () => {
      const store = new ReadFails();
      const page = await ChatSession.open(cloudHost(store)); // opened with nothing loaded
      store.down = true;
      await expect(page.eraseAll()).rejects.toThrow('cloud down');
    });

    it('a failed read still leaves this page\'s own tombstones for the next chat save', async () => {
      const cloud = new MemoryCloud();
      const store = new ReadFails(cloud);
      const page = await ChatSession.open(cloudHost(store));
      await exchange(page, 'mine', 'words from the phone');
      store.down = true;
      await expect(page.eraseAll()).rejects.toThrow('cloud down');
      store.down = false;
      await exchange(page, 'next', 'a new question');
      expect(storedOf(cloud).conversations.find((c) => c.id === 'mine')).toMatchObject({ deleted: true, title: '', messages: [] });
    });

    it('after an erase that could not reach the cloud, conversations may still be held until an erase lands', async () => {
      const cloud = new MemoryCloud();
      const store = new ReadFails(cloud);
      const page = await ChatSession.open(cloudHost(store));
      expect(page.mayHoldConversations()).toBe(false);
      await exchange(page, 'mine', 'words from the phone');
      store.down = true;
      await expect(page.eraseAll()).rejects.toThrow('cloud down');
      expect(page.listConversations()).toEqual([]);
      expect(page.mayHoldConversations()).toBe(true);
      store.down = false;
      await page.eraseAll();
      expect(page.mayHoldConversations()).toBe(false);
    });

    it('erases this page\'s own conversation whose save is still in the air when the erase reads', async () => {
      /** Holds the first write on the wire: its body is sent as it was when the write began. */
      class HoldFirstWrite extends MemoryAdapter {
        held = true;
        release!: () => void;
        gate = new Promise<void>((r) => { this.release = r; });
        async write(name: string, body: object, expected: string | null) {
          const sent = structuredClone(body);
          if (this.held) { this.held = false; await this.gate; }
          return super.write(name, sent, expected);
        }
      }
      const cloud = new MemoryCloud();
      const store = new HoldFirstWrite(cloud);
      const page = await ChatSession.open(cloudHost(store));
      const saving = exchange(page, 'mine', 'words still on their way');
      await new Promise((r) => setTimeout(r, 0)); // its write is held: the stored file has nothing yet
      const erasing = page.eraseAll(); // reads now; its own write waits for the held save
      await new Promise((r) => setTimeout(r, 0));
      store.release();
      await saving;
      await erasing;
      expect(storedOf(cloud).conversations).toEqual([expect.objectContaining({ id: 'mine', deleted: true, title: '', messages: [] })]);
      expect(cloud.files.get('chat-history.json')!.json).not.toMatch(/on their way/);
    });

    it('erases two conversations this page saved while the erase read was held', async () => {
      // Brad's review (2026-11-04): each save replaces the working copy, so an
      // erase that merged the copy it held before its read missed the second
      // conversation, and its own save then wrote that one back live.
      /** The next armed read is answered with what the file held when it was asked. */
      class HoldNextRead extends MemoryAdapter {
        armed = false;
        release!: () => void;
        async read(name: string, signal?: AbortSignal) {
          if (!this.armed) return super.read(name, signal);
          this.armed = false;
          const answer = await super.read(name, signal);
          await new Promise<void>((r) => { this.release = r; });
          return answer;
        }
      }
      const cloud = new MemoryCloud();
      const store = new HoldNextRead(cloud);
      const page = await ChatSession.open(cloudHost(store));
      store.armed = true;
      const erasing = page.eraseAll(); // its read is held, answering with nothing stored
      await exchange(page, 'x', 'first words after the erase began');
      await exchange(page, 'y', 'second words after the erase began');
      store.release();
      await erasing;
      expect(storedOf(cloud).conversations.map((c) => [c.id, c.deleted]).sort()).toEqual([['x', true], ['y', true]]);
      expect(cloud.files.get('chat-history.json')!.json).not.toMatch(/after the erase began/);
      expect(page.listConversations()).toEqual([]);
    });

    it('writes only the erase marker when nothing is stored anywhere', async () => {
      const cloud = new MemoryCloud();
      const page = await ChatSession.open(cloudHost(new MemoryAdapter(cloud)));
      await page.eraseAll();
      const file = JSON.parse(cloud.files.get('chat-history.json')!.json) as { conversations: Array<{ id: string; deleted?: boolean }> };
      expect(file.conversations).toEqual([expect.objectContaining({ id: expect.stringMatching(/^erase:/), deleted: true })]);
    });
  });
});

describe('ChatSession on the device tier', () => {
  it('drops its pre-erase copy when the erase fence moves, and never writes those conversations back (US-11 AC3b)', async () => {
    const sync = new DeviceStore();
    const fence = { value: 'g1' };
    const stale = await ChatSession.open(deviceHost(sync, fence));
    await exchange(stale, 'old', 'before the erase');
    // The erase: the named files go and the fence moves.
    sync.files.clear();
    fence.value = 'g2';
    expect(stale.listConversations()).toEqual([]);
    await exchange(stale, 'old', 'late answer'); // an answer for an erased conversation
    await exchange(stale, 'fresh', 'after the erase');
    expect(stale.listConversations().map((c) => c.id)).toEqual(['fresh']);
    expect((sync.readSync('chat-history.json').body as { conversations: Array<{ id: string }> }).conversations.map((c) => c.id)).toEqual(['fresh']);
  });

  it('merges with what another page wrote, synchronously', async () => {
    const sync = new DeviceStore();
    const fence = { value: null };
    const a = await ChatSession.open(deviceHost(sync, fence));
    const b = await ChatSession.open(deviceHost(sync, fence));
    await exchange(a, 'a1');
    await exchange(b, 'b1');
    const c = await ChatSession.open(deviceHost(sync, fence));
    expect(c.listConversations().map((x) => x.id).sort()).toEqual(['a1', 'b1']);
  });
});

describe('US-11 AC2f: deleting a conversation again after a failed save writes the tombstone', () => {
  type Stored = { conversations: Array<{ id: string; deleted?: boolean; title: string; messages: unknown[] }> };

  it('cloud: the retry writes, and a fresh open no longer shows the conversation', async () => {
    class FailsOnce extends MemoryAdapter {
      failNext = false;
      writes = 0;
      async write(name: string, body: object, expected: string | null, signal?: AbortSignal) {
        if (this.failNext) { this.failNext = false; throw new Error('network down'); }
        this.writes++;
        return super.write(name, body, expected, signal);
      }
    }
    const store = new FailsOnce();
    const s = await ChatSession.open(cloudHost(store));
    await exchange(s, 'c1', 'private words');
    await exchange(s, 'c2');
    store.failNext = true;
    await expect(s.deleteConversation('c1')).rejects.toThrow('network down');
    const writesBefore = store.writes;
    await s.deleteConversation('c1'); // the user presses Delete again
    expect(store.writes).toBe(writesBefore + 1);
    const stored = (await store.read('chat-history.json')).body as Stored;
    expect(stored.conversations.find((c) => c.id === 'c1')).toEqual(expect.objectContaining({ deleted: true, title: '', messages: [] }));
    expect((await ChatSession.open(cloudHost(store))).listConversations().map((c) => c.id)).toEqual(['c2']);
  });

  it('device tier: the retry writes the tombstone to the device store', async () => {
    class FullOnce extends DeviceStore {
      failNext = false;
      writeSync(name: string, body: object, expected: string | null) {
        if (this.failNext) { this.failNext = false; throw new Error('quota exceeded'); }
        return super.writeSync(name, body, expected);
      }
    }
    const sync = new FullOnce();
    const fence = { value: null };
    const s = await ChatSession.open(deviceHost(sync, fence));
    await exchange(s, 'c1', 'private words');
    sync.failNext = true;
    await expect(s.deleteConversation('c1')).rejects.toThrow('quota exceeded');
    await s.deleteConversation('c1');
    const stored = sync.readSync('chat-history.json').body as Stored;
    expect(stored.conversations).toEqual([expect.objectContaining({ id: 'c1', deleted: true, title: '', messages: [] })]);
  });

  it('a conversation this copy never held still writes nothing', async () => {
    const store = new MemoryAdapter();
    const s = await ChatSession.open(cloudHost(store));
    await s.deleteConversation('nope');
    expect((await store.read('chat-history.json')).body).toBeNull();
  });
});

describe('US-52 AC6 / US-15 AC7: a saved conversation keeps each question above its answer', () => {
  it('reads question, answer, question, answer after a second exchange', async () => {
    const sync = new DeviceStore();
    const fence = { value: null };
    const s = await ChatSession.open(deviceHost(sync, fence));
    await s.recordExchange({ conversationId: 'c1', isNew: true, userText: 'q1', assistantText: 'a1' });
    await s.recordExchange({ conversationId: 'c1', isNew: false, userText: 'q2', assistantText: 'a2' });
    const again = await ChatSession.open(deviceHost(sync, fence));
    expect(again.getMessages('c1').map((m) => m.content)).toEqual(['q1', 'a1', 'q2', 'a2']);
  });

  it('reads a file saved in the old answer-first order question first, before any new save', async () => {
    const sync = new DeviceStore();
    const at = '2026-10-21T08:00:00.000Z';
    sync.writeSync('chat-history.json', {
      schemaVersion: 1,
      meta: { createdAt: at, updatedAt: at, lastDeviceId: 'd', lamport: 1 },
      conversations: [{ id: 'old', title: 'q1', createdAt: at, updatedAt: at, messages: [
        { id: 'a-1', role: 'assistant', content: 'a1', createdAt: at },
        { id: 'u-1', role: 'user', content: 'q1', createdAt: at },
      ] }],
    }, null);
    const s = await ChatSession.open(deviceHost(sync, { value: null }));
    expect(s.getMessages('old').map((m) => m.content)).toEqual(['q1', 'a1']);
  });
});

describe('US-10 AC10: the 50-conversation cap evicts by the merged copy', () => {
  const seed = async (s: ChatSession) => { for (let i = 0; i < 50; i++) await exchange(s, `c${String(i).padStart(2, '0')}`); };
  const hosts = {
    cloud: () => { const cloud = new MemoryCloud(); return () => cloudHost(new MemoryAdapter(cloud)); },
    device: () => { const store = new DeviceStore(); const fence = { value: null }; return () => deviceHost(store, fence); },
  };

  for (const [tier, shared] of Object.entries(hosts)) {
    it(`${tier}: a conversation another page just continued survives this page's new one`, async () => {
      const host = shared();
      await seed(await ChatSession.open(host()));
      const laptop = await ChatSession.open(host()); // opened, then left open
      const phone = await ChatSession.open(host());
      await phone.recordExchange({ conversationId: 'c00', isNew: false, userText: 'a follow-up', assistantText: 'ok' });
      await exchange(laptop, 'new');
      const ids = (await ChatSession.open(host())).listConversations().map((c) => c.id);
      expect(ids).toHaveLength(50);
      expect(ids).toContain('c00');
      expect(ids).toContain('new');
      expect(ids).not.toContain('c01'); // the oldest by the merged copy goes
      expect(laptop.listConversations().map((c) => c.id)).toEqual(ids);
    });

    it(`${tier}: with no other page, a new conversation past 50 still evicts the oldest`, async () => {
      const host = shared();
      const s = await ChatSession.open(host());
      await seed(s);
      await exchange(s, 'new');
      const ids = (await ChatSession.open(host())).listConversations().map((c) => c.id);
      expect(ids).toHaveLength(50);
      expect(ids).not.toContain('c00');
      expect(s.listConversations().map((c) => c.id)).toEqual(ids);
    });

    it(`${tier}: continuing a conversation in a file already over 50 brings it back to 50`, async () => {
      const host = shared();
      const at = (i: number) => new Date(Date.parse('2026-10-01T00:00:00.000Z') + i * 60_000).toISOString();
      const conversations = Array.from({ length: 51 }, (_, i) => ({
        id: `c${String(i).padStart(2, '0')}`, title: 't', createdAt: at(i), updatedAt: at(i),
        messages: [{ id: `m${i}`, role: 'user', content: 'q', createdAt: at(i) }],
      }));
      const raw = { schemaVersion: 1, meta: { createdAt: at(0), updatedAt: at(50), lastDeviceId: 'old', lamport: 1 }, conversations };
      const h = host(); // a file left over the cap (an older app, or two devices at once)
      if (h.tier === 'device') h.sync.writeSync('chat-history.json', raw, null);
      else await h.store.write('chat-history.json', raw, null);
      const s = await ChatSession.open(host());
      expect(s.listConversations()).toHaveLength(51);
      await s.recordExchange({ conversationId: 'c10', isNew: false, userText: 'a follow-up', assistantText: 'ok' });
      const ids = (await ChatSession.open(host())).listConversations().map((c) => c.id);
      expect(ids).toHaveLength(50);
      expect(ids[0]).toBe('c10');
      expect(ids).not.toContain('c00');
    });
  }
});

describe('US-10 AC10: conversations saved in the same millisecond keep their file order', () => {
  it('lists equal updatedAt in file order, and the cap evicts the later of them first', async () => {
    const at = (i: number) => new Date(Date.parse('2026-10-01T00:00:00.000Z') + i * 60_000).toISOString();
    // c00..c49 at distinct times; t1 and t2 tie with each other at the oldest time.
    const row = (id: string, t: number) => ({ id, title: 't', createdAt: at(t), updatedAt: at(t), messages: [{ id: `m-${id}`, role: 'user', content: 'q', createdAt: at(t) }] });
    const conversations = [row('t1', 0), row('t2', 0), ...Array.from({ length: 49 }, (_, i) => row(`c${String(i + 1).padStart(2, '0')}`, i + 1))];
    const store = new DeviceStore();
    store.writeSync('chat-history.json', { schemaVersion: 1, meta: { createdAt: at(0), updatedAt: at(49), lastDeviceId: 'old', lamport: 1 }, conversations }, null);
    const host = () => deviceHost(store, { value: null });
    const s = await ChatSession.open(host());
    expect(s.listConversations().slice(-2).map((c) => c.id)).toEqual(['t1', 't2']);
    await s.recordExchange({ conversationId: 'c49', isNew: false, userText: 'again', assistantText: 'ok' });
    const ids = (await ChatSession.open(host())).listConversations().map((c) => c.id);
    expect(ids).toHaveLength(50);
    expect(ids.at(-1)).toBe('t1');
    expect(ids).not.toContain('t2');
  });
});

describe('US-11 AC2d: a chat delete is reported only once the stored file holds it', () => {
  /** Drive's gap: no conditional write, so a second writer that read before
   *  our upload can land right after it. The first armed write is followed by
   *  that writer's copy, taken before the delete, with the higher clock. */
  class OverwrittenOnce extends MemoryAdapter {
    stale: object | null = null;
    always = false;
    reads = 0;
    async read(name: string, signal?: AbortSignal) { this.reads++; return super.read(name, signal); }
    async write(name: string, body: object, expected: string | null, signal?: AbortSignal) {
      const result = await super.write(name, body, expected, signal);
      if (!this.stale) return result;
      const stale = this.stale;
      if (!this.always) this.stale = null;
      return super.write(name, stale, result.version);
    }
  }
  async function twoLive() {
    const store = new OverwrittenOnce();
    const s = await ChatSession.open(cloudHost(store));
    await exchange(s, 'c1', 'first question');
    await exchange(s, 'c2', 'second question');
    const before = (await store.read('chat-history.json')).body as { meta: { lamport: number } };
    store.stale = { ...before, meta: { ...before.meta, lamport: before.meta.lamport + 10 } };
    return { store, s };
  }

  it('eraseAll writes its tombstones again when another writer replaced them', async () => {
    const { store, s } = await twoLive();
    await s.eraseAll();
    expect((await ChatSession.open(cloudHost(store))).listConversations()).toEqual([]);
  });

  it('deleteConversation writes its tombstone again when another writer replaced it', async () => {
    const { store, s } = await twoLive();
    await s.deleteConversation('c1');
    expect((await ChatSession.open(cloudHost(store))).listConversations().map((c) => c.id)).toEqual(['c2']);
  });

  it('eraseAll writes its tombstone again when the writer that replaced it never held the conversation', async () => {
    // Brad's five steps (review 2026-10-31): B reads before X exists, A makes
    // X and erases, B's copy lands with no X at all, and C, which still holds
    // X live, saves later. A missing tombstone must count as lost.
    const store = new OverwrittenOnce();
    const a = await ChatSession.open(cloudHost(store));
    await exchange(a, 'c1');
    await a.deleteConversation('c1'); // B's copy holds nothing live, so only X can be lost
    const b = (await store.read('chat-history.json')).body as { meta: { lamport: number } }; // 1. B reads
    await exchange(a, 'x'); // 2. A creates X...
    const c = await ChatSession.open(cloudHost(store)); // C holds X live
    store.stale = { ...b, meta: { ...b.meta, lamport: b.meta.lamport + 10 } }; // 3. B lands after A's write
    await a.eraseAll(); // 2. ...then erases; 4. the re-read has no X
    const stored = (await store.read('chat-history.json')).body as { conversations: { id: string; deleted?: boolean }[] };
    expect(stored.conversations.find((conv) => conv.id === 'x')?.deleted).toBe(true);
    await exchange(c, 'later'); // 5. C saves
    expect((await ChatSession.open(cloudHost(store))).listConversations().map((conv) => conv.id)).toEqual(['later']);
  });

  // Codex review (2026-11-02): each retry merged the original copy again, so
  // a tombstone the first read brought in from another device was dropped
  // once a stale writer replaced the file, and the retry reported done.
  it('a retried delete keeps the tombstone another device wrote, which the first read brought in', async () => {
    const store = new OverwrittenOnce();
    const a = await ChatSession.open(cloudHost(store));
    await exchange(a, 'c1');
    await exchange(a, 'c2');
    const b = (await store.read('chat-history.json')).body as { meta: { lamport: number } }; // B: c1, c2 live
    await (await ChatSession.open(cloudHost(store))).deleteConversation('c2'); // D deletes c2; A never saw it
    store.stale = { ...b, meta: { ...b.meta, lamport: b.meta.lamport + 10 } };
    await a.deleteConversation('c1');
    expect((await ChatSession.open(cloudHost(store))).listConversations()).toEqual([]);
  });

  it('a retried erase keeps the tombstone of a conversation another device made and deleted', async () => {
    const store = new OverwrittenOnce();
    const a = await ChatSession.open(cloudHost(store));
    await exchange(a, 'c1');
    const d = await ChatSession.open(cloudHost(store));
    await exchange(d, 'y'); // A's copy never holds y
    const b = (await store.read('chat-history.json')).body as { meta: { lamport: number } }; // B: c1, y live
    await d.deleteConversation('y');
    store.stale = { ...b, meta: { ...b.meta, lamport: b.meta.lamport + 10 } };
    await a.eraseAll(); // resolving is reporting the erase done
    expect((await ChatSession.open(cloudHost(store))).listConversations()).toEqual([]);
  });

  // Review 2026-11-02: the carry is cumulative. The stale copy lands after
  // attempts 1 and 2, so attempt 3 must still hold what attempt 1 read.
  it('a delete replaced twice still keeps the tombstone its first read brought in', async () => {
    class OverwrittenTwice extends OverwrittenOnce {
      n = 0;
      async write(name: string, body: object, expected: string | null, signal?: AbortSignal) {
        const r = await super.write(name, body, expected, signal);
        if (++this.n >= 2) { this.stale = null; this.always = false; }
        return r;
      }
    }
    const store = new OverwrittenTwice();
    const a = await ChatSession.open(cloudHost(store));
    await exchange(a, 'c1');
    await exchange(a, 'c2');
    const b = (await store.read('chat-history.json')).body as { meta: { lamport: number } };
    await (await ChatSession.open(cloudHost(store))).deleteConversation('c2');
    store.n = 0; store.always = true;
    store.stale = { ...b, meta: { ...b.meta, lamport: b.meta.lamport + 10 } };
    await a.deleteConversation('c1');
    expect(store.n).toBe(3);
    expect((await ChatSession.open(cloudHost(store))).listConversations()).toEqual([]);
    expect(a.listConversations()).toEqual([]);
  });

  it('eraseAll fails, never reports success, when every write is replaced', async () => {
    const { store, s } = await twoLive();
    store.always = true;
    await expect(s.eraseAll()).rejects.toThrow();
  });

  it('an ordinary exchange still costs one read, no verify re-read', async () => {
    const store = new OverwrittenOnce();
    const s = await ChatSession.open(cloudHost(store));
    store.reads = 0;
    await exchange(s, 'c1');
    expect(store.reads).toBe(1);
  });
});

describe('US-11 AC2e: a chat save already on its way lands before an erase or a delete writes', () => {
  /** Google Drive's write (driveUpdateIfVersion): check the version, then
   *  upload with no condition. An armed write passes its check and holds its
   *  upload; its body goes as it was when the write began. */
  class CheckThenUpload extends MemoryAdapter {
    armed = false;
    release!: () => void;
    async write(name: string, body: object, expected: string | null, signal?: AbortSignal) {
      const sent = structuredClone(body);
      if ((await super.read(name, signal)).version !== expected) throw new ConflictError('moved');
      if (this.armed) {
        this.armed = false;
        await new Promise<void>((r) => { this.release = r; });
      }
      return super.write(name, sent, (await super.read(name, signal)).version, signal);
    }
  }
  const tick = () => new Promise((r) => setTimeout(r, 0));
  async function inFlight() {
    const cloud = new MemoryCloud();
    const store = new CheckThenUpload(cloud);
    const page = await ChatSession.open(cloudHost(store));
    await exchange(page, 'c1', 'first question');
    store.armed = true;
    const saving = exchange(page, 'c2', 'words already on their way');
    await tick(); // c2's write has passed its check and holds its upload
    return { cloud, store, page, saving };
  }
  const liveIn = async (store: MemoryAdapter) => (await ChatSession.open(cloudHost(store))).listConversations().map((c) => c.id);

  it('eraseAll: the held upload cannot put the erased conversations back', async () => {
    const { cloud, store, page, saving } = await inFlight();
    const erasing = page.eraseAll();
    for (let i = 0; i < 5; i++) await tick();
    store.release();
    await Promise.all([saving, erasing]);
    expect(await liveIn(store)).toEqual([]);
    expect(cloud.files.get('chat-history.json')!.json).not.toMatch(/question|on their way/);
  });

  it('deleteConversation: the held upload cannot put the deleted conversation back', async () => {
    const { store, page, saving } = await inFlight();
    const deleting = page.deleteConversation('c1');
    for (let i = 0; i < 5; i++) await tick();
    store.release();
    await Promise.all([saving, deleting]);
    expect(await liveIn(store)).toEqual(['c2']);
  });

  it('eraseAll waits for every save on its way, not only the last one started', async () => {
    const { store, page, saving } = await inFlight();
    const next = exchange(page, 'c3', 'a later question'); // started after the held one
    const erasing = page.eraseAll();
    for (let i = 0; i < 5; i++) await tick();
    store.release();
    await Promise.all([saving, next, erasing]);
    expect(await liveIn(store)).toEqual([]);
  });

  it('a failed save rejects to its own caller, and the next save still runs', async () => {
    class FailsOnce extends MemoryAdapter {
      fail = false;
      async write(name: string, body: object, expected: string | null, signal?: AbortSignal) {
        if (this.fail) { this.fail = false; throw new Error('upload failed'); }
        return super.write(name, body, expected, signal);
      }
    }
    const store = new FailsOnce();
    const page = await ChatSession.open(cloudHost(store));
    store.fail = true;
    await expect(exchange(page, 'c1')).rejects.toThrow('upload failed');
    await exchange(page, 'c2');
    expect((await liveIn(store)).sort()).toEqual(['c1', 'c2']);
  });
});

describe('US-10 AC6a: a chat save retries from its own copy, not from the failed attempt (as before)', () => {
  const live = async (cloud: MemoryCloud) => (await ChatSession.open(cloudHost(new MemoryAdapter(cloud)))).listConversations().map((c) => c.id);

  it('a conversation the cap tombstoned in an attempt whose write conflicted is not carried into the retry', async () => {
    class ConflictOnce extends MemoryAdapter {
      before: (() => Promise<void>) | null = null;
      async write(name: string, body: object, expected: string | null, signal?: AbortSignal) {
        const run = this.before;
        this.before = null;
        if (run) await run();
        return super.write(name, body, expected, signal);
      }
    }
    const cloud = new MemoryCloud();
    const store = new ConflictOnce(cloud);
    const a = await ChatSession.open(cloudHost(store));
    for (let i = 1; i <= 50; i++) await exchange(a, `c${String(i).padStart(2, '0')}`);
    // Between this save's read and its write, another device deletes c02, so the
    // retry has room for c01, which the first attempt's cap tombstoned.
    store.before = async () => { await (await ChatSession.open(cloudHost(new MemoryAdapter(cloud)))).deleteConversation('c02'); };
    await exchange(a, 'c51');
    const ids = await live(cloud);
    expect(ids).toContain('c01');
    expect(ids).not.toContain('c02');
    expect(ids).toHaveLength(50);
  });

  it('a verified delete retries from its own copy and the tombstones, so a live row only the failed attempt read is not written', async () => {
    class OverwrittenOnce extends MemoryAdapter {
      stale: object | null = null;
      async write(name: string, body: object, expected: string | null, signal?: AbortSignal) {
        const result = await super.write(name, body, expected, signal);
        if (!this.stale) return result;
        const stale = this.stale;
        this.stale = null;
        return super.write(name, stale, result.version);
      }
    }
    const cloud = new MemoryCloud();
    const store = new OverwrittenOnce(cloud);
    const a = await ChatSession.open(cloudHost(store));
    await exchange(a, 'c1');
    const before = (await store.read('chat-history.json')).body as { meta: { lamport: number } };
    // Another device adds b1; this page never sees it before its delete.
    await exchange(await ChatSession.open(cloudHost(new MemoryAdapter(cloud))), 'b1');
    // A stale writer that never held b1 lands over the delete's first write.
    store.stale = { ...before, meta: { ...before.meta, lamport: before.meta.lamport + 10 } };
    await a.deleteConversation('c1');
    expect(await live(cloud)).toEqual([]);
  });
});
