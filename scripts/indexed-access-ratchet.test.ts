import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { fresh, grown } from './explicit-any-baseline.mjs';
import { ROOT } from './file-size-baseline.mjs';
import { indexedCounts } from './indexed-access-baseline.mjs';

it('noUncheckedIndexedAccess errors per shipping engine file never rise (US-64)', () => {
  const files: Record<string, number> = JSON.parse(readFileSync(join(ROOT, 'scripts/indexed-access-baseline.json'), 'utf8'));
  const now = indexedCounts();
  const problems = [grown, fresh].flatMap(check => check(files, now, 'indexed access errors', 'Check the missing item.'));
  expect(problems, problems.join('\n')).toEqual([]);
}, 180000);
