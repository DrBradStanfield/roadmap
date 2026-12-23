// Number pins: a test never checks a number by substring of serialized JSON (docs/gotchas.md, 2026-10-23 and 2026-11-11).
// `expect(JSON.stringify(x)).not.toContain('1.9')` fails by chance when a timestamp ("...01.990Z") or an id holds
// the digits; it broke the deploy gate twice. Use numberPaths (packages/health-core/src/number-leak.test-helpers.ts).
// KNOWN lists today's uses. Only growth fails: a rise or a new file. A fall passes, keeps its entry until someone
// tightens it by hand, and prints a note asking for that (Brad 2026-11-28, as in scripts/file-size-ratchet.test.ts).
// Only the toContain form is counted (expect or expect.soft); toMatch and .includes on serialized JSON are the same trap, not counted.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { ROOT } from './file-size-baseline.mjs';

// Uses at the time this test was written, by file. Only ever lower a count or remove a line.
// app/routes/api.chat-privacy.test.ts is not listed: its one pin was changed to numberPaths with this test.
const KNOWN: Record<string, number> = {
  'app/lib/chat-telemetry.server.test.ts': 1,
  'app/lib/product-events.server.test.ts': 3,
  'app/routes/mcp.hosted.test.ts': 1,
  'packages/health-core/src/chat-context.test.ts': 2,
  'packages/health-core/src/instrument-scrub-parity.test.ts': 1,
  'packages/health-core/src/mcp-tools.test.ts': 1,
  'packages/health-core/src/number-leak.test.ts': 1, // shows the old pin's false match, on purpose
  'packages/health-core/src/psa-legacy-anchor.test.ts': 1,
  'widget-src/src/components/UploadModal.review-error.test.tsx': 1,
  'widget-src/src/lib/byok-upload.test.ts': 1,
  'widget-src/src/lib/chat-history-save-report.test.ts': 1,
  'widget-src/src/lib/sentry-ui-breadcrumbs.test.ts': 1,
  'widget-src/src/lib/upload-api.test.ts': 1,
  // The next four read raw stored text, `localStorage.getItem(KEY) ?? ''`.
  'widget-src/src/components/HealthTool.chat-edit-refusals.test.tsx': 3,
  'widget-src/src/components/HealthTool.chat-erase-reply.test.tsx': 5,
  'widget-src/src/components/HealthTool.chat-profile.test.tsx': 1,
  'widget-src/src/components/HealthTool.erase-event-pins.test.tsx': 2,
};

// The 17 JSON.stringify pins KNOWN was made from, copied from their files (a named one with the line that sets its name).
const TODAY = [
  'const payload = JSON.stringify(envelopes);', "expect(payload).toContain('123');",
  "expect(JSON.stringify(result)).not.toContain('4.1');",
  "expect(JSON.stringify(inserts)).not.toContain('4.2');",
  "expect(JSON.stringify(options)).not.toContain('4.2');",
  "expect(JSON.stringify(inserts)).not.toContain('4.2');",
  "expect(JSON.stringify(toolCallEvents())).not.toContain('4.2');",
  "expect(JSON.stringify(context)).not.toContain('9999');",
  "expect(JSON.stringify(context)).not.toContain('2400');",
  "expect(JSON.stringify(out)).not.toContain('3.2');",
  "expect(JSON.stringify((again as { reason: string }).reason)).not.toContain('81');",
  "expect(JSON.stringify(row)).toContain('1.9');",
  "expect(JSON.stringify(cards(file))).not.toContain('10001');",
  "expect(JSON.stringify(context)).not.toContain('3.9');",
  'const logged = JSON.stringify(warn.mock.calls);', "expect(logged).not.toContain('141');",
  "expect(JSON.stringify([reported.message, context])).not.toContain('4.2');",
  'const supplied = JSON.stringify({ breadcrumbs, tags: event.tags, exception: event.exception });', "expect(supplied, '0.4').not.toContain('0.4');",
  "expect(logged).not.toContain('141');",
];

const HELP =
  'Check a number with numberPaths(value, n) from packages/health-core/src/number-leak.test-helpers.ts, ' +
  'not a substring of JSON.stringify or of stored text (parse it and check the value): a timestamp or an id holds the digits now and then (docs/gotchas.md, 2026-11-11).';

