import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { fresh, grown } from './explicit-any-baseline.mjs';
import { ROOT } from './file-size-baseline.mjs';
import { optionalCounts } from './exact-optional-baseline.mjs';

it('exactOptionalPropertyTypes errors per shipping engine file never rise (US-64)', () => {
  const files: Record<string, number> = JSON.parse(readFileSync(join(ROOT, 'scripts/exact-optional-baseline.json'), 'utf8'));
  const now = optionalCounts();
  const problems = [grown, fresh].flatMap(check => check(files, now, 'optional property errors', 'Check whether the key can be absent or hold undefined.'));
  expect(problems, problems.join('\n')).toEqual([]);
}, 180000);
