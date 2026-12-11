#!/usr/bin/env node
// Builds the engine bundle the iPhone app loads, and the parity goldens its tests
// compare against (US-25 AC1). Run before any Xcode build:
//   node ios/scripts/build-engine.mjs
// Outputs are generated, not committed (ios/.gitignore).
//
// Goldens come from the engine's SOURCE (ios/engine/golden.ts under tsx), the
// code the web and CLI run. The bundle is then run in Node on every fixture and
// must match them, so a bundling difference fails here, before any app test.
//
// The bundle is stamped with a version: UTC yyyymmddHHMM of the source commit,
// or ENGINE_VERSION. A sidecar, health-engine.json, tells the app the bundled
// engine's version, bridge and schema without loading it (D3, US-25 AC18).
// release-engine.mjs reuses bundleEngine, bundleFacts and checkParity.
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { parityFixtures } from '../engine/fixtures.mjs';
import { excludedReached, unlistedInputs } from '../engine/engine-inputs.mjs';

const ios = join(dirname(fileURLToPath(import.meta.url)), '..');
const repo = join(ios, '..');
const engineOut = join(ios, 'HealthRoadmap/Engine/health-engine.js');
const fixtures = join(ios, 'HealthRoadmapTests/Fixtures');
const tsx = join(repo, 'node_modules/.bin/tsx');

// The instant and device every golden is computed at. EngineParityTests uses the same.
const PINNED_NOW = '2026-10-21T12:30:00.000Z';
const PINNED_DEVICE = 'ios-parity';
// The zones the tests run in (scripts/test.sh). The instant is a different day in each.
const ZONES = { utc: 'UTC', auckland: 'Pacific/Auckland' };

/** The bridge id: the first 16 hex digits of the contract file's SHA-256 (D3). */
export function bridgeId() {
  return createHash('sha256').update(readFileSync(join(ios, 'engine/bridge-contract.json'))).digest('hex').slice(0, 16);
}

/** UTC yyyymmddHHMM of the source commit: the bundled engine's version. A
 *  release made later from the same source is newer, never older. */
export function commitVersion() {
  const env = { ...process.env, TZ: 'UTC' };
  const text = execFileSync('git', ['log', '-1', '--format=%cd', '--date=format-local:%Y%m%d%H%M'], { cwd: repo, env }).toString().trim();
  return Number(text);
}

/** Bundles the engine into `outfile`, stamped with `version`. Fails when the bundle reads a health-core file
 *  outside the engine's allow-list or a part of the full plan the record profile leaves out (engine-inputs.mjs,
 *  US-77 AC2), naming them. */
export async function bundleEngine(outfile, version) {
  if (!Number.isSafeInteger(version) || version <= 0) throw new Error(`Not an engine version: ${version}`);
  mkdirSync(dirname(outfile), { recursive: true });
  const { metafile } = await build({
    metafile: true,
    absWorkingDir: repo, // the metafile names inputs from the repo root
    // bundle.ts sets the global HealthEngine the app reads: the doors answering the failure envelope (I-10).
    entryPoints: [join(ios, 'engine/bundle.ts')],
    bundle: true,
    format: 'iife',
    target: 'safari17', // iOS 17's JavaScriptCore (minimum iOS, architecture.md)
    platform: 'neutral',
    mainFields: ['module', 'main'],
    outfile,
    define: { __ENGINE_VERSION__: String(version) },
    // Whitespace and syntax only: identifiers keep their names, so a JavaScriptCore error
    // still quotes the source (US-25 AC48).
    minifyWhitespace: true,
    minifySyntax: true,
    legalComments: 'none',
    logLevel: 'warning',
  });
  const reached = [...new Set([...unlistedInputs(metafile), ...excludedReached(metafile)])];
  if (reached.length > 0) throw new Error(`The engine bundle reads health-core files outside its allow-list (ios/engine/engine-inputs.mjs): ${reached.join(', ')}`);
}