const NUMBER = /^-?\d+(\.\d+)?$/;
// Stored text and response bodies are often serialized JSON. A raw `localStorage.getItem(...)`, `sessionStorage.getItem(...)`,
// `readFileSync(...)` or `await res.text()` then holds timestamps and ids the same way (docs/gotchas.md 2026-12-17, 0e9bbe645).
const SERIALIZED_CALLEE = /^(JSON\.stringify|(?:window\.)?(?:localStorage|sessionStorage)\.getItem|(?:fs\.)?readFileSync|.+\.text)$/;
const unwrap = (e: ts.Expression): ts.Expression => {
  let x = e;
  for (;;) {
    if (ts.isNonNullExpression(x) || ts.isParenthesizedExpression(x) || ts.isAwaitExpression(x) || ts.isAsExpression(x)) x = x.expression;
    else if (ts.isBinaryExpression(x) && x.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) x = x.left; // `getItem(KEY) ?? ''`
    else return x;
  }
};
const isStringify = (e: ts.Expression): boolean => { const x = unwrap(e); return ts.isCallExpression(x) && SERIALIZED_CALLEE.test(x.expression.getText()); };

/** Pins in one file: `expect(<JSON>).toContain('<number>')` or `.not.toContain` (`expect.soft` too), where <JSON> is a
 * `JSON.stringify(...)` call, a raw stored-text read (`getItem`, `readFileSync`, `.text()`), or a name some declaration in the
 * file sets to one. Words, dates and plain strings do not count. */
function countNumberPins(source: string, fileName: string): number {
  if (!/JSON\.stringify|getItem|readFileSync|\.text\(/.test(source) || !source.includes('toContain')) return 0;
  const kind = fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : /\.[cm]?ts$/.test(fileName) ? ts.ScriptKind.TS : ts.ScriptKind.JSX;
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, kind);
  const jsonNames = new Set<string>();
  const calls: ts.CallExpression[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && isStringify(node.initializer)) {
      jsonNames.add(node.name.text);
    }
    if (ts.isCallExpression(node)) calls.push(node);
    ts.forEachChild(node, visit);
  };
  visit(file);
  let n = 0;
  for (const call of calls) {
    const callee = call.expression;
    if (!ts.isPropertyAccessExpression(callee) || callee.name.text !== 'toContain' || call.arguments.length !== 1) continue;
    const arg = call.arguments[0];
    if (!(ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)) || !NUMBER.test(arg.text)) continue;
    let target = callee.expression;
    if (ts.isPropertyAccessExpression(target) && target.name.text === 'not') target = target.expression;
    if (!ts.isCallExpression(target) || !['expect', 'expect.soft'].includes(target.expression.getText()) || target.arguments.length < 1) continue;
    const subject = target.arguments[0];
    if (isStringify(subject) || (ts.isIdentifier(subject) && jsonNames.has(subject.text))) n++;
  }
  return n;
}

/** Tracked test files outside ios/. ios/engine has *.test.ts files that vitest runs; they are left out for now, while ios/ is being reworked. */
const testFiles = (): string[] =>
  execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, maxBuffer: 1 << 26 }).toString().split('\0')
    .filter((f) => /\.test\.[cm]?[jt]sx?$/.test(f) && !f.startsWith('ios/') && existsSync(join(ROOT, f)));

const files = (known: Record<string, number>, now: Record<string, number>): string[] =>
  [...new Set([...Object.keys(known), ...Object.keys(now)])].sort();

/** Files with more pins than KNOWN records: a rise, or a new file. These fail. */
function grown(known: Record<string, number>, now: Record<string, number>): string[] {
  const out: string[] = [];
  for (const f of files(known, now)) {
    const was = known[f] ?? 0;
    const is = now[f] ?? 0;
    if (is > was && was === 0) out.push(`${f}: ${is} new JSON-substring number pin(s), and the file is not in KNOWN. ${HELP} If the file was renamed, move its KNOWN line to the new name.`);
    else if (is > was) out.push(`${f}: KNOWN records ${was}, now ${is}. ${HELP}`);
  }
  return out;
}

/** Files with fewer pins than KNOWN records, a removed file included. These pass; the note asks for KNOWN to be tightened by hand. */
function shrunk(known: Record<string, number>, now: Record<string, number>): string[] {
  return files(known, now)
    .filter((f) => (now[f] ?? 0) < (known[f] ?? 0))
    .map((f) => `${f}: KNOWN records ${known[f]}, now ${now[f] ?? 0}. Not a failure: please lower its count in KNOWN in scripts/number-pin-ratchet.test.ts by hand (remove the line at 0).`);
}

const now: Record<string, number> = Object.fromEntries(
  testFiles().map((f) => [f, countNumberPins(readFileSync(join(ROOT, f), 'utf8'), f)] as [string, number]).filter(([, n]) => n > 0),
);

