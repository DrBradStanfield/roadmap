// US-64 AC62: no paid call when the reader of stdout has closed. Each tool runs for real, with a made-up key.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { REPO_ROOT, tsxSpawn } from './test-helpers';

const dir = mkdtempSync(join(tmpdir(), 'paid-tools-'));
const [calls, closed, standIn] = ['calls', 'closed', 'stand-in.mjs'].map(f => join(dir, f));
const json = (file: string) => JSON.parse(readFileSync(join(REPO_ROOT, file), 'utf8'));
const category = json('tools/test-queries.json').find((q: { expected?: string[] }) => q.expected).category;
const video = json('docs/blog/index.json').map((e: { youtube?: string }) => /(?:youtu\.be\/|v=)([\w-]{11})/.exec(e.youtube ?? '')?.[1]).find(Boolean);

// The stand-in replaces fetch before the tool loads, so no call leaves the process. The tool's own wait ends when `closed` exists, not by the clock.
// The answer fits no tool, so the router gate stops after its first arm.
beforeAll(() => writeFileSync(standIn, `import fs from 'node:fs';
  import child from 'node:child_process';
  import { syncBuiltinESMExports } from 'node:module';
  const wait = setTimeout, spawnSync = child.spawnSync;
  globalThis.setTimeout = (f, ms) => { const look = () => fs.existsSync(${JSON.stringify(closed)}) ? f() : wait(look, 5); return ms < 100 ? wait(f, ms) : wait(look, 5); };
  globalThis.fetch = async () => { fs.appendFileSync(${JSON.stringify(calls)}, 'x'); return Response.json({ content: [{ type: 'text', text: '{}' }] }); };
  const comments = [{ author: 'Made Up', text: 'How much of this should I take each morning?', likes: 0, replyCount: 0, publishedAt: '2026-12-01' }];
  child.spawnSync = (bin, args, o) => String(args?.[0]).endsWith('youtube-analytics.js') ? { status: 0, stdout: '', stderr: JSON.stringify(comments) } : spawnSync(bin, args, o);
  syncBuiltinESMExports();`));
beforeEach(() => { for (const f of [calls, closed]) rmSync(f, { force: true }); });
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function run(args: string[], reader: string) {
  const [bin, argv] = tsxSpawn(args);
  const r = spawnSync('bash', ['-c', `"$@" | { ${reader}; }; exit \${PIPESTATUS[0]}`, 'bash', bin, ...argv], {
    cwd: REPO_ROOT, encoding: 'utf8',
    env: { ...process.env, CLOSED: closed, ANTHROPIC_API_KEY: '', ANTHROPIC_TEST_API_KEY: 'test-token-good', NODE_OPTIONS: `--import ${pathToFileURL(standIn)}` },
  });
  return { calls: existsSync(calls) ? readFileSync(calls, 'utf8').length : 0, status: r.status, stderr: r.stderr, stdout: r.stdout };
}

const CLOSES = 'exec 0<&-; : > "$CLOSED"';
const AFTER_ONE_LINE = `read -r line; sleep 0.2; ${CLOSES}`;
const TOOLS: Array<[tool: string, args: string[], reader: string]> = [
  ['test-chatbot-matching', ['--category', category, '--runs', '1'], AFTER_ONE_LINE],
  ['test-classifier', ['--runs', '1'], AFTER_ONE_LINE],
  ['test-tool-edits', ['--runs', '1', '--name', json('tools/test-tool-edits.json')[0].name], AFTER_ONE_LINE],
  ['youtube-comment-dryrun', [video], AFTER_ONE_LINE],
  ['router-gate', ['--category', category, '--save', join(dir, 'never.json')], CLOSES], // it prints nothing before its first arm
];

const STOPPED = { calls: 0, status: 1, stderr: 'Nobody reads stdout, so the next call was not sent.\n' };

it.each(TOOLS)('US-64 AC62: %s sends nothing and ends with 1 when the reader has closed', (tool, args, reader) => {
  expect(run([`tools/${tool}.ts`, ...args], reader)).toMatchObject(STOPPED);
});
it('US-64 AC62: leaves no stack when the reader closed before the first of several lines', () => {
  expect(run(['tools/test-tool-edits.ts', '--runs', '1'], CLOSES)).toMatchObject(STOPPED);
});

// The dry run writes its report into the repo. Its run with a reader is in youtube-comment-dryrun.pin.test.ts.
it.each(TOOLS.filter(([tool]) => tool !== 'youtube-comment-dryrun'))('US-64 AC62: %s sends its calls while somebody reads', (tool, args) => {
  const r = run([`tools/${tool}.ts`, ...args], ': > "$CLOSED"; cat');
  expect(r.calls).toBeGreaterThan(0);
  expect(r.stderr).toBe('');
});
