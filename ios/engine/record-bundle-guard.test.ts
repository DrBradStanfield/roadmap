/**
 * US-77 AC2 on the real iPhone engine: bundle.ts, bundled with the engine build's options, reads exactly the
 * health-core files engine-inputs.mjs allows (a new file fails, and so does a listed file it no longer reads),
 * none of the full plan's parts, and holds none of their text. build-engine.mjs runs the same input check on
 * every build and release; the control proves the checks see a full-plan part when one is reached.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { ALLOWED_INPUTS, EXCLUDED_INPUTS, EXCLUDED_TEXT, RECORD_PLAN_INPUTS, excludedReached, healthCoreInputs, unlistedInputs } from './engine-inputs.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

async function bundle(entry: string) {
  const result = await build({
    entryPoints: [join(ROOT, entry)], bundle: true, write: false, metafile: true, format: 'iife', logLevel: 'silent',
    absWorkingDir: ROOT, platform: 'neutral', mainFields: ['module', 'main'], target: 'safari17', define: { __ENGINE_VERSION__: '1' },
    minifyWhitespace: true, minifySyntax: true, legalComments: 'none',
  });
  return { metafile: result.metafile, text: result.outputFiles[0].text };
}

describe('US-77 AC2: the iPhone engine bundles the record plan, not the full plan', () => {
  const engine = bundle('ios/engine/bundle.ts');

  it('reads exactly the allowed health-core files', async () => {
    const { metafile } = await engine;
    expect(healthCoreInputs(metafile)).toEqual(ALLOWED_INPUTS);
    expect(unlistedInputs(metafile)).toEqual([]);
    expect(excludedReached(metafile)).toEqual([]);
    // Beyond health-core, only the engine's own files and zod.
    const rest = Object.keys(metafile.inputs).filter((path) => !path.startsWith('packages/health-core/src/'));
    expect(rest.filter((path) => !path.startsWith('ios/engine/') && !/(^|\/)node_modules\/zod\//.test(path))).toEqual([]);
  }, 120_000);

  it('the allow-list starts from the record plan\'s own, and lists no full-plan part', () => {
    const planTest = readFileSync(join(ROOT, 'packages/health-core/src/record-plan-bundle.test.ts'), 'utf8');
    const planAllowed = [...planTest.slice(planTest.indexOf('const ALLOWED = ['), planTest.indexOf('];', planTest.indexOf('const ALLOWED = ['))).matchAll(/'([^']+\.ts)'/g)].map((m) => m[1]);
    expect(planAllowed.length).toBeGreaterThan(40);
    expect(RECORD_PLAN_INPUTS).toEqual(planAllowed);
    expect(ALLOWED_INPUTS.filter((path: string) => EXCLUDED_INPUTS.includes(path))).toEqual([]);
    expect(new Set(ALLOWED_INPUTS).size).toBe(ALLOWED_INPUTS.length);
  });

  it('holds none of the excluded parts\' text', async () => {
    const { text } = await engine;
    expect(text).toContain('"protein-target"');
    expect(EXCLUDED_TEXT.filter((needle) => text.includes(needle))).toEqual([]);
  }, 120_000);

  it('sees a full-plan part when one is reached (the control)', async () => {
    const { metafile, text } = await bundle('packages/health-core/src/plan.ts');
    expect(excludedReached(metafile)).toEqual(expect.arrayContaining(['plan.ts', 'calculations.ts', 'suggestions.ts', 'reminder-schedule.ts']));
    expect(unlistedInputs(metafile)).toEqual(expect.arrayContaining(['plan.ts', 'calculations.ts']));
    expect(EXCLUDED_TEXT.filter((needle) => text.includes(needle)).length).toBeGreaterThan(0);
  }, 120_000);
});
