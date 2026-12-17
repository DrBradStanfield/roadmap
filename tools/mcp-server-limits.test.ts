import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { expect, it, vi } from 'vitest';
import { createEmptyFile } from '../packages/health-core/src/roadmap-file';
import { OUTPUTS } from '../packages/health-core/src/mcp-tools';
import { handle, MAX_LINE_BYTES, serve } from './mcp-server';

it.each(['before expiry', 'idle', 'expired access'])('US-36 AC15 limits a preview to one hour (%s)', async (mode) => {
  const dir = mkdtempSync(join(tmpdir(), 'us36-'));
  const path = join(dir, 'record.json');
  const start = Date.parse('2026-12-17T12:00:00Z');
  const hour = 3_600_000;
  vi.useFakeTimers({ now: start, toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  try {
    const before = JSON.stringify(createEmptyFile({ deviceId: 'local', now: new Date().toISOString() }));
    writeFileSync(path, before);
    const call = async (args: unknown) => {
      const reply = await handle({ jsonrpc: '2.0', id: 1, method: 'tools/call',
        params: { name: 'file_results', arguments: args } }, path);
      return (reply as { result: { structuredContent?: unknown; isError?: boolean } }).result;
    };
    const preview = await call({
      sourceFileName: 'Results.pdf', classification: 'lab_report', collectedOn: '2026-12-10',
      values: [{ metric: 'ferritin', printedName: 'Ferritin', value: 210, unit: 'ug/L' }],
    });
    const { receipt } = OUTPUTS.file_results.parse(preview.structuredContent);
    expect(receipt).toBeTruthy();
    const commit = () => call({ commit: { receipt, accept: ['c1'], replace: [] } });
    if (mode === 'before expiry') {
      vi.advanceTimersByTime(hour - 1);
      expect(await commit()).toMatchObject({ content: [{ text: expect.stringContaining('Saved') }] });
      expect(await commit()).toMatchObject({ isError: true });
      return;
    }
    if (mode === 'idle') vi.advanceTimersByTime(hour);
    else {
      vi.setSystemTime(start + hour);
      expect(await commit()).toMatchObject({ isError: true });
    }
    // A clock correction can only revive a preview the server still holds.
    vi.setSystemTime(start + hour - 1);
    expect(await commit()).toMatchObject({ isError: true, content: [expect.objectContaining({
      text: expect.stringContaining('Nothing was written. Extract again'),
    })] });
    expect(readFileSync(path, 'utf8')).toBe(before);
  } finally {
    vi.useRealTimers();
    rmSync(dir, { recursive: true, force: true });
  }
});

it('US-32 AC70 counts UTF-8 bytes before trimming and resumes after each oversized line', async () => {
  const ping = '{"jsonrpc":"2.0","id":9,"method":"ping"}';
  const prefix = '{"note":"é",';
  const exact = (prefix + ping.slice(1)).padEnd(MAX_LINE_BYTES - 1);
  expect(Buffer.byteLength(exact)).toBe(MAX_LINE_BYTES);
  const over = exact + ' ';
  const input = Readable.from([
    exact + '\n', over + '\n', exact, ' \n',
    over, ping + '\n' + ping + '\n', over,
  ]);
  const replies: unknown[] = [];
  await serve(input, { write: chunk => replies.push(JSON.parse(chunk)) }, '');
  const ok = { jsonrpc: '2.0', id: 9, result: {} };
  const refused = { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'That line is too long to read' } };
  expect(replies).toEqual([ok, refused, refused, refused, ok, refused]);
});
