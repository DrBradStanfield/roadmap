// US-14 AC15: a window that a press opened gives the focus back to the control pressed, not to document.activeElement.
// The test follows each read of activeElement through names, refs, state, helpers and arguments to the places that
// focus an opener. A read that is only compared, searched from or blurred never gets there, so it passes.
// It holds the forms listed below and is no proof. `?.closest()`, `??=` and a default argument slip past.
// It does not follow an opener through a context or a prop of another name. So it does not cover the value
// page's row or the Apple Health, PSA, weight and article links.
import { readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import ts from 'typescript';
import { expect, it } from 'vitest';

const ROOT = resolve(import.meta.dirname, '../../..');
const TAKES_OPENER = ['useModalDialog', 'origin'];
/** File, the code with the read, and why what held the focus is the right place to return to. */
const RIGHT: Array<[string, string, string]> = [
  ['widget-src/src/components/Inbox.tsx', '(settings.checked && question(document.activeElement as HTMLElement))', 'The question opened by itself, or from a line it replaced, so no control is left to return to.'],
  ['widget-src/src/lib/after-jump.ts', 'previous = document.activeElement as HTMLInputElement | null', 'No window: Backspace returns to the box being typed in.'],
];

type Hit = { file: string; line: number; code: string };
function openersRead(sources: Map<string, string>): Hit[] {
  const files = [...sources.keys()];
  const program = ts.createProgram(files, { noLib: true, noResolve: true, types: [], jsx: ts.JsxEmit.Preserve }, {
    ...ts.createCompilerHost({}), fileExists: f => sources.has(f), readFile: f => sources.get(f),
    getSourceFile: (f, target) => sources.has(f) ? ts.createSourceFile(f, sources.get(f)!, target, true) : undefined,
  });
  const checker = program.getTypeChecker();
  // What each name, or function by name, may hold: the reads of activeElement that reach it.
  const held = new Map<ts.Symbol | string, Set<ts.Node>>();
  const hits = new Set<ts.Node>();
  let moved = true;
  const keep = (to: ts.Symbol | string | undefined, reads: ts.Node[]) => {
    if (!to || !reads.length) return;
    const set = held.get(to) ?? new Set();
    for (const r of reads) if (!set.has(r)) { set.add(r); moved = true; }
    held.set(to, set);
  };
  const symbol = (n: ts.Node) => checker.getSymbolAtLocation(n);
  const calleeName = (c: ts.CallExpression) => ts.isPropertyAccessExpression(c.expression) ? c.expression.name.text : c.expression.getText();

  function reads(e: ts.Node | undefined): ts.Node[] {
    if (!e) return [];
    if (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e)) return reads(e.expression);
    if (ts.isPropertyAccessExpression(e)) return e.name.text === 'activeElement' ? [e] : e.name.text === 'current' ? reads(e.expression) : [];
    if (ts.isIdentifier(e)) return [...held.get(symbol(e)!) ?? []];
    if (ts.isConditionalExpression(e)) return [...reads(e.whenTrue), ...reads(e.whenFalse)];
    if (ts.isBinaryExpression(e)) return /^(\?\?|\|\||&&|=)$/.test(e.operatorToken.getText()) ? [...reads(e.left), ...reads(e.right)] : [];
    if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) return returned(e);
    if (ts.isCallExpression(e)) return [...held.get(calleeName(e)) ?? [], ...(/^use(State|Ref|Memo)$/.test(calleeName(e)) ? reads(e.arguments[0]) : [])];
    return [];
  }
  function returned(f: ts.FunctionLikeDeclaration): ts.Node[] {
    if (!f.body || !ts.isBlock(f.body)) return reads(f.body);
    const found: ts.Node[] = [];
    const look = (n: ts.Node): void => { if (ts.isReturnStatement(n)) found.push(...reads(n.expression)); if (!ts.isFunctionLike(n)) ts.forEachChild(n, look); };
    ts.forEachChild(f.body, look);
    return found;
  }
  function named(name: string, f: ts.FunctionLikeDeclaration) {
    keep(name, returned(f));
    f.parameters.forEach((p, i) => keep(symbol(p.name), [...held.get(`${name}#${i}`) ?? []]));
  }
  function visit(n: ts.Node): void {
    if (ts.isVariableDeclaration(n) && n.initializer) {
      if (ts.isIdentifier(n.name)) {
        if (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer)) named(n.name.text, n.initializer);
        else keep(symbol(n.name), reads(n.initializer));
      } else for (const [i, part] of n.name.elements.entries()) if (ts.isBindingElement(part)) {
        if (ts.isArrayBindingPattern(n.name) ? i === 0 : (part.propertyName ?? part.name).getText() === 'activeElement')
          keep(symbol(part.name), ts.isArrayBindingPattern(n.name) ? reads(n.initializer) : [part]);
      }
    }
    if (ts.isFunctionDeclaration(n) && n.name) named(n.name.text, n);
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken)
      keep(symbol(ts.isPropertyAccessExpression(n.left) && n.left.name.text === 'current' ? n.left.expression : n.left), reads(n.right));
    if (ts.isCallExpression(n)) {
      if (TAKES_OPENER.includes(calleeName(n))) reads(n.arguments[0]).forEach(r => hits.add(r));
      else n.arguments.forEach((a, i) => keep(`${calleeName(n)}#${i}`, reads(a)));
      const state = symbol(n.expression)?.valueDeclaration?.parent; // setOpener(x) fills opener
      if (state && ts.isArrayBindingPattern(state) && ts.isBindingElement(state.elements[0])) keep(symbol(state.elements[0].name), reads(n.arguments[0]));
      if (ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === 'focus') reads(n.expression.expression).forEach(r => hits.add(r));
    }
    if ((ts.isPropertyAssignment(n) || ts.isJsxAttribute(n)) && n.name.getText() === 'opener')
      reads(n.initializer && ts.isJsxExpression(n.initializer) ? n.initializer.expression : n.initializer).forEach(r => hits.add(r));
    if (ts.isShorthandPropertyAssignment(n) && n.name.text === 'opener') held.get(checker.getShorthandAssignmentValueSymbol(n)!)?.forEach(r => hits.add(r));
    ts.forEachChild(n, visit);
  }
  while (moved) { moved = false; files.forEach(f => visit(program.getSourceFile(f)!)); }
  return [...hits].map(r => {
    const source = r.getSourceFile();
    const line = source.getLineAndCharacterOfPosition(r.getStart()).line;
    return { file: source.fileName, line: line + 1, code: source.text.split('\n')[line].trim() };
  });
}

