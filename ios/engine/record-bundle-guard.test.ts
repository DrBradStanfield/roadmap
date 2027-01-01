/**
 * US-77 AC2 on the real iPhone engine: bundle.ts, bundled with the engine build's options, reads exactly the
 * health-core files engine-inputs.mjs allows (a new file fails, and so does a listed file it no longer reads),
 * none of the full plan's parts, and holds none of their text. build-engine.mjs runs the same input check on
 * every build and release; the control proves the checks see a full-plan part when one is reached.
 */
import { describe, expect, it } from 'vitest';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { RECORD_PLAN_EXCLUDED } from '../../packages/health-core/src/record-plan-inputs.mjs';
import { ALLOWED_INPUTS, EXCLUDED_INPUTS, EXCLUDED_TEXT, PLAN_EXCLUDED_THE_IPHONE_ALLOWS, excludedReached, healthCoreInputs, unlistedInputs } from './engine-inputs.mjs';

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
    // US-77 AC7, AC15, AC16: no core-row cut-off and no card a value or a symptom answer raises.
    const gone = ['row-target.ts', 'reference-hints.ts', 'bp-crisis.ts', 'screening-followups.ts', 'screening-bleeding.ts'];
    expect(gone.filter((path) => !EXCLUDED_INPUTS.includes(path))).toEqual([]);
    expect(healthCoreInputs(metafile).filter((path) => gone.includes(path))).toEqual([]);
    // Beyond health-core, only the engine's own files and zod.
    const rest = Object.keys(metafile.inputs).filter((path) => !path.startsWith('packages/health-core/src/'));
    expect(rest.filter((path) => !path.startsWith('ios/engine/') && !/(^|\/)node_modules\/zod\//.test(path))).toEqual([]);
  }, 120_000);

  it('lists no full-plan part, and excludes less than the record plan only by name', () => {
    expect(ALLOWED_INPUTS.filter((path: string) => EXCLUDED_INPUTS.includes(path))).toEqual([]);
    expect(new Set(ALLOWED_INPUTS).size).toBe(ALLOWED_INPUTS.length);
    // Each part the iPhone takes back from the record plan's exclusions is one the plan excludes and the iPhone lists.
    expect(PLAN_EXCLUDED_THE_IPHONE_ALLOWS.filter((path) => !RECORD_PLAN_EXCLUDED.includes(path) || !ALLOWED_INPUTS.includes(path))).toEqual([]);
  });

  it('holds none of the excluded parts\' text', async () => {
    const { text } = await engine;
    expect(text).toContain('"protein-target"');
    expect(EXCLUDED_TEXT.filter((needle) => text.includes(needle))).toEqual([]);
  }, 120_000);

  it('sees a full-plan part when one is reached (the control)', async () => {
    const { metafile, text } = await bundle('packages/health-core/src/plan.ts');
    expect(excludedReached(metafile)).toEqual(expect.arrayContaining(['plan.ts', 'calculations.ts', 'suggestions.ts']));
    expect(unlistedInputs(metafile)).toEqual(expect.arrayContaining(['plan.ts', 'calculations.ts']));
    expect(EXCLUDED_TEXT.filter((needle) => text.includes(needle)).length).toBeGreaterThan(0);
  }, 120_000);
});

it('US-25 AC94 keeps erase and mixed fixtures out of the phone labels module', async () => {
  const { metafile } = await bundle('packages/health-core/src/phone-words.ts');
  const inputs = healthCoreInputs(metafile);
  expect(inputs).toContain('entry-words.ts');
  expect(inputs.filter(name => name.startsWith('erase') || name.includes('__fixtures__'))).toEqual([]);
});
