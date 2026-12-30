import { readFileSync } from 'node:fs';
import { buildSync } from 'esbuild';
import { expect, it } from 'vitest';

const ALLOWED = {
  'packages/health-core/src/chart-days.ts': 2,
  'packages/health-core/src/english.ts': 2,
  'packages/health-core/src/library/pieces.ts': 1,
  'packages/health-core/src/record-time.ts': 1,
  'packages/health-core/src/units-locale.ts': 1,
  'packages/health-core/src/validation.ts': 1,
};

it('US-83 AC1: only the listed engine files ask the runtime for locale data', () => {
  const { metafile } = buildSync({ entryPoints: ['ios/engine/entry.ts'], bundle: true, write: false, metafile: true });
  const found = Object.fromEntries(Object.keys(metafile.inputs)
    .map((file) => [file, readFileSync(file, 'utf8').match(/\.localeCompare\(|\.toLocale(Date|Time)?String\(|Intl\.\w+\(/g)?.length ?? 0] as const)
    .filter(([file, calls]) => calls > 0 && !file.includes('node_modules')).sort());
  expect(found).toEqual(ALLOWED);
});
