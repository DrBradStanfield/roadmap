// US-25 AC48: the engine bundle is minified, still byte-reproducible, ships no source map,
// and keeps the error name the app reads (HealthEngine.swift: `name == "Refusal"`).
// Every name the app or engine reads is a string set in code, so identifier renaming is safe.
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
import { beforeAll, describe, expect, it } from 'vitest';
import { bundleEngine } from '../scripts/build-engine.mjs';
import { TOO_NEW_RECORD } from './my-data';

const dir = mkdtempSync(join(tmpdir(), 'engine-min-'));
let first: Buffer;

beforeAll(async () => {
  await bundleEngine(join(dir, 'a.js'), 202612040000);
  first = readFileSync(join(dir, 'a.js'));
}, 120_000);

function thrown(code: string, call: (engine: { historyJson: (...a: string[]) => string }) => void): { name: string; message: string } {
  const ctx = vm.createContext({});
  vm.runInContext(code, ctx);
  try {
    call(ctx.HealthEngine);
  } catch (error) {
    const e = error as Error;
    return { name: e.name, message: e.message };
  }
  throw new Error('expected a refusal');
}

describe('engine bundle, minified (US-25 AC48)', () => {
  it('is minified: a few hundred lines, not tens of thousands', () => {
    expect(first.toString('utf8').split('\n').length).toBeLessThan(1000);
  });

  it('is byte-identical when built twice from the same source', async () => {
    await bundleEngine(join(dir, 'b.js'), 202612040000);
    expect(readFileSync(join(dir, 'b.js')).equals(first)).toBe(true);
  }, 120_000);

  it('ships no source map', () => {
    expect(first.toString('utf8')).not.toContain('sourceMappingURL');
  });

  it('keeps the Refusal name and its words, which the app shows', () => {
    const code = first.toString('utf8');
    expect(thrown(code, (e) => e.historyJson('[]', 'weight', '2026-12-04T00:00:00.000Z', 'test')))
      .toEqual({ name: 'Refusal', message: 'This file is not a health record.' });
    const tooNew = JSON.stringify({ schemaVersion: 999 });
    expect(thrown(code, (e) => e.historyJson(tooNew, 'weight', '2026-12-04T00:00:00.000Z', 'test')))
      .toEqual({ name: 'Refusal', message: TOO_NEW_RECORD });
  });
});
