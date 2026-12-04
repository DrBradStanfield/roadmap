/**
 * US-64 AC46: server code deep-imports health-core (`../../packages/health-core/src/...`). The Fly
 * Docker build has no workspace symlink, so an `@roadmap/health-core` import passes every local check
 * and breaks only at deploy. Test files are exempt: they run under vitest's alias, never in the image.
 * A source scan guards against accident, not intent: string building can get past it.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { productionFiles, ROOT } from '../../scripts/file-size-baseline.mjs';

describe('US-64 AC46: app/ imports health-core by relative path', () => {
  it('no production file under app/ imports @roadmap/health-core', () => {
    const packageImport = /\b(?:from|import|require)\s*\(?\s*['"`]@roadmap\/health-core\b/;
    const files = productionFiles().map(([f]: [string, number]) => f).filter((f: string) => f.startsWith('app/'));
    expect(files.length).toBeGreaterThan(50);
    expect(files.filter((f: string) => packageImport.test(readFileSync(join(ROOT, f), 'utf8')))).toEqual([]);
  });
});