it('US-14 AC15 no window takes its opener from document.activeElement', () => {
  const paths = ts.sys.readDirectory(resolve(ROOT, 'widget-src'), ['.ts', '.tsx'], ['**/*.test.*', '**/*.test-helpers.*', 'src/testing'], ['src/**/*', 'standalone/**/*']);
  const sources = new Map(paths.map(p => [relative(ROOT, p), readFileSync(p, 'utf8')] as const)
    .filter(([, text]) => /activeElement|useModalDialog|opener|\.focus\(/.test(text)));
  expect([...sources.keys()]).toEqual(expect.arrayContaining(['widget-src/src/lib/use-dialog.ts', 'widget-src/standalone/backend-picker.tsx']));
  const hits = openersRead(sources);
  const excused = (h: Hit) => RIGHT.some(([file, code]) => h.file === file && h.code.includes(code));
  expect(hits.filter(h => !excused(h)).map(h => `${h.file}:${h.line} returns the focus to document.activeElement: ${h.code}\n` +
    "  Safari does not focus a clicked button. Pass the click's e.currentTarget, or null if that button leaves with the click.\n" +
    '  Only a window that opens by itself, or a key that returns to the box being typed in, may keep this read. List it in RIGHT with the reason.').join('\n')).toBe('');
  expect(RIGHT.filter(([file, code]) => !hits.some(h => h.file === file && h.code.includes(code))), 'No longer needed in RIGHT. Delete the line.').toEqual([]);
});

const caught = (code: string) => openersRead(new Map([['a.tsx', code]])).length;
it.each([
  'useModalDialog(document.activeElement as HTMLElement)',
  'const [opener] = useState(() => document.activeElement as HTMLElement); opener.focus();',
  'const before = document.activeElement; const end = () => { const back = before ?? row; back?.focus(); };',
  'const ref = useRef(null); ref.current = document.activeElement; useModalDialog(ref.current);',
  'const [was, setWas] = useState(null); setWas(document.activeElement); useModalDialog(was);',
  'const { activeElement } = document; useModalDialog(activeElement);',
  'function holder() { return document.activeElement; } useModalDialog(holder());',
  'const show = (from) => useModalDialog(from); show(document.activeElement);',
  'const v = <Sheet opener={document.activeElement}/>;',
  'open({ opener: pressed || document.activeElement });',
  'const opener = document.activeElement; open({ opener });',
  'enter({ from: origin(from ?? document.activeElement) });',
])('US-14 AC15 stops %s', code => { expect(caught(code)).toBe(1); });
it.each([
  'useModalDialog(e.currentTarget); const now = document.activeElement; if (now === document.body) title.focus();',
  'const focused = document.activeElement; if (body.contains(focused)) focused.blur();',
  "last = { table: document.activeElement?.closest('.grid') }; last.table.focus();",
  'step({ focus: document.activeElement });',
])('US-14 AC15 passes %s', code => { expect(caught(code)).toBe(0); });
