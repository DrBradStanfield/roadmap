/**
 * The iPhone engine (ios/engine/*.ts) is the bundle the app runs and the one
 * shipped over the air. esbuild (ios/scripts/build-engine.mjs) and vitest strip
 * types without checking them, and none of CI's tsc projects (widget-src,
 * health-core, tsconfig.server.json) includes ios/engine, so a type error there
 * reached the phone unseen. Housekeeping (no user-facing behaviour): this pins
 * the CI step and that its project covers every engine file.
 */
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { isProductionPath } from '../scripts/file-size-baseline.mjs';
import { checks } from '../scripts/typecheck-all.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ci = readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8')
  .split('\n')
  .filter((l) => !l.trim().startsWith('#'));
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));

describe('CI type-checks the iPhone engine', () => {
  it('package.json typecheck:engine runs tsc on tsconfig.engine.json', () => {
    expect(pkg.scripts['typecheck:engine']).toBe('tsc --noEmit -p tsconfig.engine.json');
  });

  it('ci.yml runs typecheck:all, which includes the engine project', () => {
    expect(ci.some((l) => /^\s*- run: npm run typecheck:all\s*$/.test(l))).toBe(true);
    expect(pkg.scripts['typecheck:all']).toBe('node scripts/typecheck-all.mjs');
    expect(['tsc', ...checks.engine.slice(1)].join(' ')).toBe(pkg.scripts['typecheck:engine']);
  });

  it.each(['ios/engine', 'packages/health-core/src'])('checks every %s file and requires indexed checks in shipping code (US-64 AC58)', folder => {
    function project(config: string) {
      const file = join(ROOT, config);
      const read = ts.readConfigFile(file, ts.sys.readFile);
      expect(read.error).toBeUndefined();
      const parsed = ts.parseJsonConfigFileContent(read.config, ts.sys, dirname(file), undefined, file);
      expect(parsed.errors).toEqual([]);
      return { files: new Set(parsed.fileNames.map(f => resolve(f))), options: parsed.options };
    }
    const shipping = project(folder === 'ios/engine' ? 'tsconfig.engine.json' : 'packages/health-core/tsconfig.json');
    const tests = project(folder === 'ios/engine' ? 'tsconfig.engine-tests.json' : 'packages/health-core/tsconfig.tests.json');
    expect(shipping.options.noUncheckedIndexedAccess).toBe(true);
    const files = readdirSync(join(ROOT, folder), { recursive: true }).filter(f => f.endsWith('.ts'));
    expect(files).toContain(folder === 'ios/engine' ? 'entry.ts' : 'merge.ts');
    for (const f of files) {
      const path = join(folder, f);
      const required = isProductionPath(path) && path !== 'ios/engine/golden.ts' ? shipping : tests;
      expect(required.files.has(join(ROOT, path)), path).toBe(true);
    }
  });
});

describe('US-64 AC56: CI type-checks the tools, the scripts and the build settings', () => {
  it('tsconfig.tools.json covers each of their .ts files, tests aside', () => {
    const file = join(ROOT, 'tsconfig.tools.json');
    const parsed = ts.parseJsonConfigFileContent(ts.readConfigFile(file, ts.sys.readFile).config, ts.sys, ROOT, undefined, file);
    expect(parsed.errors).toEqual([]);
    const covered = new Set(parsed.fileNames.map((f) => resolve(f)));
    const wanted = execFileSync('git', ['ls-files', 'tools/*.ts', 'scripts/*.ts', '*.config.ts', '*vite.config.*.ts', 'widget-src/vite.shared.ts'], { cwd: ROOT, encoding: 'utf8' })
      .split('\n').filter((f) => f && !f.endsWith('.test.ts') && !f.startsWith('demo-video/'));
    for (const f of ['tools/edit-record.ts', 'scripts/rebuild-blog-index.ts', 'vite.config.ts', 'vitest.config.ts', 'widget-src/vite.config.widgets.ts']) expect(wanted).toContain(f);
    expect(wanted.filter((f) => !covered.has(join(ROOT, f)))).toEqual([]);
  });

  // Where x.test.ts and x.test.tsx stand side by side, a wildcard takes only the first: name the other under "files".
  it('tsconfig.server-tests.json covers every .ts and .tsx file in app/, tests included', () => {
    const file = join(ROOT, 'tsconfig.server-tests.json');
    const parsed = ts.parseJsonConfigFileContent(ts.readConfigFile(file, ts.sys.readFile).config, ts.sys, ROOT, undefined, file);
    expect(parsed.errors).toEqual([]);
    const covered = new Set(parsed.fileNames.map((f) => resolve(f)));
    const wanted = execFileSync('git', ['ls-files', 'app/*.ts', 'app/*.tsx'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);
    expect(wanted).toContain('app/routes/app.ab-testing.test.tsx');
    expect(wanted.filter((f) => !covered.has(join(ROOT, f)))).toEqual([]);
  });
});