/** What a bundle says about itself, read as the app reads it: global HealthEngine. */
export function bundleFacts(bundlePath) {
  const ctx = vm.createContext({});
  vm.runInContext(readFileSync(bundlePath, 'utf8'), ctx);
  return { engineVersion: ctx.HealthEngine.engineVersion, schemaVersion: ctx.HealthEngine.schemaVersion };
}

// The bundle, run in Node the way the app runs it: global HealthEngine, JSON in and out.
// Like golden.ts, it takes <now> <device> then <name> <record> pairs and prints name → result.
const bundleGolden = `
  const vm = require('node:vm');
  const fs = require('node:fs');
  const ctx = vm.createContext({});
  vm.runInContext(fs.readFileSync(process.argv[1], 'utf8'), ctx);
  const [, , now, device, ...pairs] = process.argv;
  const results = {};
  for (let i = 0; i < pairs.length; i += 2) {
    // Each door answers {ok: true, value} or the failure, whose message is the source's String(error) (I-10).
    const planned = ctx.HealthEngine.planJson(fs.readFileSync(pairs[i + 1], 'utf8'), now, device);
    const sections = planned.ok ? ctx.HealthEngine.sectionsJson(planned.value) : planned;
    results[pairs[i]] = sections.ok ? { plan: planned.value, error: null, sections: sections.value } : { plan: null, error: sections.message, sections: null };
  }
  process.stdout.write(JSON.stringify(results));
`;

/** Runs every parity fixture through the source and through the bundle, in each
 *  pinned zone, and throws if they differ. Writes the goldens into `goldenDir`.
 *  One source process and one bundle process per zone, each under that zone's TZ (TA-C02). */
