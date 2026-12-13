// US-78 AC18-20. Exercise the real adapters and the public CLI and RPC entry points.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { FileAdapter } from '../packages/health-core/src/file-adapter';
import { ROADMAP_FILE_NAME } from '../packages/health-core/src/adapter';
import { concurrentRows, expectedRows, privateFields, versionFive } from '../packages/health-core/src/medication-record.fixtures';
import { run as edit } from './edit-record';
import { run as plan } from './get-plan';
import { handle } from './mcp-server';

it.each(['cli', 'stdio'])('%s retries a conflicting edit and reads back both private logs only from disk', async (which) => {
  const dir = mkdtempSync(join(process.cwd(), '.reader-'));
  const path = join(dir, ROADMAP_FILE_NAME);
  const write = FileAdapter.prototype.write;
  const spy = vi.spyOn(FileAdapter.prototype, 'write').mockImplementationOnce(function (this: FileAdapter, ...args) {
    writeFileSync(path, JSON.stringify({ ...versionFive(), ...concurrentRows() }));
    return write.apply(this, args);
  });
  const output = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  try {
    writeFileSync(path, JSON.stringify(versionFive()));
    const day = '2026-08-02';
    if (which === 'cli') {
      expect(await edit(['add', path, '--metric', 'weight', '--value', '80', '--date', day])).toBe(0);
      expect(await plan([path, '--json'])).toBe(0);
      expect(output.mock.calls.length).toBeGreaterThanOrEqual(2);
      expect(JSON.stringify(output.mock.calls)).not.toMatch(privateFields);
    } else {
      const call = (name: string, args: object) => handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, path);
      const saved = await call('add_measurement', { metricType: 'weight', value: 80, recordedAt: day });
      const read = await call('read_record', {});
      expect(read).toMatchObject({ result: { structuredContent: { schemaVersion: 5 } } });
      expect(JSON.stringify([saved, read])).not.toMatch(privateFields);
    }
    expect(spy).toHaveBeenCalledTimes(2);
    const file = JSON.parse(readFileSync(path, 'utf8'));
    expect(file.measurements).toHaveLength(1);
    expect(file).toMatchObject(expectedRows());
  } finally {
    output.mockRestore();
    spy.mockRestore();
    rmSync(dir, { recursive: true, force: true });
  }
});
