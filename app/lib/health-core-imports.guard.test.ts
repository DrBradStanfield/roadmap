/**
 * US-64 AC46: server code deep-imports health-core (`../../packages/health-core/src/...`). The Fly
 * Docker build has no workspace symlink, so an `@roadmap/health-core` import passes every local check
 * and breaks only at deploy. The repo-root `*.mjs` files the image runs with no build step
 * (instrument.server.mjs and its two siblings) are held too. Test and `.test-helpers.` files are
 * exempt: they run under vitest through the workspace link, never in the image. A comment or string shaped like an import counts: reword it.
 * A source scan guards against accident, not intent: string building can get past it.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { generatedFiles, productionFiles, ROOT } from '../../scripts/file-size-baseline.mjs';

describe('US-64 AC46: server code imports health-core by relative path', () => {
  it('no production file under app/, and no repo-root .mjs, imports @roadmap/health-core', () => {
    const packageImport = /\b(?:from|import|require)\s*\(?\s*['"`]@roadmap\/health-core\b/;
    // instrument-scrub.mjs is generated, so the file-size walker skips it; the image still runs it.
    const files = [...productionFiles().map(([f]: [string, number]) => f), ...generatedFiles()].filter((f: string) => (f.startsWith('app/') && !f.includes('.test-helpers.')) || /^[^/]+\.mjs$/.test(f));
    expect(files.length).toBeGreaterThan(50);
    expect(files).toEqual(expect.arrayContaining(['instrument.server.mjs', 'instrument-scrub.mjs', 'instrument-self-report.mjs']));
    expect(files.filter((f: string) => packageImport.test(readFileSync(join(ROOT, f), 'utf8')))).toEqual([]);
  });
});
