/**
 * US-77 AC2: the record plan bundles without the full plan's parts. record-plan.ts is bundled alone, with the
 * engine build's options (esbuild, neutral platform, in memory), and two checks run on the result: no excluded
 * source file is among the bundle's inputs, and the bundle text holds none of the excluded cards' ids, grading
 * words (the eGFR stage words among them, which live in calc-grades.ts) or medicine lines. A new import that pulls one back in fails here, naming it. US-77 AC4's source check
 * rides here too: record-plan.ts and the files it imports name no extracted document field.
 */
import { describe, expect, it } from 'vitest';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';

const SRC = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(SRC, '../../..');

/** The full plan's parts the record plan leaves out. screening-rules.ts and colonoscopy-schedule.ts are not here:
 *  types.ts and screening-inputs.ts import them, so nearly every module reaches them, as data the record plan never calls. */
const EXCLUDED = [
  'suggestions.ts', 'suggestions-lipids.ts', 'suggestions-metabolic.ts', 'suggestions-lifestyle.ts', 'suggestions-screening.ts',
  'medication-cascades.ts', 'medication-form.ts', 'row-grade.ts', 'row-target.ts', 'psa-schedule.ts',
  'plan.ts', 'plan-from-inputs.ts', 'plan-basis.ts', 'stat-tiles.ts', 'calculations.ts', 'calc-grades.ts',
  'reminder-schedule.ts', 'chat-context.ts', 'metric-guides.ts',
  'evidence.ts', 'evidence-flags.ts', 'evidence-medicines.ts', 'evidence-screening.ts', 'card-wording.ts',
];

/** Text only an excluded part writes: flag and medicine card ids, the grade and eGFR stage words, medicine lines. */
const EXCLUDED_TEXT = [
  '"apob-high"', '"ldl-very-high"', '"non-hdl-high"', '"hba1c-diabetic"', '"bp-crisis"', '"bp-stage2"', '"lpa-elevated"',
  '"weight-glp1"', '"med-statin"', '"screening-endometrial-bleeding"',
  'Mildly to Moderately Decreased', 'Moderately to Severely Decreased', '"Severely Decreased"', 'Kidney Failure', 'Low Normal',
  'Prediabetic', 'Above optimal', 'Obese (Class',
  'familial hypercholesterolemia', 'Levels like this carry a much higher heart risk.',
];

async function bundle(file: string) {
  const result = await build({
    entryPoints: [join(SRC, file)], bundle: true, write: false, metafile: true, format: 'esm', logLevel: 'silent',
    absWorkingDir: ROOT, platform: 'neutral', mainFields: ['module', 'main'], target: 'safari17',
  });
  const own = result.metafile.inputs[`packages/health-core/src/${file}`];
  return {
    direct: own.imports.map((i) => i.path),
    inputs: Object.keys(result.metafile.inputs).map((path) => path.replace(/^packages\/health-core\/src\//, '')),
    text: result.outputFiles[0].text,
  };
}

describe('US-77 AC2: the record plan bundles without the full plan', () => {
  // One bundle of record-plan.ts serves every check here.
  const record = bundle('record-plan.ts');

  it('reaches no excluded file', async () => {
    const { inputs } = await record;
    expect(inputs).toEqual(expect.arrayContaining(['record-plan.ts', 'plan-measures.ts', 'kidney.ts', 'calc-basic.ts', 'evidence-general.ts', 'card-wording-general.ts', 'suggestions-lifestyle-always.ts']));
    expect(inputs.filter((path) => EXCLUDED.includes(path))).toEqual([]);
  }, 60_000);

  it('holds none of the excluded parts\' text', async () => {
    const { text } = await record;
    expect(text).toContain('"protein-target"');
    expect(EXCLUDED_TEXT.filter((needle) => text.includes(needle))).toEqual([]);
  }, 60_000);

  it('both checks see an excluded part when one is reached (the control)', async () => {
    // calculations.ts re-exports the grade and stage helpers, so its bundle keeps their words.
    const { inputs, text } = await bundle('calculations.ts');
    expect(inputs.filter((path) => EXCLUDED.includes(path))).toEqual(expect.arrayContaining(['calculations.ts', 'calc-grades.ts', 'suggestions.ts', 'evidence-flags.ts', 'card-wording.ts']));
    expect(EXCLUDED_TEXT.filter((needle) => text.includes(needle))).toEqual(EXCLUDED_TEXT);
  }, 60_000);

  it('US-77 AC4: record-plan.ts and the files it imports name no extracted document field', async () => {
    const { direct } = await record;
    const files = ['packages/health-core/src/record-plan.ts', ...direct];
    expect(files.length).toBeGreaterThan(5);
    const named = files.filter((path) => /\b(diagnoses|findings|medicationsMentioned|screeningType|pathology|metadata)\b/.test(readFileSync(join(ROOT, path), 'utf8')));
    expect(named).toEqual([]);
  }, 60_000);
});
