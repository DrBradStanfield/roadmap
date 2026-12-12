/**
 * US-31 AC8: the local file adapter (edit-record CLI and the stdio MCP
 * server) reads a record saved with a UTF-8 byte order mark, as Dropbox and
 * Drive already do: their `Response.text()` decodes the bytes and drops one
 * leading mark, and so does `TextDecoder`. Some Windows editors add the mark
 * on save. Before, the adapter refused such a file as "not valid JSON" and
 * told the user to restore it from version history.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROADMAP_FILE_NAME } from './adapter';
import { FileAdapter } from './file-adapter';
import { createEmptyFile } from './roadmap-file';

const CTX = { deviceId: 'us31_bom', now: '2026-09-01T09:00:00Z' };
const BOM = '\uFEFF';

/** A record, optionally with an erase counter and extra fields. */
const record = (epoch = 0, extra: object = {}) => {
  const file = createEmptyFile(CTX);
  return { ...file, ...extra, meta: { ...file.meta, eraseEpoch: epoch } };
};

function scratch(content: string): { dir: string; path: string } {
  const dir = mkdtempSync(join(tmpdir(), 'file-adapter-bom-'));
  const path = join(dir, ROADMAP_FILE_NAME);
  writeFileSync(path, content, 'utf8');
  return { dir, path };
}

const backups = (dir: string) => readdirSync(dir).filter((n) => n.includes('.bak-'));

describe('US-31 AC8: a record that starts with a byte order mark', () => {
  it('reads it, and versions the bytes as they are on disk', async () => {
    const text = BOM + JSON.stringify(record());
    const { dir, path } = scratch(text);
    try {
      const read = await new FileAdapter(path).read(ROADMAP_FILE_NAME);
      expect(read.body).toEqual(record());
      expect(read.version).toBe(createHash('sha256').update(text).digest('hex'));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('drops only the leading mark: one inside a value is kept', async () => {
    const { dir, path } = scratch(BOM + JSON.stringify(record(0, { note: `a${BOM}b` })));
    try {
      const { body } = await new FileAdapter(path).read(ROADMAP_FILE_NAME);
      expect((body as { note: string }).note).toBe(`a${BOM}b`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('still refuses what is not JSON after one mark, in the same words', async () => {
    for (const text of [`${BOM}{ not json`, BOM + BOM + JSON.stringify(record())]) {
      const { dir, path } = scratch(text);
      try {
        await expect(new FileAdapter(path).read(ROADMAP_FILE_NAME)).rejects.toMatchObject({
          message: `${ROADMAP_FILE_NAME} is not valid JSON`,
          hint: 'The file may be a partial write. Restore it from your cloud provider’s version history.',
        });
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it('writes the record back without the mark, and backs up the bytes it replaced', async () => {
    const before = BOM + JSON.stringify(record(1));
    const { dir, path } = scratch(before);
    try {
      const adapter = new FileAdapter(path);
      const { version } = await adapter.read(ROADMAP_FILE_NAME);
      await adapter.write(ROADMAP_FILE_NAME, record(1, { marker: 'after' }), version);
      expect(readFileSync(path, 'utf8').startsWith('{')).toBe(true);
      // Same erase epoch on both sides: an ordinary write, so it keeps a backup.
      expect(adapter.lastBackup).not.toBe('');
      expect(readFileSync(join(dir, adapter.lastBackup), 'utf8')).toBe(before);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('removes a backup with the mark that predates the erase (US-11)', async () => {
    const { dir, path } = scratch(JSON.stringify(record(1)));
    const stale = join(dir, `${ROADMAP_FILE_NAME}.bak-2026-01-01T00-00-00.000Z`);
    writeFileSync(stale, BOM + JSON.stringify(record(0)), 'utf8');
    try {
      const adapter = new FileAdapter(path);
      const { version } = await adapter.read(ROADMAP_FILE_NAME);
      await adapter.write(ROADMAP_FILE_NAME, record(1), version);
      expect(existsSync(stale)).toBe(false);
      expect(backups(dir)).toEqual([adapter.lastBackup]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
