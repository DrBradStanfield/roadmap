// What Node answers for the bundled engine, for the phone's parity tests to match. Usage: engine-answers.ts <outDir>
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = join(dirname(fileURLToPath(import.meta.url)), '../..');
// The golden records' module finds the sample from __dirname, which an ES module does not have.
Object.assign(globalThis, { __dirname: join(repo, 'ios/engine') });
const { chatRecords } = await import('../../packages/health-core/src/chat-records.test-helpers');
const { cases, records } = await import('./engine-cases');

const out = process.argv[2];
if (!out) throw new Error('Usage: engine-answers.ts <outDir>');
const engine = join(repo, 'ios/HealthRoadmap/Engine/health-engine.js');
const pins = join(repo, 'android/app/src/androidTest/assets/pins.js');

const PLACES = [
  { name: 'utc', zone: 'UTC', locale: 'en-US' },
  { name: 'auckland', zone: 'Pacific/Auckland', locale: 'en-US' },
  { name: 'newYork', zone: 'America/New_York', locale: 'en-US' },
  { name: 'en-NZ', zone: 'Pacific/Auckland', locale: 'en-NZ' },
  { name: 'de-DE', zone: 'UTC', locale: 'de-DE' },
  { name: 'ar-EG', zone: 'UTC', locale: 'ar-EG' },
];

rmSync(out, { recursive: true, force: true });
for (const folder of ['records', 'answers']) mkdirSync(join(out, folder), { recursive: true });
for (const [name, record] of Object.entries(records)) writeFileSync(join(out, 'records', `${name}.json`), JSON.stringify(record));
writeFileSync(join(out, 'chat-records.json'), JSON.stringify(chatRecords()));
writeFileSync(join(out, 'cases.json'), JSON.stringify(cases));
writeFileSync(join(out, 'places.json'), JSON.stringify(PLACES));
copyFileSync(engine, join(out, 'answered-engine.js'));
for (const { name, zone, locale } of PLACES) {
  const env = { ...process.env, TZ: zone, LC_ALL: `${locale.replace('-', '_')}.UTF-8` };
  execFileSync(process.execPath, [join(repo, 'android/scripts/node-answers.mjs'), engine, pins, out, name, locale], { env, stdio: 'inherit' });
}
console.log(`${cases.length} cases in ${PLACES.length} places → ${out}`);
