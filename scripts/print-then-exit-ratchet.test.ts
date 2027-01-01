// US-64 AC61: a tool finishes its printed answer before it ends. A pipe takes about 64 KB at once, Node sends the rest later, and
// process.exit drops it, with exit code 0 (docs/gotchas/mcp.md, "Piped get plan output truncated"). stderr is cut the same way.
// The code is parsed, not run, so where the printing happens makes no difference: every process.exit with 0 or a worked-out code counts.
// A fixed code from 1 up may come straight after a direct call that writes to stderr, or first in its function: that is a refusal. After anything else it counts.
// Not seen: an answer printed earlier than that, or by the caller; an exit inside a catch or a loop that printed earlier;
// `a(), process.exit(1)`; a long report on stderr before a fixed code; a writeSync to another file;
// `exit` without `process.` before it (`process['exit']`, a cast, an import), or either name under another one; other ways to end a
// process; a program inside a string; test files, .sh and workflow files; .claude/hooks, which print one short verdict.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { expect, it, vi } from 'vitest';
import { ROOT } from './file-size-baseline.mjs';

const SHAPE = 'shape only, no loss shown';
const NOT_TRIED = 'shape only, not tried: it needs a key, Docker or a live service';
/** Today's uses. Only ever take a line out: a new use fails, and so does a line whose use is gone (as EXCUSED in tools/doi-record.test.ts). */
const LISTED: Array<[file: string, code: string, why: string]> = [
  ['app/entry.server.tsx', 'process.exit(0)', 'the server must be ended, after one short line'],
  ['docs/chatgpt-review/build-plugin-zip.mjs', 'process.exit(1)', 'loses text only with very many faults: with 2,000 made-up ones a late reader got 65,529 of 124,893 bytes'],
  ['docs/chatgpt-review/build-plugin-zip.mjs', 'process.exit(0)', SHAPE],
  ['docs/chatgpt-review/demo/upload-video.mjs', 'process.exit(0)', NOT_TRIED],
  ['ios/scripts/sign-engine.mjs', 'process.exit(0)', SHAPE],
  ['scripts/build-master-html.mjs', 'process.exit(1)', 'loses text only with very many faults: with 1,000 made-up ones a late reader got 65,535 of 107,786 bytes'],
  ['scripts/test-all-locked.mjs', 'process.exit(1)', 'one line on stderr, printed before the lock is released'],
  ['scripts/test-all-locked.mjs', 'process.exit(exitCode ?? code ?? (sig ? 128 + (os.constants.signals[sig] ?? 0) : 1))', 'vitest has ended and wrote its own output'],
  ['tools/anthropic-spend.mjs', 'process.exit(await main(process.argv.slice(2)))', NOT_TRIED],
  ['tools/check-newer-model.ts', 'process.exit(code)', NOT_TRIED],
  ['tools/database-rules-check.mjs', 'process.exit(0)', NOT_TRIED],
  ['tools/edit-record.ts', 'process.exit(code)', SHAPE],
  ['tools/flake-watch.mjs', 'process.exit(code)', SHAPE],
  ['tools/knowledge-lint.ts', 'process.exit(code)', SHAPE],
  ['tools/mcp-reviewer-check.mjs', "process.exit(result === 'ok' ? 0 : 1)", NOT_TRIED],
  ['tools/mcp-reviewer-token.ts', 'process.exit(status)', NOT_TRIED],
  ['tools/mcp-server.ts', 'process.exit(0)', 'the reader has closed stdout: nobody is left to read'],
  ['tools/mcp-server.ts', 'process.exit(code)', 'only after one line on stderr'],
  ['tools/mutation-report.mjs', 'process.exit(main(process.argv.slice(2)))', SHAPE],
  ['tools/next-ac.mjs', 'process.exit(r.code)', SHAPE],
  ['tools/router-gate.ts', 'process.exit(code)', NOT_TRIED],
  ['tools/test-chatbot-matching-setup.ts', 'process.exit(0)', SHAPE],
  ['tools/test-chatbot-matching-setup.ts', 'process.exit(0)', SHAPE],
  ['tools/test-classifier.ts', 'process.exit(1)', NOT_TRIED],
  ['tools/test-classifier.ts', 'process.exit(0)', NOT_TRIED],
  ['tools/test-time-budget.mjs', 'process.exit(main(process.argv.slice(2)))', SHAPE],
  ['tools/test-tool-edits.ts', 'process.exit(failed.length === 0 ? 0 : 1)', NOT_TRIED],
];

const REPAIR = `Everything printed so far may still be waiting, and process.exit drops it. Write \`process.exitCode = code\` and let the run end, as tools/get-plan.ts does; copy its listener for a reader that closes the pipe early.
If an open connection or timer keeps it running, close that, or end with \`process.stdout.write('', (err) => process.exit(err && err.code !== 'EPIPE' ? 1 : code))\`, which waits for stdout only.
Either way the code below that line still runs. In a function, return. At the top level of a file return is an error: put the rest in an else. Moving the print does not help. LISTED only gets shorter.`;

