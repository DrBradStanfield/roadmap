// US-03 AC18: the CLI has no screen of its own, so `add` takes a day up to the latest day on Earth
// (UTC+14), wherever the terminal runs, and refuses a later one.
import { afterEach, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROADMAP_FILE_NAME } from '../packages/health-core/src/adapter';
import { createEmptyFile, type RoadmapFile } from '../packages/health-core/src/roadmap-file';
import { run } from './edit-record';

// 10:30 UTC on 21 Oct: 22 Oct has begun in UTC+14, 23 Oct nowhere.
const NOW = new Date('2026-10-21T10:30:00.000Z');
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

it('US-03 AC18: edit_record add takes the latest day on Earth and refuses the day after', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  const dir = mkdtempSync(join(tmpdir(), 'edit-record-day-'));
  const path = join(dir, ROADMAP_FILE_NAME);
  writeFileSync(path, JSON.stringify(createEmptyFile({ deviceId: 'cli', now: NOW.toISOString() })));
  try {
    const add = (date: string) => run(['add', path, '--metric', 'weight', '--value', '80', '--unit', 'kg', '--date', date]);
    expect([await add('2026-10-22'), await add('2026-10-23')]).toEqual([0, 1]);
    const file = JSON.parse(readFileSync(path, 'utf8')) as RoadmapFile;
    expect(file.measurements.map((m) => m.recordedAt)).toEqual(['2026-10-22']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
