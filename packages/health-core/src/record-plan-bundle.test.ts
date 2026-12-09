/**
 * US-77 AC2: the record plan bundles from an allowed set of files only. record-plan.ts is bundled alone, twice:
 * as a neutral ES module and with the iPhone engine build's own options (ios/scripts/build-engine.mjs: iife,
 * safari17, whitespace and syntax minified). Each bundle's health-core inputs must be exactly ALLOWED, so a new
 * file fails and so does a listed file the bundle no longer reaches; its only other input is zod. Two second lines
 * stay: no full-plan part is among the inputs (EXCLUDED), and the bundle text holds none of the excluded cards' ids,
 * grade words (the eGFR stage and BMI category words, which live in calc-grades.ts) or medicine lines.
 * US-77 AC4's source check rides here too: no file in the bundle names an extracted document field, but for the
 * few that declare or check the field's shape.
 */
import { describe, expect, it } from 'vitest';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { build, type BuildOptions } from 'esbuild';

const SRC = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(SRC, '../../..');
const HC = 'packages/health-core/src/';

/** Every health-core file the record plan's bundle may read, sorted. record-screening.ts builds the screening cards
 *  from the screening table (screening-rules.ts), the month label (colonoscopy-schedule.ts) and the library's
 *  screening pages (their sources and Dr Brad's view). Some screening files also come by import, not by use:
 *  mappings.ts re-exports screening-inputs.ts, which reads colonoscopy-schedule.ts and through it followup-due.ts;
 *  validation.ts re-exports upsert-schemas.ts. Their result-driven strings stay in the bundle, so no text check can
 *  see them: the output tests hold that no card is driven by a result value and no medicine card, and no id outside
 *  the kept and record screening sets, ever shows (record-plan.test.ts, record-screening.test.ts).
 *  Named kept exceptions (Brad 2026-12-10, "restore all, including the PSA"), each the full plan's own card shared
 *  from one light file: bp-crisis.ts, the blood pressure crisis card; screening-followups.ts, the follow-up card a
 *  result opens, with psa-schedule.ts for the raised-PSA cards and evidence-screening.ts for the evidence those
 *  cards carry in the full plan (record-plan-restored.test.ts holds them equal to the full plan's). */
const ALLOWED = [
  'blood-tests.ts',
  'bp-crisis.ts',
  'bulk-row-target.ts',
  'calc-basic.ts',
  'card-wording-general.ts',
  'colonoscopy-schedule.ts',
  'core-rows.ts',
  'day-readings.ts',
  'evidence-general.ts',
  'evidence-screening.ts',
  'file-inputs.ts',
  'followup-due.ts',
  'import-hints.ts',
  'kidney.ts',
  'lab-catalog-shares.ts',
  'lab-catalog.ts',
  'lab-extraction-units.ts',
  'lab-limits.ts',
  'lab-series.ts',
  'library/screening-cancer.ts',
  'library/screening-more.ts',
  'library/types.ts',
  'mappings.ts',
  'measurement-history.ts',
  'merge-fields.ts',
  'merge-rows.ts',
  'merge.ts',
  'parseNumber.ts',
  'plan-inputs.ts',
  'plan-measures.ts',
  'pressure-halves.ts',
  'printed-range.ts',
  'profile-codes.ts',
  'psa-schedule.ts',
  'readable-rows.ts',
  'recent-trend.ts',
  'record-edits.ts',
  'record-plan.ts',
  'record-screening.ts',
  'record-time.ts',
  'reminder-rows.ts',
  'roadmap-file.ts',
  'screening-bleeding.ts',
  'screening-followups.ts',
  'screening-inputs.ts',
  'screening-rules.ts',
  'suggestions-context.ts',
  'suggestions-lifestyle-always.ts',
  'suggestions-supplements.ts',
  'units-display.ts',
  'units-locale.ts',
  'units-reported.ts',
  'units.ts',
  'upsert-schemas.ts',
  'validation-units.ts',
  'validation.ts',
  'zod-message.ts',
  'zod.ts',
];

/** The full plan's parts the record plan leaves out (a second line behind ALLOWED). */
const EXCLUDED = [
  'suggestions.ts', 'suggestions-lipids.ts', 'suggestions-metabolic.ts', 'suggestions-lifestyle.ts', 'suggestions-screening.ts',
  'medication-cascades.ts', 'medication-form.ts', 'row-grade.ts', 'row-target.ts',
  'plan.ts', 'plan-from-inputs.ts', 'plan-basis.ts', 'stat-tiles.ts', 'calculations.ts', 'calc-grades.ts',
  'reminder-schedule.ts', 'chat-context.ts', 'metric-guides.ts', 'lab-extraction.ts', 'lab-extraction-contract.ts',
  'evidence.ts', 'evidence-flags.ts', 'evidence-medicines.ts', 'card-wording.ts',
];

/** Text only an excluded part writes: flag and medicine card ids, the grade, eGFR stage and BMI category words,
 *  medicine lines, and medication-options.ts's drug names (that file has left the bundle). screening-followup-info.ts
 *  has left it too, but each of its words is also in screening-rules.ts, which stays. The value-triggered lifestyle ids are not here: their reasons share a map with the kept cards'
 *  (evidence-general.ts), so they ride in the bundle as keys. */