/** The statement that runs just before this one in the same function, or undefined when it is the first. */
function before(node: ts.Node): ts.Statement | undefined {
  for (let n = node; n.parent && !ts.isFunctionLike(n); n = n.parent) {
    const list = (n.parent as Partial<ts.Block>).statements?.filter((s) => !ts.isFunctionDeclaration(s)) ?? [];
    const at = list.indexOf(n as ts.Statement);
    if (at > 0) return list[at - 1];
  }
}

/** Only a direct call, or a try whose body is only writeSync: an if or another try may print the answer on its other path. */
const calls = (s: ts.Statement, name: RegExp) => ts.isExpressionStatement(s) && ts.isCallExpression(s.expression) && name.test(s.expression.expression.getText());
const writesNow = (s: ts.Statement): boolean => calls(s, /\bwriteSync$/) || (ts.isTryStatement(s) && s.tryBlock.statements.length > 0 && s.tryBlock.statements.every(writesNow));

function uses(file: string, source: string) {
  const found: Array<{ file: string; line: number; code: string }> = [];
  if (!/\bprocess\b[\s\S]*\bexit\b/.test(source)) return found;
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const visit = (node: ts.Node): void => {
    ts.forEachChild(node, visit);
    if (!ts.isPropertyAccessExpression(node) || !/^(globalThis\.)?process\??\.exit$/.test(node.getText())) return;
    if (!ts.isCallExpression(node.parent)) return; // `process.exit = fake` in a test harness
    const call = node.parent.expression === node ? node.parent : undefined; // none in `.then(process.exit)`
    const last = before(node);
    if (last && writesNow(last)) return;
    if (/^[1-9]\d*$/.test(call?.arguments[0]?.getText() ?? '') && (!last || calls(last, /^console\.(error|warn)$|\bstderr\.write$/))) return;
    const around = ts.findAncestor(node, ts.isFunctionLike)?.parent;
    const drained = call && !last && around && ts.isCallExpression(around) && around.expression.getText() === 'process.stdout.write';
    if (!drained) found.push({ file, line: tree.getLineAndCharacterOfPosition(node.getStart()).line + 1, code: (call ?? node).getText() });
  };
  visit(tree);
  return found;
}

it('no tool or server file calls process.exit where printed text can still be waiting (US-64 AC61)', () => {
  const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, maxBuffer: 1 << 26 }).toString().split('\0')
    .filter((f) => /\.[cm]?[jt]sx?$/.test(f) && !/\.(test|spec)\.|\.test-helpers\.|^(\.claude\/hooks|extensions|ios\/engine-release)\//.test(f) && existsSync(join(ROOT, f)));
  const gone = [...LISTED];
  const fresh = files.flatMap((f) => uses(f, readFileSync(join(ROOT, f), 'utf8'))).filter((u) => {
    const at = gone.findIndex(([file, code]) => file === u.file && code === u.code);
    return at < 0 || !gone.splice(at, 1);
  });
  expect(fresh, [...fresh.map((u) => `${u.file}:${u.line}: ${u.code}`), REPAIR].join('\n')).toEqual([]);
  expect(gone, `Delete these lines from LISTED in scripts/print-then-exit-ratchet.test.ts. Their process.exit is gone:\n${gone.map(([file, code]) => `${file}: ${code}`).join('\n')}`).toEqual([]);
});

it.each([
  ['process.exit(main());', 1], ['main().then((code) => { process.exit(code); });', 1], ['main().then(process.exit);', 1], ['if (help) process.exit(0);', 1],
  ['show(report);\nif (bad) process.exit(1);', 1], ['console.error(report);\nprocess.exit(bad ? 1 : 0);', 1], ['if (!key) { console.error("no key"); process.exit(1); }', 0],
  ['if (bad) console.error("x"); else console.log(report);\nprocess.exit(1);', 1], ['try { console.log(report); } catch { console.error("x"); }\nprocess.exit(1);', 1],
  ['try { writeSync(1, report); } catch { /* the reader is gone */ }\nprocess.exit(0);', 0], ['try { writeSync(1, head); console.log(report); } catch {}\nprocess.exit(1);', 1],
  ['writeSync(1, report);\nprocess.exit(0);', 0], ['process.stdout.write("", () => { process.exit(code); });', 0], ['process.exitCode = main(); // not process.exit(1)', 0],
])('%s counts %i', (source, n) => expect(uses('a.ts', source)).toHaveLength(n));

it.each([[undefined, 3], ['EPIPE', 3], ['ENOSPC', 1]])('the drained write in the repair text, with a write error %s, ends with %i', (error, ends) => {
  const [, write] = /`(process\.stdout\.write\(.*?)`/.exec(REPAIR)!;
  expect(uses('a.ts', write)).toEqual([]);
  const exit = vi.fn();
  new Function('process', 'code', write)({ exit, stdout: { write: (_: string, done: (e?: object) => void) => done(error && { code: error }) } }, 3);
  expect(exit.mock.calls).toEqual([[ends]]);
});
