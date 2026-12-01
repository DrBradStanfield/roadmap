/**
 * US-31 AC8d: the backup trim keeps the copy this write made when the clock
 * is behind the backups already on disk.
 *
 * Backups are named by the clock. If it went back (a reset machine, a clock
 * corrected after running ahead), older copies carry later names than the one
 * a write makes now. Every copy on disk was made before this write, so a name
 * later than this write's own sorts as older.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROADMAP_FILE_NAME } from './adapter';
import { BACKUPS_KEPT, FileAdapter } from './file-adapter';
import { createEmptyFile } from './roadmap-file';

const CTX = { deviceId: 'us31_clock_behind', now: '2026-09-01T09:00:00Z' };
const dirs: string[] = [];

/** The time a backup name carries, as the clock that named it read. */
const timeOf = (stamp: string) => new Date(stamp.replace(/T(\d\d)[-:](\d\d)[-:]/, 'T$1:$2:').replace(/Z-\d+$/, 'Z'));

/**
 * A record, and beside it one adapter-shaped backup per stamp given. Each
 * file's modified time is the time in its name, as the clock that made it
 * would have set it.
 */
function scratch(stamps: string[], record = ROADMAP_FILE_NAME): { dir: string; path: string } {
  const dir = mkdtempSync(join(tmpdir(), 'file-adapter-clock-'));
  dirs.push(dir);
  const path = join(dir, record);
  writeFileSync(path, JSON.stringify(createEmptyFile(CTX)));
  for (const stamp of stamps) {
    const file = join(dir, `${record}.bak-${stamp}`);
    writeFileSync(file, JSON.stringify(createEmptyFile(CTX)));
    utimesSync(file, timeOf(stamp), timeOf(stamp));
  }
  return { dir, path };
}

/** Read, then write back with the clock at `at`; returns what the write reported. */
async function rewriteAt(adapter: FileAdapter, at: string, count: number) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(at));
  try {
    const { version } = await adapter.read(ROADMAP_FILE_NAME);
    return await adapter.write(ROADMAP_FILE_NAME, { ...createEmptyFile(CTX), count }, version);
  } finally {
    vi.useRealTimers();
  }
}

/** The backups left beside the record, as their stamps, in name order. */
const kept = (dir: string, record = ROADMAP_FILE_NAME) =>
  readdirSync(dir)
    .filter((n) => n.startsWith(`${record}.bak-`))
    .map((n) => n.slice(`${record}.bak-`.length))
    .sort();

