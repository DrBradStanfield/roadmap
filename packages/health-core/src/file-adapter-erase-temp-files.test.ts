// US-31 AC8f: a write after an erase clears this record's own older temporary files.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chmodSync, existsSync, futimesSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROADMAP_FILE_NAME } from './adapter';
import { FileAdapter } from './file-adapter';
import { createEmptyFile } from './roadmap-file';

/** Paths that cannot be removed, as a file held open on Windows. */
const stuck = vi.hoisted(() => new Set<string>());
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>();
  return { ...fs, rmSync: (path: string, options?: object) => {
    if (stuck.has(path)) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
    fs.rmSync(path, options);
  } };
});

const HEX = '0123456789abcdef';
let dir: string;
const record = (epoch?: number) => {
  const file = createEmptyFile({ deviceId: 'us31_temp', now: '2026-09-01T09:00:00Z' });
  return { ...file, meta: { ...file.meta, ...(epoch === undefined ? {} : { eraseEpoch: epoch }) } };
};
/** A file beside the record, last written `ageMs` ago. */
const beside = (name: string, text: string, ageMs = 60_000) => {
  const path = join(dir, name);
  writeFileSync(path, text);
  const at = new Date(Date.now() - ageMs);
  utimesSync(path, at, at);
  return path;
};
const temp = (hex = HEX) => `${ROADMAP_FILE_NAME}.tmp-${hex}`;
async function save(epoch: number) {
  const adapter = new FileAdapter(join(dir, ROADMAP_FILE_NAME));
  const { version } = await adapter.read(ROADMAP_FILE_NAME);
  return adapter.write(ROADMAP_FILE_NAME, record(epoch), version);
}

beforeEach(() => {
  stuck.clear();
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'erase-temp-')));
  writeFileSync(join(dir, ROADMAP_FILE_NAME), JSON.stringify(record(0)));
});
afterEach(() => { chmodSync(dir, 0o700); rmSync(dir, { recursive: true, force: true }); });

describe('US-31 AC8f: temporary files and the erase', () => {
  it.each([
    ['a whole record', JSON.stringify(record(0))],
    ['a record with no erase counter', JSON.stringify(record())],
    ['a part-written record', JSON.stringify(record(0)).slice(0, 80)],
  ])('the erase removes an older temporary file holding %s', async (_what, text) => {
    const old = beside(temp(), text);
    expect(await save(1)).not.toHaveProperty('warning');
    expect(existsSync(old)).toBe(false);
  });

  it('the next save removes one the erase itself did not reach', async () => {
    await save(1);
    const old = beside(temp(), JSON.stringify(record(0)));
    await save(1);
    expect(existsSync(old)).toBe(false);
  });

  it('leaves a folder at a temporary name, and the save has no warning', async () => {
    const folder = join(dir, temp());
    mkdirSync(folder);
    utimesSync(folder, new Date('2026-08-01T09:00:00Z'), new Date('2026-08-01T09:00:00Z'));
    expect(await save(1)).not.toHaveProperty('warning');
    expect(existsSync(folder)).toBe(true);
  });

  it('keeps a temporary file written since this save took its lock', async () => {
    const live = beside(temp(), JSON.stringify(record(0)), -60_000);
    await save(1);
    expect(existsSync(live)).toBe(true);
  });

  it('keeps one last written at the very time of the lock', async () => {
    const same = beside(temp(), JSON.stringify(record(0)));
    const adapter = new FileAdapter(join(dir, ROADMAP_FILE_NAME));
    const inner = adapter as unknown as { pruneErased(body: object, lock: number): void };
    const prune = inner.pruneErased.bind(adapter);
    const at = new Date('2026-09-01T10:00:00Z');
    inner.pruneErased = (body, lock) => { futimesSync(lock, at, at); utimesSync(same, at, at); prune(body, lock); };
    const { version } = await adapter.read(ROADMAP_FILE_NAME);
    await adapter.write(ROADMAP_FILE_NAME, record(1), version);
    expect(existsSync(same)).toBe(true);
  });

  it.each(['0', 'f'])('one that cannot be removed (%s...) keeps no other: the save lands with the warning, and the next save removes it', async (first) => {
    const names = ['0', '7', 'f'].map((digit) => temp(digit.repeat(16)));
    const old = [...names, `${ROADMAP_FILE_NAME}.bak-2026-08-01T09-00-00.000Z`].map((name) => beside(name, JSON.stringify(record(0))));
    const held = join(dir, temp(first.repeat(16)));
    stuck.add(held);
    expect((await save(1)).warning).toContain('Copies from before the erase are still on disk; the next save removes them.');
    expect(JSON.parse(readFileSync(join(dir, ROADMAP_FILE_NAME), 'utf8')).meta.eraseEpoch).toBe(1);
    expect(old.filter((path) => existsSync(path))).toEqual([held]);
    stuck.clear();
    expect(await save(1)).not.toHaveProperty('warning');
    expect(existsSync(held)).toBe(false);
  });

  it('keeps the files of another record whose name is as long as ours', async () => {
    const other = `${'x'.repeat(ROADMAP_FILE_NAME.length - 5)}.json`;
    const kept = [`${other}.tmp-${HEX}`, `${other}.bak-2026-08-01T09-00-00.000Z`].map((name) => beside(name, JSON.stringify(record(0))));
    await save(1);
    expect(kept.filter((path) => !existsSync(path))).toEqual([]);
  });

  it('keeps one at the erase counter, and every one while the record was never erased', async () => {
    const same = beside(temp(), JSON.stringify(record(1)));
    await save(1);
    expect(existsSync(same)).toBe(true);
    writeFileSync(join(dir, ROADMAP_FILE_NAME), JSON.stringify(record(0)));
    const old = beside(temp('f'.repeat(16)), JSON.stringify(record(0)));
    await save(0);
    expect(existsSync(old)).toBe(true);
  });

  it("keeps another record's temporary files and names the adapter does not make", async () => {
    const kept = [`other.json.tmp-${HEX}`, `my-${temp()}`, `${temp()}.txt`, temp('notes'), temp(HEX.toUpperCase())]
      .map((name) => beside(name, JSON.stringify(record(0))));
    await save(1);
    expect(kept.filter((path) => !existsSync(path))).toEqual([]);
  });
});
