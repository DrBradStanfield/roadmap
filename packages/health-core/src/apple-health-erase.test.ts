import { describe, expect, it, vi } from 'vitest';
import { appleHealthSpec, emptied, turnOn, writeDays } from './apple-health-file';
import { eraseAppleHealth } from './apple-health-erase';
import { StorageError } from './adapter';
import { MemoryAdapter } from './memory-adapter';

const name = appleHealthSpec.fileName;
const now = '2026-12-23T00:00:00Z';
const record = JSON.stringify([1, now]);
const old = '[1,"2026-12-22T00:00:00Z"]';
const later = '[2,null]';
const saved = (id: string) => writeDays(turnOn(emptied(id), 'A', id), 'A', { days: { '2026-12-22': { steps: 42 } } }, now)!;

describe('US-81 AC6 Apple Health erase', () => {
  it.each([null, emptied(record), saved(record), saved(later)])('leaves absent, current and newer files alone %#', async body => {
    const store = new MemoryAdapter();
    if (body) await store.write(name, body, null);
    const write = vi.spyOn(store, 'write');
    expect(await eraseAppleHealth(store, record)).toBe('erased');
    expect(write).not.toHaveBeenCalled();
    expect((await store.read(name)).body).toEqual(body);
  });

  it('empties an earlier erase at the same count and verifies it', async () => {
    const store = new MemoryAdapter();
    await store.write(name, saved(old), null);
    const read = vi.spyOn(store, 'read');
    expect(await eraseAppleHealth(store, record)).toBe('erased');
    expect(read).toHaveBeenCalledTimes(2);
    expect((await store.read(name)).body).toEqual(emptied(record));
  });

  it('rechecks a competing write before retrying', async () => {
    const store = new MemoryAdapter();
    const other = new MemoryAdapter(store.cloud);
    await store.write(name, saved(old), null);
    const write = vi.spyOn(store, 'write').mockImplementationOnce(async (key, body, version) => {
      await other.write(key, saved(record), version);
      return other.write(key, body, version);
    });
    expect(await eraseAppleHealth(store, record)).toBe('erased');
    expect(write).toHaveBeenCalledTimes(1);
    expect((await other.read(name)).body).toEqual(saved(record));
  });

  it('retries when verification sees stale days again', async () => {
    const store = new MemoryAdapter();
    const other = new MemoryAdapter(store.cloud);
    await store.write(name, saved(old), null);
    vi.spyOn(store, 'write').mockImplementationOnce(async (key, body, version) => {
      const result = await other.write(key, body, version);
      await other.write(key, saved(old), result.version);
      return result;
    });
    expect(await eraseAppleHealth(store, record)).toBe('erased');
    expect((await store.read(name)).body).toEqual(emptied(record));
  });

  it('reports a failed write', async () => {
    const store = new MemoryAdapter();
    await store.write(name, saved(old), null);
    vi.spyOn(store, 'write').mockRejectedValue(new Error('offline'));
    expect(await eraseAppleHealth(store, record)).toBe('unreached');
    expect((await store.read(name)).body).toEqual(saved(old));
  });

  it('reports a newer schema without writing', async () => {
    const store = new MemoryAdapter();
    await store.write(name, { schemaVersion: 2 }, null);
    const write = vi.spyOn(store, 'write');
    expect(await eraseAppleHealth(store, record)).toBe('unread');
    expect(write).not.toHaveBeenCalled();
  });

  it('calls a file that is not JSON unread, since trying again cannot help', async () => {
    const store = new MemoryAdapter();
    vi.spyOn(store, 'read').mockRejectedValue(new StorageError('not valid JSON', undefined, new SyntaxError(), undefined, undefined, 'no-answer'));
    expect(await eraseAppleHealth(store, record)).toBe('unread');
  });
});