afterEach(() => {
  vi.useRealTimers();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('US-31 AC8d: the trim keeps the copy a write made when the clock is behind older backups', () => {
  it.each([
    ['dash', ['2030-01-01T00-00-00.000Z', '2030-01-01T00-00-01.000Z', '2030-01-01T00-00-02.000Z']],
    ['colon', ['2030-01-01T00:00:00.000Z', '2030-01-01T00:00:01.000Z', '2030-01-01T00:00:02.000Z']],
  ])('three backups named later than the clock (%s names): the named copy is kept, the oldest name goes', async (_form, later) => {
    const { dir, path } = scratch(later);
    const adapter = new FileAdapter(path);
    const result = await rewriteAt(adapter, '2026-11-30T12:00:00.000Z', 1);

    expect(result.warning).toBeUndefined();
    expect(adapter.lastBackup).toBe(`${ROADMAP_FILE_NAME}.bak-2026-11-30T12-00-00.000Z`);
    expect(existsSync(join(dir, adapter.lastBackup))).toBe(true);
    expect(kept(dir)).toEqual(['2026-11-30T12-00-00.000Z', later[1], later[2]]);
  });

  // The record's own name may hold a colon on macOS and Linux. The trim folds
  // colons in every name it reads, so it must fold them in this write's too.
  it('a record whose own name holds a colon, three backups named later than the clock: the named copy is kept', async () => {
    const record = 'health:roadmap.json';
    const later = ['2030-01-01T00-00-00.000Z', '2030-01-01T00-00-01.000Z', '2030-01-01T00-00-02.000Z'];
    const { dir, path } = scratch(later, record);
    const adapter = new FileAdapter(path);
    await rewriteAt(adapter, '2026-11-30T12:00:00.000Z', 1);

    expect(adapter.lastBackup).toBe(`${record}.bak-2026-11-30T12-00-00.000Z`);
    expect(existsSync(join(dir, adapter.lastBackup))).toBe(true);
    expect(kept(dir, record)).toEqual(['2026-11-30T12-00-00.000Z', later[1], later[2]]);
  });

  it('a clock reset to 2000: the next writes keep their own copies and rotate the later names out', async () => {
    const later = ['2026-11-30T12-00-00.000Z', '2026-11-30T12-00-01.000Z', '2026-11-30T12-00-02.000Z'];
    const { dir, path } = scratch(later);
    const adapter = new FileAdapter(path);
    const named: string[] = [];
    for (let n = 1; n <= BACKUPS_KEPT; n++) {
      await rewriteAt(adapter, `2000-01-01T00:00:0${n}.000Z`, n);
      named.push(adapter.lastBackup);
      // Every copy this run has named so far is still there.
      expect(named.filter((name) => !existsSync(join(dir, name)))).toEqual([]);
    }

    expect(kept(dir)).toEqual(['2000-01-01T00-00-01.000Z', '2000-01-01T00-00-02.000Z', '2000-01-01T00-00-03.000Z']);
    // The newest copy is the record one write ago.
    expect(JSON.parse(readFileSync(join(dir, adapter.lastBackup), 'utf8')).count).toBe(2);
  });

  // A fast-check counterexample, verbatim: two colon names, then a write with
  // the clock in 2099 and the next with it back in 2000.
  it('a write with the clock in 2099, then one in 2000: both copies are kept', async () => {
    const { dir, path } = scratch(['2000-01-01T00:00:00.039Z', '2009-07-27T05:13:52.249Z']);
    const adapter = new FileAdapter(path);
    await rewriteAt(adapter, '2099-12-31T23:59:59.990Z', 1);
    const ahead = adapter.lastBackup;
    await rewriteAt(adapter, '2000-01-01T00:00:00.019Z', 2);

    expect([ahead, adapter.lastBackup].filter((name) => !existsSync(join(dir, name)))).toEqual([]);
    expect(kept(dir)).toEqual(['2000-01-01T00-00-00.019Z', '2009-07-27T05:13:52.249Z', '2099-12-31T23-59-59.990Z']);
  });

  // The fast-check counterexample, verbatim: 14 copies already made in this
  // millisecond, so this write's copy is `-15`, and `-15` sorts before `-2`.
  it('fourteen backups from the same millisecond: the -15 copy this write made is kept', async () => {
    const base = '2074-03-19T00-34-38.943Z';
    const same = [base, ...Array.from({ length: 13 }, (_, i) => `${base}-${i + 2}`)];
    const { dir, path } = scratch(same);
    const adapter = new FileAdapter(path);
    await rewriteAt(adapter, '2074-03-19T00:34:38.943Z', 1);

    expect(adapter.lastBackup).toBe(`${ROADMAP_FILE_NAME}.bak-${base}-15`);
    expect(existsSync(join(dir, adapter.lastBackup))).toBe(true);
    expect(kept(dir)).toEqual([`${base}-13`, `${base}-14`, `${base}-15`]);
  });

  it('control: a clock ahead of every backup keeps the newest three names, as before', async () => {
    const earlier = ['2026-01-01T00-00-00.000Z', '2026-01-01T00:00:01.000Z', '2026-01-01T00-00-02.000Z'];
    const { dir, path } = scratch(earlier);
    const adapter = new FileAdapter(path);
    await rewriteAt(adapter, '2026-11-30T12:00:00.000Z', 1);

    expect(kept(dir)).toEqual(['2026-01-01T00-00-02.000Z', '2026-01-01T00:00:01.000Z', '2026-11-30T12-00-00.000Z']);
  });

  // A colon name from before the colon-free rule, earlier than the clock in
  // the same hour: it is placed by its time, not by the colon.
  it('control: a colon name earlier than the clock in the same hour keeps its place by time', async () => {
    const earlier = ['2026-11-30T11-00-00.000Z', '2026-11-30T11-30-00.000Z', '2026-11-30T12:00:00.100Z'];
    const { dir, path } = scratch(earlier);
    const adapter = new FileAdapter(path);
    await rewriteAt(adapter, '2026-11-30T12:00:00.500Z', 1);

    expect(kept(dir)).toEqual(['2026-11-30T11-30-00.000Z', '2026-11-30T12-00-00.500Z', '2026-11-30T12:00:00.100Z']);
  });
});
