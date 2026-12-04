// US-25 AC48: the engine bundle is minified for whitespace and syntax only. Identifiers keep
// their names, so a JavaScriptCore error still quotes the source in a Swift test failure or a
// simulator session. It stays byte-reproducible and ships no source map. A door's failure
// carries the exception's text (bundle.ts), so that text must still name the source.
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bundleEngine } from '../scripts/build-engine.mjs';
import { TOO_NEW_RECORD } from './my-data';

const dir = mkdtempSync(join(tmpdir(), 'engine-min-'));
let first: Buffer;

beforeAll(async () => {
  await bundleEngine(join(dir, 'a.js'), 202612040000);
  first = readFileSync(join(dir, 'a.js'));
}, 120_000);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

type Engine = Record<string, (...args: string[]) => unknown>;

/** A door's answer, run in the bundle as the app runs it (global HealthEngine, bundle.ts). */
function answer(call: (engine: Engine) => unknown): unknown {
  const ctx = vm.createContext({});
  vm.runInContext(first.toString('utf8'), ctx);
  return JSON.parse(JSON.stringify(call(ctx.HealthEngine)));
}

describe('engine bundle, minified (US-25 AC48)', () => {
  it('has its whitespace gone: a few hundred lines, not tens of thousands', () => {
    expect(first.toString('utf8').split('\n').length).toBeLessThan(1000);
  });

  it('keeps identifier names', () => {
    expect(first.toString('utf8')).toContain('UNIT_DEFS');
  });

  it("a door's TypeError still names the source's identifiers", () => {
    // fileNamesJson maps the files it is given; an object has no map. Renamed, this read "t.map".
    expect(answer((e) => e.fileNamesJson('{}')))
      .toEqual({ kind: 'failed', ok: false, reason: 'engine-error', message: 'TypeError: files.map is not a function' });
  });

  it('is byte-identical when built twice from the same source', async () => {
    await bundleEngine(join(dir, 'b.js'), 202612040000);
    expect(readFileSync(join(dir, 'b.js')).equals(first)).toBe(true);
  }, 120_000);

  it('ships no source map: no link in the bundle, no .map file beside it', () => {
    expect(first.toString('utf8')).not.toContain('sourceMappingURL');
    expect(readdirSync(dir).filter((file) => file.endsWith('.map'))).toEqual([]);
  });

  it('keeps the refusal words, which the app shows', () => {
    expect(answer((e) => e.historyJson('[]', 'weight', '2026-12-04T00:00:00.000Z', 'test')))
      .toEqual({ kind: 'refused', ok: false, reason: 'invalid-record', message: 'This file is not a health record.' });
    const tooNew = JSON.stringify({ schemaVersion: 999 });
    expect(answer((e) => e.historyJson(tooNew, 'weight', '2026-12-04T00:00:00.000Z', 'test')))
      .toEqual({ kind: 'refused', ok: false, reason: 'record-too-new', message: TOO_NEW_RECORD });
  });
});