const EXCLUDED_TEXT = [
  '"apob-high"', '"ldl-very-high"', '"non-hdl-high"', '"hba1c-diabetic"', '"bp-stage2"', '"lpa-elevated"',
  // Kept exceptions: "screening-endometrial-bleeding", which the person's own answer raises (US-77 AC9), and
  // "bp-crisis", the crisis card (Brad 2026-12-10).
  '"weight-glp1"', '"med-statin"',
  'Mildly to Moderately Decreased', 'Moderately to Severely Decreased', '"Severely Decreased"', 'Kidney Failure', 'Low Normal',
  'Prediabetic', 'Above optimal', 'Obese (Class',
  'familial hypercholesterolemia', 'Levels like this carry a much higher heart risk.',
  'pitavastatin', 'dulaglutide',
];

/** Files in the bundle that name a document field, and why that is no read of one: roadmap-file.ts declares the
 *  document's `metadata` and `extractedText`; readable-rows.ts checks only their shape (an object, a string);
 *  followup-due.ts uses `screeningType` for a screening rule's id in a comment. The documents array itself is not
 *  sought: merge.ts, mappings.ts and record-edits.ts name it for merging, counting and dating rows, and the
 *  record plan's output test covers what it reads. */
/** Each with its count of mentions, so a new mention in one of them fails too. */
const NAMES_A_DOCUMENT_FIELD: Record<string, number> = { 'followup-due.ts': 1, 'readable-rows.ts': 3, 'roadmap-file.ts': 4 };
const DOCUMENT_FIELD = /\b(diagnoses|findings|medicationsMentioned|screeningType|pathology|metadata|extractedText)\b/g;
const mentions = (file: string) => readFileSync(join(SRC, file), 'utf8').match(DOCUMENT_FIELD)?.length ?? 0;

/** The options that differ between the two bundles. */
type Variant = Pick<BuildOptions, 'format' | 'minifyWhitespace' | 'minifySyntax' | 'legalComments'>;

const NEUTRAL: Variant = { format: 'esm' };
/** The iPhone engine build's options (ios/scripts/build-engine.mjs bundleEngine). As there, the entry sets a global
 *  holding the module's exports (bundle.ts sets HealthEngine), so the iife keeps them as the real build does. */
const IPHONE: Variant = { format: 'iife', minifyWhitespace: true, minifySyntax: true, legalComments: 'none' };

async function bundle(file: string, options: Variant) {
  const entry = options.format === 'iife'
    ? { stdin: { contents: `import * as entry from './${file}'; (globalThis as Record<string, unknown>).Entry = entry;`, resolveDir: SRC, loader: 'ts' as const } }
    : { entryPoints: [join(SRC, file)] };
  const result = await build({
    ...entry, bundle: true, write: false, metafile: true, logLevel: 'silent', target: 'safari17',
    absWorkingDir: ROOT, platform: 'neutral', mainFields: ['module', 'main'], ...options,
  });
  const paths = Object.keys(result.metafile.inputs).filter((path) => path !== '<stdin>');
  return {
    inputs: paths.filter((path) => path.startsWith(HC)).map((path) => path.slice(HC.length)).sort(),
    others: paths.filter((path) => !path.startsWith(HC)),
    text: result.outputFiles[0].text,
  };
}

// One bundle of record-plan.ts per variant serves every check here.
const RECORD = { neutral: bundle('record-plan.ts', NEUTRAL), iphone: bundle('record-plan.ts', IPHONE) };

describe.each([['neutral', NEUTRAL], ['iphone', IPHONE]] as const)('US-77 AC2: the record plan bundle (%s)', (name, options) => {
  const record = RECORD[name];

  it('reads exactly the allowed health-core files, and otherwise only zod', async () => {
    const { inputs, others } = await record;
    expect(ALLOWED).toEqual([...ALLOWED].sort());
    expect(inputs).toEqual(ALLOWED);
    expect(others.filter((path) => !/node_modules\/zod\//.test(path))).toEqual([]);
  }, 60_000);

  it('reaches no excluded file', async () => {
    expect((await record).inputs.filter((path) => EXCLUDED.includes(path))).toEqual([]);
  }, 60_000);

  it('holds none of the excluded parts\' text', async () => {
    const { text } = await record;
    expect(text).toContain('"protein-target"');
    expect(EXCLUDED_TEXT.filter((needle) => text.includes(needle))).toEqual([]);
  }, 60_000);

  it('each check sees an excluded part when one is reached (the control)', async () => {
    // calculations.ts re-exports the grade, stage and BMI helpers, so its bundle keeps their words.
    const { inputs, text } = await bundle('calculations.ts', options);
    expect(inputs.filter((path) => !ALLOWED.includes(path)).length).toBeGreaterThan(0);
    expect(inputs.filter((path) => EXCLUDED.includes(path))).toEqual(expect.arrayContaining(['calculations.ts', 'calc-grades.ts', 'suggestions.ts', 'evidence-flags.ts', 'card-wording.ts']));
    expect(EXCLUDED_TEXT.filter((needle) => text.includes(needle))).toEqual(EXCLUDED_TEXT);
  }, 60_000);
});

describe('US-77 AC4: no file in the record plan\'s bundle names an extracted document field', () => {
  it('but for the listed few that declare or check its shape', async () => {
    const { inputs } = await RECORD.neutral;
    expect(Object.fromEntries(inputs.map((file) => [file, mentions(file)]).filter(([, count]) => count))).toEqual(NAMES_A_DOCUMENT_FIELD);
  }, 60_000);

  it('the check finds the extraction contract when it is reached (the control)', async () => {
    const { inputs } = await bundle('lab-extraction.ts', NEUTRAL);
    expect(inputs.filter((file) => mentions(file) > 0)).toContain('lab-extraction-contract.ts');
  }, 60_000);
});
