// US-64 AC52: no production file loads itself through its imports. In a loop, which file is entered first decides
// whether a top-level value exists yet (docs/gotchas/build.md, "Validation import failed at load").
// An edge is anything that loads another file: a static import or re-export, or an import() outside every function.
// `import type` is erased before the code runs, and an import() inside a function runs after both files have loaded.
import { existsSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { ROOT, productionFiles } from './file-size-baseline.mjs';

const CORE = '@roadmap/health-core/';

/** The specifiers a file loads as it starts. */
function loads(file: string, source: string): string[] {
  const found: string[] = [];
  const namesOnlyTypes = (names: ts.Node | undefined) =>
    !!names && (ts.isNamedImports(names) || ts.isNamedExports(names)) && names.elements.every((n) => n.isTypeOnly);
  const visit = (node: ts.Node): void => {
    if (ts.isFunctionLike(node)) return;
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.importClause;
      if (!clause?.isTypeOnly && (clause?.name || !namesOnlyTypes(clause?.namedBindings))) found.push(node.moduleSpecifier.text);
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      if (!node.isTypeOnly && !namesOnlyTypes(node.exportClause)) found.push(node.moduleSpecifier.text);
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && ts.isStringLiteralLike(node.arguments[0])) {
      found.push(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(file, source, { languageVersion: ts.ScriptTarget.Latest, jsDocParsingMode: ts.JSDocParsingMode.ParseNone }));
  return found;
}

/** Each file's loaded files, and the repo imports that lead to no file, which would hide a loop. */
function graphOf(sources: Map<string, string>, onDisk: (path: string) => boolean) {
  const graph = new Map<string, string[]>();
  const lost: string[] = [];
  for (const [file, source] of sources) {
    const edges = loads(file, source).filter((spec) => /^\.|^@roadmap\//.test(spec)).flatMap((spec) => {
      const path = (spec.startsWith(CORE) ? `packages/health-core/src/${spec.slice(CORE.length)}` : posix.join(posix.dirname(file), spec)).replace(/\?.*$/, '');
      const paths = ['', '.ts', '.tsx', '.mjs', '.js', '/index.ts', '/index.tsx'].map((end) => path + end);
      const target = paths.find((p) => sources.has(p));
      if (!target && !paths.some(onDisk)) lost.push(`${file}: ${spec}`);
      return target ?? [];
    });
    graph.set(file, edges);
  }
  return { graph, lost };
}

/** One line per import that closes a loop: the files in load order, back to the first. */
function loops(graph: Map<string, string[]>): string[] {
  const found: string[] = [], path: string[] = [], done = new Set<string>();
  const visit = (file: string): void => {
    const at = path.indexOf(file);
    if (at >= 0) found.push([...path.slice(at), file].join(' -> '));
    if (at >= 0 || done.has(file)) return;
    path.push(file);
    graph.get(file)?.forEach(visit);
    path.pop();
    done.add(file);
  };
  [...graph.keys()].forEach(visit);
  return found;
}

describe('import loops (US-64 AC52)', () => {
  it('no production file loads itself through its imports', () => {
    const files = productionFiles(() => 0).map(([f]) => String(f)).filter((f) => !f.endsWith('.swift'));
    const { graph, lost } = graphOf(new Map(files.map((f) => [f, readFileSync(join(ROOT, f), 'utf8')])), (p) => existsSync(join(ROOT, p)));
    expect(lost, 'imports this guard cannot follow').toEqual([]);
    expect(graph.get('widget-src/src/lib/storage.ts')).toContain('packages/health-core/src/validation.ts');
    const help = 'Import loop. Move the shared constant or function to the file that needs nothing back, or write `import type` if only a type is used:';
    expect(loops(graph), [help, ...loops(graph)].join('\n')).toEqual([]);
  });

  const back = (line: string) => ({ 'a.ts': "import { b } from './b';", 'b.ts': line });
  const cases: Array<[string, Record<string, string>, string[]]> = [
    ['two files', back("import { a } from './a';"), ['a.ts -> b.ts -> a.ts']],
    ['four files', { 'a.ts': "import './b';", 'b.ts': "import c from './c';", 'c.ts': "import * as d from './d';", 'd.ts': "import { a } from './a';" }, ['a.ts -> b.ts -> c.ts -> d.ts -> a.ts']],
    ['a loop behind another file', { 'a.ts': "import './b';", 'b.ts': "import './c';", 'c.ts': "import './b';" }, ['b.ts -> c.ts -> b.ts']],
    ['a re-export', back("export { a } from './a';"), ['a.ts -> b.ts -> a.ts']],
    ['one value among types', back("import { type A, a } from './a';"), ['a.ts -> b.ts -> a.ts']],
    ['a default import beside types', back("import a, { type A } from './a';"), ['a.ts -> b.ts -> a.ts']],
    ['an import() that runs at load', back("const a = await import('./a');"), ['a.ts -> b.ts -> a.ts']],
    ['the health-core package name', { 'packages/health-core/src/x.ts': "import '../../../w';", 'w.ts': "import '@roadmap/health-core/x';" }, ['packages/health-core/src/x.ts -> w.ts -> packages/health-core/src/x.ts']],
    ['an import() inside a function: no loop', back("const load = () => import('./a');"), []],
    ['types only: no loop', back("import type { A } from './a'; import { type B } from './a'; export type { C } from './a'; export { type D } from './a';"), []],
    ['a shared file reached twice: no loop', { 'a.ts': "import './b'; import './c';", 'b.ts': "import './c';", 'c.ts': '' }, []],
  ];
  it.each(cases)('%s', (_name, files, expected) => {
    const { graph, lost } = graphOf(new Map(Object.entries(files)), () => false);
    expect([loops(graph), lost]).toEqual([expected, []]);
  });

  it('names an import that leads to no file', () => {
    expect(graphOf(new Map([['a.ts', "import './gone';"]]), () => false).lost).toEqual(['a.ts: ./gone']);
  });
});
