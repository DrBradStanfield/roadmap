/**
 * US-64 AC46: the cross-origin allow-list is exactly the two front doors, with no wildcard and no
 * local origin (localhost is never approved, Brad 2026-06-10), and no app file answers `*`.
 * A source scan guards against accident, not intent: string building can get past it.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { productionFiles, ROOT } from '../../scripts/file-size-baseline.mjs';
import { ALLOWED_ORIGINS } from './local-first-route.server';

describe('US-64 AC46: the CORS allow-list', () => {
  it('is exactly the two front doors: adding or removing one is a change to this test', () => {
    expect([...ALLOWED_ORIGINS].sort()).toEqual(['https://drbradstanfield.github.io', 'https://drstanfield.com']);
  });

  it('holds no wildcard and no local origin', () => {
    const bad = [...ALLOWED_ORIGINS].filter((o) => /\*|localhost|127\.0\.0\.1|\[::1\]/i.test(o) || !o.startsWith('https://'));
    expect(bad).toEqual([]);
  });

  it('no production file under app/ sets Access-Control-Allow-Origin to *', () => {
    const star = /Access-Control-Allow-Origin['"`]?\s*[:,]\s*['"`]\*/i;
    const files = productionFiles().map(([f]: [string, number]) => f).filter((f: string) => f.startsWith('app/'));
    expect(files.filter((f: string) => star.test(readFileSync(join(ROOT, f), 'utf8')))).toEqual([]);
  });
});