describe('number-pin ratchet (docs/gotchas.md 2026-11-11: use numberPaths)', () => {
  it('the detector finds every pin in use when KNOWN was made (a copy, so a real fix cannot trip it)', () => {
    expect(countNumberPins(TODAY.join('\n'), 'today.test.ts'), 'countNumberPins misses pins it found before: fix it, do not edit KNOWN').toBe(17);
  });

  it('no test file has more JSON-substring number pins than KNOWN records (a fall passes with a note)', () => {
    const notes = shrunk(KNOWN, now);
    if (notes.length) console.log(notes.join('\n'));
    const problems = grown(KNOWN, now);
    expect(problems, problems.join('\n')).toEqual([]);
  });

  it('the growth check on a made-up list: a rise and a new file fail and name numberPaths; a fall or a removed file passes with a note', () => {
    const known = { 'a.test.ts': 2, 'b.test.ts': 1, 'c.test.ts': 1, 'e.test.ts': 3 };
    const now = { 'a.test.ts': 3, 'c.test.ts': 1, 'd.test.ts': 1, 'e.test.ts': 2 };
    expect(grown(known, now)).toEqual([
      `a.test.ts: KNOWN records 2, now 3. ${HELP}`,
      `d.test.ts: 1 new JSON-substring number pin(s), and the file is not in KNOWN. ${HELP} If the file was renamed, move its KNOWN line to the new name.`,
    ]);
    expect(shrunk(known, now)).toEqual([
      'b.test.ts: KNOWN records 1, now 0. Not a failure: please lower its count in KNOWN in scripts/number-pin-ratchet.test.ts by hand (remove the line at 0).',
      'e.test.ts: KNOWN records 3, now 2. Not a failure: please lower its count in KNOWN in scripts/number-pin-ratchet.test.ts by hand (remove the line at 0).',
    ]);
    expect(grown({ 'a.test.ts': 2 }, { 'a.test.ts': 1 })).toEqual([]);
    expect(grown({ 'a.test.ts': 1 }, { 'a.test.ts': 1 })).toEqual([]);
    expect(shrunk({ 'a.test.ts': 1 }, { 'a.test.ts': 1 })).toEqual([]);
  });

  describe('the detector', () => {
    const cases: Array<[string, string, number]> = [
      ['double quotes, a backtick and a negative number', 'expect(JSON.stringify(x)).toContain("1.9"); expect(JSON.stringify(y)).toContain(`-3`);', 2],
      ['expect.soft', "expect.soft(JSON.stringify(x)).not.toContain('4.2');", 1],
      ['a call split over lines', "expect(\n  JSON.stringify({ a: 1 }),\n)\n  .not.toContain(\n    '81',\n  );", 1],
      ['a word', "expect(JSON.stringify(x)).not.toContain('glucose');", 0],
      ['a date', "expect(JSON.stringify(x)).not.toContain('2024-06-01');", 0],
      ['a number with a unit', "expect(JSON.stringify(x)).toContain('6 to 10');", 0],
      ['a plain string', "expect(text).not.toContain('4.2');", 0],
      ['a name not set from JSON.stringify', "const json = render(x);\nexpect(json).not.toContain('4.2');", 0],
      ['a template with a substitution', "expect(JSON.stringify(x)).toContain(`${n}`);", 0],
      ['numberPaths', 'expect(numberPaths(x, 4.2)).toEqual([]);', 0],
      ['raw stored text', "expect(localStorage.getItem(KEY)).not.toContain('3.2');", 1],
      ['raw stored text with ! and a name', "const raw = window.localStorage.getItem(KEY)!;\nexpect(raw).not.toContain('81');", 1],
      ['a file read', "expect(readFileSync(p, 'utf8')).not.toContain('4.2');", 1],
      ['a response body', "expect(await res.text()).not.toContain('4.2');", 1],
      ['sessionStorage, in parentheses with a cast', "expect((sessionStorage.getItem(KEY) as string)).toContain('3.2');", 1],
      ['raw stored text with a ?? fallback', "expect(localStorage.getItem(KEY) ?? '').toContain('3.2');\nconst raw = localStorage.getItem(KEY) ?? '';\nexpect(raw).not.toContain('81');", 2],
      ['a parsed value', "expect(JSON.parse(localStorage.getItem(KEY)!).value).not.toContain('3.2');", 0],
      ['an example inside a string', `const s = "expect(JSON.stringify(x)).toContain('4.2')";`, 0],
    ];
    for (const [name, source, n] of cases) {
      it(`counts ${n} for ${name}`, () => expect(countNumberPins(source, 'snippet.test.ts')).toBe(n));
    }
    it('reads .tsx with JSX in it', () => {
      expect(countNumberPins("render(<div>{a}</div>);\nexpect(JSON.stringify(x)).not.toContain('3.9');", 'snippet.test.tsx')).toBe(1);
    });
  });
});
