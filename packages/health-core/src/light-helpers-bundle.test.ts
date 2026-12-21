/**
 * The light helpers moved out of heavy modules (calc-basic.ts, kidney.ts, calc-grades.ts, plan-inputs.ts,
 * chat-payload.ts, escalation-options.ts, whtr-series.ts, printed-range.ts, suggestions-lifestyle-always.ts)
 * stay light: bundled alone, as the engine build bundles (esbuild, in memory), none of them reaches the
 * suggestion engine, the medicine cascades and form, the plan pipeline or the full calculator. A new import
 * that pulls one of those back in fails here, naming the file.
 */
import { describe, expect, it } from 'vitest';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const SRC = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(SRC, '../../..');

const LIGHT = ['calc-basic.ts', 'kidney.ts', 'calc-grades.ts', 'plan-inputs.ts', 'chat-payload.ts', 'escalation-options.ts',
  'whtr-series.ts', 'printed-range.ts', 'suggestions-lifestyle-always.ts',
  // The importers this change pointed at the light files: they stay light too.
  'row-target.ts', 'chat-edits.ts', 'us-products.ts', 'plan-series.ts'];
// Keep medication-form.ts on the list to catch its reintroduction into the bundle.
const HEAVY = ['suggestions.ts', 'medication-cascades.ts', 'medication-form.ts', 'plan.ts', 'calculations.ts'];

/** Every source file the bundle of `file` reads, relative to health-core's src. */
async function inputsOf(file: string): Promise<string[]> {
  const result = await build({
    entryPoints: [join(SRC, file)], bundle: true, write: false, metafile: true, format: 'esm', logLevel: 'silent',
    absWorkingDir: ROOT, platform: 'neutral', mainFields: ['module', 'main'],
  });
  return Object.keys(result.metafile.inputs).map((path) => path.replace(/^packages\/health-core\/src\//, ''));
}

describe('US-07 AC34: light helpers bundle without the heavy modules', () => {
  it.each(LIGHT)('%s reaches none of them', async (file) => {
    const inputs = await inputsOf(file);
    expect(inputs, `${file} bundles itself`).toContain(file);
    expect(inputs.filter((path) => HEAVY.includes(path))).toEqual([]);
  }, 60_000);

  it('the check sees a heavy module when one is reached (the control)', async () => {
    expect((await inputsOf('chat-context.ts')).filter((path) => HEAVY.includes(path))).toEqual(expect.arrayContaining(['calculations.ts', 'suggestions.ts']));
  }, 60_000);
});
