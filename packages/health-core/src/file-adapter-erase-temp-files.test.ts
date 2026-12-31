// US-31 AC8f: a write after an erase clears this record's own older temporary files.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { chmodSync, existsSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROADMAP_FILE_NAME } from './adapter';
import { FileAdapter } from './file-adapter';
import { createEmptyFile } from './roadmap-file';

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
  dir = mkdtempSync(join(tmpdir(), 'erase-temp-'));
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

  it('keeps a temporary file written since this save took its lock', async () => {
    const live = beside(temp(), JSON.stringify(record(0)), -60_000);
    await save(1);
    expect(existsSync(live)).toBe(true);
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
