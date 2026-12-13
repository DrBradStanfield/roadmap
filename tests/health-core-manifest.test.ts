// The package exports TypeScript source. No caller needs a local dist build.
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CORE = join(ROOT, 'packages/health-core');
const manifest = JSON.parse(readFileSync(join(CORE, 'package.json'), 'utf8'));

// What the type checker finds for the package name under each tsconfig.
function resolveUnderTsconfig(spec: string, file: string): string | undefined {
  const config = ts.getParsedCommandLineOfConfigFile(join(ROOT, file), {}, {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: (d) => { throw new Error(String(d.messageText)); },
  })!;
  const from = join(ROOT, file.startsWith('widget-src/') ? 'widget-src/src/site-chat.tsx' : 'app/root.tsx');
  const r = ts.resolveModuleName(spec, from, config.options, ts.sys).resolvedModule;
  return r && relative(ROOT, r.resolvedFileName);
}

describe('health-core package manifest', () => {
  it('every entry field names a tracked source file, not a build output', () => {
    for (const field of ['main', 'module', 'types']) {
      if (manifest[field] === undefined) continue;
      expect(manifest[field], field).not.toMatch(/^dist\//);
      expect(existsSync(join(CORE, manifest[field])), `${field}: ${manifest[field]}`).toBe(true);
    }
  });

  it.each(['tsconfig.json', 'tsconfig.server.json', 'widget-src/tsconfig.json'])('US-64 AC24: %s follows the package exports', file => {
    expect(resolveUnderTsconfig('@roadmap/health-core/units', file)).toBe('packages/health-core/src/units.ts');
    // A source alias also admits a file extension that the package does not export.
    expect(resolveUnderTsconfig('@roadmap/health-core/units.ts', file)).toBeUndefined();
  });

  // US-64 AC24: the one-file barrel (index.ts) was every feature's conflict
  // point (110 commits in 30 days, 162 counting merges). Callers import the
  // module that owns the name; with no root entry the barrel cannot come back.
  it('has no package-root entry: a bare @roadmap/health-core import does not resolve', () => {
    expect(manifest.main).toBeUndefined();
    expect(manifest.types).toBeUndefined();
    expect(Object.keys(manifest.exports)).toEqual(['./*']);
    expect(existsSync(join(CORE, 'src/index.ts'))).toBe(false);
  });

  it('keeps no build script for the dist nothing reads', () => {
    expect(manifest.scripts?.build).toBeUndefined();
    expect(manifest.scripts?.dev).toBeUndefined();
    expect(manifest.devDependencies?.tsup).toBeUndefined();
    expect(manifest.scripts?.test).toBe('vitest run');
  });
});
