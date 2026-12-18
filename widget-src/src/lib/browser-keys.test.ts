import { basename, resolve } from 'node:path';
import ts from 'typescript';
import { expect, it } from 'vitest';
import { browserKeys } from './browser-keys';

it('US-09 AC85 registers browser storage keys and prefixes for log-off', () => {
  const { local, session } = browserKeys;
  const prefixes = [...local.clearPrefixes, ...session.clearPrefixes];
  const registered = new Set<string>([
    ...local.clear, local.clearLast, ...Object.keys(local.keep), ...session.clear, ...prefixes,
  ]);
  const root = resolve(import.meta.dirname, '../..');
  const files = ts.sys.readDirectory(root, ['.ts', '.tsx', '.js', '.jsx'],
    ['node_modules', '**/*.test.*', '**/*.spec.*'], ['src/**/*', 'standalone/**/*', 'shopify-dev/**/*']);
  expect(files.length, 'the scan found the widget source').toBeGreaterThan(50);
  const program = ts.createProgram(files, { allowJs: true, noLib: true, types: [], noResolve: true, jsx: ts.JsxEmit.ReactJSX });
  const checker = program.getTypeChecker();
  const unknown: string[] = [];

  const forwarded = new Set([
    'storage.ts:key', 'storage.ts:done', 'stamped-storage.ts:key', 'local-storage-adapter.ts:key',
    'useMatrixDraft.ts:storageKey', 'pkce.ts:pkceKey', 'connect.ts:key', 'log-off-session.ts:key',
  ]);

  function known(arg: ts.Expression): boolean {
    const type = checker.getTypeAtLocation(arg);
    if (type.isStringLiteral()) return registered.has(type.value) || prefixes.some(prefix => type.value.startsWith(prefix));
    if (ts.isBinaryExpression(arg) && arg.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const left = checker.getTypeAtLocation(arg.left);
      return left.isStringLiteral() && prefixes.some(prefix => prefix === left.value);
    }
    if (ts.isTemplateExpression(arg)) {
      if (arg.head.text) return prefixes.some(prefix => prefix === arg.head.text);
      const first = checker.getTypeAtLocation(arg.templateSpans[0].expression);
      return first.isStringLiteral() && prefixes.some(prefix => prefix === first.value);
    }
    if (ts.isCallExpression(arg)) {
      const source = checker.getResolvedSignature(arg)?.declaration?.getSourceFile();
      return source?.fileName === resolve(root, 'src/lib/browser-keys.ts');
    }
    if (!ts.isIdentifier(arg)) return false;
    const declaration = checker.getSymbolAtLocation(arg)?.valueDeclaration;
    if (declaration && ts.isVariableDeclaration(declaration) && declaration.initializer) return known(declaration.initializer);
    // Forwarded parameters and loop entries are checked at the calling sites.
    return forwarded.has(basename(arg.getSourceFile().fileName) + ':' + arg.text);
  }

  for (const file of program.getSourceFiles()) {
    function check(node: ts.Node): void {
      if ((ts.isStringLiteralLike(node) || ts.isTemplateHead(node)) && /^(health_roadmap_|hr_)/.test(node.text)
          && node.text !== 'hr_chat_sync' && !registered.has(node.text)) unknown.push(node.text);
      if (ts.isCallExpression(node) && /^(?:.*\.)?(?:[gs]etItem|safe[GS]etItem|[gs]etJson|[gs]etSignIn|writeSignIn|claimRedirectCode|useMatrixDraft)$/.test(node.expression.getText())) {
        const arg = node.arguments[0];
        if (arg && !known(arg)) unknown.push(file.fileName + ' ' + arg.getText());
      }
      ts.forEachChild(node, check);
    }
    check(file);
  }
  expect(unknown, 'Register each key or prefix in browser-keys.ts and choose clear or keep at log-off').toEqual([]);
});
