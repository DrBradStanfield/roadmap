// Writes every file generated from ios/engine/contract.ts (I-2):
//   npx tsx ios/scripts/gen-contract.ts
// the JSON pair (bridge-contract.json, hashed for the bridge id, and bridge-optional.json), the
// neutral contract.schema.json, the app's Swift in HealthRoadmap/Engine/Generated/, and the Kotlin
// a later Android client reads, in android/bridge/generated/.
// contract.test.ts and contract-drift.test.ts fail in CI when a checked-in file differs.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generatedFiles } from '../engine/contract-swift';
import { kotlinFiles } from '../engine/contract-kotlin';

const ios = join(dirname(fileURLToPath(import.meta.url)), '..');
for (const [path, text] of Object.entries(generatedFiles())) {
  mkdirSync(dirname(join(ios, path)), { recursive: true });
  writeFileSync(join(ios, path), text);
}
for (const [path, text] of Object.entries(kotlinFiles())) {
  mkdirSync(dirname(join(ios, '..', path)), { recursive: true });
  writeFileSync(join(ios, '..', path), text);
}
console.log(`wrote ${[...Object.keys(generatedFiles()), ...Object.keys(kotlinFiles())].join(', ')} from contract.ts`);
