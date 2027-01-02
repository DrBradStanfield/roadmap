/**
 * US-12 AC34: package.json names every health-core module that acts as it loads. A build drops any other module
 * whose exports nobody uses, and what it did on loading goes with it, with no error.
 */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const SRC = dirname(fileURLToPath(import.meta.url));
const LISTED: string[] = JSON.parse(readFileSync(join(SRC, '../package.json'), 'utf8')).sideEffects;
/** Statements that act on loading but stay inside their own file: they compare types, or fill a table of their own that only their exports read. */
const EXCUSED: Record<string, string[]> = {
  './src/lab-extraction-units.ts': [
    `for (const metric of Object.keys(CORE_METRIC_ALIASES) as MetricType[]) {
      CORE_NAME_INDEX.set(foldName(metric), metric);
      for (const alias of [...CORE_METRIC_ALIASES[metric], ...(RESOLVER_ONLY_ALIASES[metric] ?? [])]) CORE_NAME_INDEX.set(foldName(alias), metric);
    }`,
  ],
  './src/library/figures/waist-height.ts': [
    `for (const sign of [-1, 1]) {
      body.push(
        band(side(sign, [[0.09, 0.27], [0.117, 0.32], [0.126, 0.40], [0.14, 0.53]]),
          side(sign, [[0.1, 0.24], [0.15, 0.29], [0.166, 0.40], [0.178, 0.53]])),
        ellipse([fine(x + sign * 0.159), 0.555], 0.022, 0.025),
        band(side(sign, [[0.008, 0.56], [0.012, 0.75], [0.018, 0.915]]),
          side(sign, [[0.108, 0.54], [0.09, 0.75], [0.066, 0.915]])),
        ellipse([fine(x + sign * 0.05), fine(ground - 0.015)], 0.042, 0.015),
      );
    }`,
    `for (let n = 1; ground - n * tickGap > half + tabClearance; n++) {
      const y = fine(ground - n * tickGap);
      ticks.push({
        name: 'tick-' + n, shapes: [line([left, y], [fine(left + (n % 5 ? 0.012 : 0.022)), y])],
        stroke: { colour: 'tick', width: 0.0028, round: false },
        opacity: appears(fine((ground - y + tabClearance) / (ground - half)), 0.8, 'rise'),
      });
    }`,
  ],
  './src/upload-schema.ts': [
    `pin<Same<z.infer<typeof UPLOAD_STATE>, UploadState>>();`,
    `pin<Same<z.infer<typeof UPLOAD_EVENT>, Exclude<UploadEvent, { type: 'alreadyRead' | 'fitsShown' } | { reason: 'heic' }>>>();`,
    `pin<Same<z.infer<typeof UPLOAD_EFFECT>, UploadEffect>>();`,
    `pin<Same<z.infer<typeof change>, ChoiceChange>>();`,
    `pin<Same<z.infer<typeof choices>, FileChoices>>();`,
    `pin<Same<z.infer<typeof failure>, UploadFailure>>();`,
    `pin<Same<z.infer<typeof VALUE>, ExtractedValue>>();`,
    `pin<Same<z.infer<typeof ADDITIONAL>, AdditionalLabValue>>();`,
    `pin<Same<z.infer<typeof REFUSED>, RefusedLabValue>>();`,
    `pin<Same<z.infer<typeof DOCUMENT>, DocumentResult>>();`,
  ],
};
const DECLARES = [ts.isVariableStatement, ts.isFunctionDeclaration, ts.isClassDeclaration, ts.isEnumDeclaration,
  ts.isInterfaceDeclaration, ts.isTypeAliasDeclaration, ts.isExportDeclaration];
/** The text without line breaks, spaces and trailing commas, so a reformat changes nothing. */
const plain = (code: string) => code.replace(/\s+/g, '').replace(/,(?=[)\]}])/g, '');
/** The top-level statements that are no declaration (a call, an assignment, an if, a loop, a try), and the imports for their effect alone. */
function acting(code: string): string[] {
  const file = ts.createSourceFile('m.ts', code, ts.ScriptTarget.Latest);
  return file.statements.filter((s) => ts.isImportDeclaration(s) ? !s.importClause : !DECLARES.some((is) => is(s)))
    .map((s) => plain(s.getText(file)));
}

describe('US-12 AC34: the modules that act on loading', () => {
  it('are the ones package.json lists; any other statement that acts is excused by its own text', () => {
    const files = (readdirSync(SRC, { recursive: true }) as string[]).filter((f) => /\.ts$/.test(f) && !/\.(test|test-helpers|d)\.ts$/.test(f));
    expect(files.length).toBeGreaterThan(200);
    const found = files.flatMap((f) => {
      const path = `./src/${f}`;
      const statements = acting(readFileSync(join(SRC, f), 'utf8'));
      return LISTED.includes(path) ? (statements.length ? [path] : []) : statements.map((s) => `${path}: ${s}`);
    });
    const excused = Object.entries(EXCUSED).flatMap(([path, statements]) => statements.map((s) => `${path}: ${plain(s)}`));
    expect(found.sort(), 'a module that changes anything outside itself as it loads belongs in "sideEffects" in packages/health-core/package.json; a statement that only fills its own file\'s table or compares types belongs in EXCUSED here, word for word, and leaves EXCUSED when it changes or goes (docs/gotchas/build.md, "Unlisted load-time code vanished from the build")')
      .toEqual([...LISTED, ...excused].sort());
  });

  it('are seen by the check (the control)', () => {
    const seen = (code: string) => acting(code).length;
    expect([`config({});`, `import './zod';`, `globalThis.x = 1;`, `if (!x) { globalThis.x = 1; }`, `for (const k of keys) register(k);`].map(seen)).toEqual([1, 1, 1, 1, 1]);
    expect([`export const a = f();`, `import { z } from './zod';`].map(seen)).toEqual([0, 0]);
    expect(acting(`fill(\n  a,\n  [1, 2],\n);`)).toEqual(acting(`fill(a, [1, 2]);`));
  });
});