export function checkParity(bundlePath, goldenDir) {
  const sample = JSON.parse(readFileSync(join(repo, 'docs/examples/health-roadmap.sample.json'), 'utf8'));
  rmSync(goldenDir, { recursive: true, force: true });
  mkdirSync(goldenDir, { recursive: true });
  const pairs = [];
  for (const [name, record] of Object.entries(parityFixtures(sample))) {
    const recordPath = join(goldenDir, `${name}.record.json`);
    writeFileSync(recordPath, JSON.stringify(record, null, 2));
    pairs.push(name, recordPath);
  }
  const answers = {};
  for (const [zoneName, tz] of Object.entries(ZONES)) {
    const env = { ...process.env, TZ: tz };
    // One zone's goldens (~273 KB, ~69 KB more per fixture) outgrow the 1 MB default; past it, ENOBUFS names no fixture.
    const maxBuffer = 64 * 1024 * 1024;
    const fromSource = execFileSync(tsx, [join(ios, 'engine/golden.ts'), PINNED_NOW, PINNED_DEVICE, ...pairs], { env, maxBuffer }).toString();
    const fromBundle = execFileSync(process.execPath, ['-e', bundleGolden, bundlePath, PINNED_NOW, PINNED_DEVICE, ...pairs], { env, maxBuffer }).toString();
    answers[zoneName] = { source: JSON.parse(fromSource), bundle: JSON.parse(fromBundle) };
  }
  let count = 0;
  for (let i = 0; i < pairs.length; i += 2) {
    const name = pairs[i];
    for (const [zoneName, tz] of Object.entries(ZONES)) {
      const fromSource = JSON.stringify(answers[zoneName].source[name]);
      if (fromSource !== JSON.stringify(answers[zoneName].bundle[name])) {
        throw new Error(`The bundle and the source disagree on ${name} in ${tz}: rebuild, then look at what esbuild changed.`);
      }
      writeFileSync(join(goldenDir, `${name}.${zoneName}.golden.json`), fromSource);
      count++;
    }
  }
  return count;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const version = process.env.ENGINE_VERSION ? Number(process.env.ENGINE_VERSION) : commitVersion();
  await bundleEngine(engineOut, version);
  const count = checkParity(engineOut, fixtures);
  // The upload decisions table both clients pin (UploadDecisionPinsTests.swift; the web's upload-decisions pins).
  copyFileSync(join(repo, 'packages/health-core/src/__fixtures__/upload-decisions.json'), join(fixtures, 'upload-decisions.json'));
  // The saved-conversation read's case table, generated from chat-turn.ts (ChatThreadReadTableTests.swift; US-52 AC18).
  copyFileSync(join(repo, 'packages/health-core/src/__fixtures__/chat-thread-read-cases.json'), join(fixtures, 'chat-thread-read-cases.json'));
  // The chat turn's case table, checked against chat-turn.ts (ChatTurnTableTests.swift; US-52 AC23).
  copyFileSync(join(repo, 'packages/health-core/src/__fixtures__/chat-turn-cases.json'), join(fixtures, 'chat-turn-cases.json'));
  // The onboarding step rule's table, generated from onboarding-steps.ts (OnboardingStepsTableTests.swift; US-54).
  copyFileSync(join(repo, 'packages/health-core/src/__fixtures__/onboarding-steps-cases.json'), join(fixtures, 'onboarding-steps-cases.json'));
  // The medicine sheet's rules, generated from record-medicine-sheet.ts (MedicineSheetTableTests.swift; US-77).
  copyFileSync(join(repo, 'packages/health-core/src/__fixtures__/medicine-sheet-cases.json'), join(fixtures, 'medicine-sheet-cases.json'));
  // The number boxes' typing widths and readings, generated from health-core (TypedNumberTableTests.swift; US-25 AC33).
  copyFileSync(join(repo, 'packages/health-core/src/__fixtures__/typed-number-cases.json'), join(fixtures, 'typed-number-cases.json'));
  // The iPhone's copied constants (picker bounds, pause, palette), generated from health-core (SharedConstantsTableTests.swift; US-25 AC42).
  copyFileSync(join(repo, 'packages/health-core/src/__fixtures__/shared-constants.json'), join(fixtures, 'shared-constants.json'));
  // The small trend line's range cases, generated from recent-trend.ts (MyDataLayoutTests.swift; US-62 AC8a, US-25 AC43).
  copyFileSync(join(repo, 'packages/health-core/src/__fixtures__/trend-range-cases.json'), join(fixtures, 'trend-range-cases.json'));
  // The document key's cases, generated from document-rows.ts (DocumentKeyTableTests.swift; US-35 AC6, US-25 AC43).
  copyFileSync(join(repo, 'packages/health-core/src/__fixtures__/document-key-cases.json'), join(fixtures, 'document-key-cases.json'));
  // A document's markdown blocks, generated from document-blocks.ts (DocumentBlocksPinTests.swift; US-14 AC17).
  copyFileSync(join(repo, 'packages/health-core/src/__fixtures__/document-blocks-cases.json'), join(fixtures, 'document-blocks-cases.json'));
  // A document's "View original file" table, from document-original.ts (DocumentOriginalTableTests.swift; US-14 AC9).
  copyFileSync(join(repo, 'packages/health-core/src/__fixtures__/document-original-cases.json'), join(fixtures, 'document-original-cases.json'));
  // Each engine producer's failure, generated by engine-failure-cases.test.ts (EngineFailureTableTests.swift; US-25 AC37).
  copyFileSync(join(repo, 'packages/health-core/src/__fixtures__/engine-failure-cases.json'), join(fixtures, 'engine-failure-cases.json'));
  // What a blood pressure's boxes send, generated by pressure-correction-cases.test.ts (BloodPressureTableTests.swift; US-03 AC14).
  copyFileSync(join(repo, 'packages/health-core/src/__fixtures__/pressure-correction-cases.json'), join(fixtures, 'pressure-correction-cases.json'));
  const facts = bundleFacts(engineOut);
  const sidecar = { bridge: bridgeId(), schemaVersion: facts.schemaVersion, version: facts.engineVersion };
  writeFileSync(join(dirname(engineOut), 'health-engine.json'), JSON.stringify(sidecar) + '\n');
  console.log(`engine ${Math.round(readFileSync(engineOut).length / 1024)} KB, version ${version}, bridge ${sidecar.bridge} → ${engineOut}`);
  console.log(`${count} goldens from source, bundle matches each → ${fixtures}`);
}
