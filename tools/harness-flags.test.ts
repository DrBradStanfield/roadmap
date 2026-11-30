/**
 * US-15 AC24d: the router harness (tools/test-chatbot-matching.ts) refuses a command line it does not
 * understand, before the key check and before any API call. Offline: every run is in this process with
 * `fetch` stubbed and a stub key (runHarness), so no call leaves the machine.
 */
import { describe, it, expect } from 'vitest';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO_ROOT } from './test-helpers';
import { noColour, runHarness, textReply } from './test-chatbot-matching-inprocess';

const INDEX = [{ title: 'Pin A', handle: 'pin-a', url: 'https://example.com/a', type: 'article', summary: 'Synthetic summary A.' }];
// Two synthetic cases in two categories and two sources, so a lost filter shows as two cases, not one.
const FIXTURES = [
  { query: 'q-flags-one', category: 'pin', source: 'made-up-one', expected: ['pin-a'] },
  { query: 'q-flags-two', category: 'pon', source: 'made-up-two', expected: ['pin-a'] },
];
const ONE_CASE = 'ESTIMATE router calls=2 '; // one case, one run, and the warm-up

/** One in-process run of the two-case synthetic suite; `INDEX` in `flags` stands for a synthetic index file. */
async function run(flags: string[], key = true) {
  const dir = mkdtempSync(join(tmpdir(), 'chatbot-flags-'));
  try {
    const index = join(dir, 'index.json');
    writeFileSync(index, JSON.stringify(INDEX));
    let calls = 0;
    const r = await runHarness(flags.map(f => (f === 'INDEX' ? index : f)), {
      fixtures: FIXTURES, key,
      fetch: async () => { calls++; return textReply('{"handles":["pin-a"]}'); },
    });
    return { status: r.status, out: noColour(r.out), err: r.err, calls };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Exit 1 with this message and nothing else: no estimate, no key line, no API call. */
function refused(r: Awaited<ReturnType<typeof run>>, message: string) {
  expect(r.err, r.out).toContain(message);
  expect(r.status).toBe(1);
  expect(r.calls).toBe(0);
  expect(r.out).not.toContain('ESTIMATE');
  expect(r.out).not.toContain('Using ANTHROPIC');
}

const SYNTHETIC = ['--index', 'INDEX', '--runs', '1'];

describe('test-chatbot-matching refuses a word it does not read (US-15 AC24d)', () => {
  it.each([
    ['a misspelt filter under --estimate', ['--estimate', '--catgory', 'pin'], '--catgory'],
    ['a misspelt --estimate', ['--category', 'pin', '--estimte'], '--estimte'],
    ['a flag written with =', ['--category', 'pin', '--estimate=1'], '--estimate=1'],
    ['a flag with one dash', ['--category', 'pin', '-estimate'], '-estimate'],
    ['a flag in capitals', ['--category', 'pin', '--ESTIMATE'], '--ESTIMATE'],
    ['a second word after a value', ['--estimate', '--category', 'pin', 'pon'], 'pon'],
    ['a word after a flag that takes none', ['--estimate', '--verbose', 'pin'], 'pin'],
    ['a word with no flag before it', ['pin', '--estimate'], 'pin'],
    ['an empty word', ['--estimate', ''], ''],
  ])('%s exits 1 naming the word, with no API call', async (_label, flags, word) => {
    refused(await run([...SYNTHETIC, ...flags]), `Error: Unknown option ${JSON.stringify(word)}`);
  });

  it('refuses before the key check: with no key set, the error names the word, not the key', async () => {
    const r = await run([...SYNTHETIC, '--category', 'pin', '--catgory', 'pon'], false);
    refused(r, 'Error: Unknown option "--catgory"');
    expect(r.err).not.toContain('API_KEY');
  });
});

describe('test-chatbot-matching refuses --category, --source or --index with no value (US-15 AC24d)', () => {
  it.each([
    ['--source given last', ['--estimate', '--source'], '--source'],
    ['--source with an empty value', ['--estimate', '--source', ''], '--source'],
    ['--source followed by another flag', ['--estimate', '--source', '--verbose'], '--source'],
    ['--category given last', ['--estimate', '--category'], '--category'],
    ['--category with an empty value', ['--estimate', '--category', ''], '--category'],
    ['--category followed by another flag', ['--estimate', '--category', '--verbose'], '--category'],
    ['--index given last', ['--estimate', '--index'], '--index'],
    ['--index with an empty value', ['--estimate', '--index', ''], '--index'],
    ['--index followed by another flag', ['--estimate', '--index', '--verbose'], '--index'],
  ])('%s exits 1 naming the flag, with no API call', async (_label, flags, flag) => {
    // The --index rows give no other --index, so the flag under test is the one the harness reads.
    refused(await run([...(flag === '--index' ? ['--runs', '1', '--category', 'pin'] : SYNTHETIC), ...flags]), `Error: ${flag} needs a value`);
  });

  it('--source given last, with a key and no --estimate, makes no API call', async () => {
    refused(await run([...SYNTHETIC, '--source']), 'Error: --source needs a value');
  });
});

describe('test-chatbot-matching still takes the flags it reads (US-15 AC24d)', () => {
  it.each([
    ['--category with a value', ['--category', 'pin']],
    ['--source with a value', ['--source', 'made-up-two']],
    ['a value flag given twice (the first value is used)', ['--category', 'pin', '--category', 'pon']],
    ['a value that starts with one dash', ['--category', '-pon,pin']],
  ])('control: %s prices that one case', async (_label, flags) => {
    const r = await run([...SYNTHETIC, '--estimate', ...flags]);
    expect(r.out, r.err).toContain(ONE_CASE);
    expect(r.status).toBe(0);
  });

  it('control: one run with switches and value flags runs the case and exits 0', async () => {
    const r = await run([...SYNTHETIC, '--category', 'pin', '--concurrency', '1', '--variance-threshold', '0.1',
      '--summary-cap', '50', '--verbose', '--thinking-off']);
    expect(r.out, r.err).toContain('Passing:     1');
    expect(r.calls).toBe(2); // the warm-up, then the case once
    expect(r.status).toBe(0);
  });
});

/** Taken: the run got past the flag check to the estimate, or to the filter that matched no synthetic case. */
function taken(r: Awaited<ReturnType<typeof run>>) {
  expect(r.err).not.toMatch(/Unknown option|needs a value/);
  expect(r.out.includes('ESTIMATE ') || r.err.includes('No queries match'), r.out + r.err).toBe(true);
  expect(r.calls).toBe(0);
}

// The harness's own modules: any of them may read a flag.
const SOURCES = ['test-chatbot-matching.ts', 'test-chatbot-matching-setup.ts', 'test-chatbot-matching-calls.ts', 'chatbot-surfaces.ts', 'harness-answers.ts'];
const source = SOURCES.map(f => readFileSync(join(REPO_ROOT, 'tools', f), 'utf-8')).join('\n');
/** Every quoted `'--flag'` in the harness's modules: what it reads from the command line. */
const READ = [...new Set([...source.matchAll(/'(--[a-z][a-z-]*)'/g)].map(m => m[1]))];
/** Of those, the ones read with a value: `getArg('--flag', …)` or another `…Arg('--flag', …)` reader. */
const READ_WITH_VALUE = [...new Set([...source.matchAll(/Arg\('(--[a-z][a-z-]*)'/g)].map(m => m[1]))];

describe('the harness takes every flag its modules read (US-15 AC24d)', () => {
  it('the scan finds the flags', () => {
    expect(READ.length).toBeGreaterThanOrEqual(16);
    expect(READ_WITH_VALUE.length).toBeGreaterThanOrEqual(10);
    expect(READ).toEqual(expect.arrayContaining(['--estimate', '--verbose', '--category', '--source', '--index', '--model']));
  });

  it.each(READ)('control: %s, which the harness reads, is taken', async (flag) => {
    const value = flag === '--index' ? 'INDEX' : '1';
    taken(await run(['--estimate', ...(flag === '--index' ? [] : ['--index', 'INDEX']), flag, ...(READ_WITH_VALUE.includes(flag) ? [value] : [])]));
  });

  // Outside the rule: these four value flags still fall back to their default. The three count flags are left out of the rows.
  it.each(['--variance-threshold', '--summary-cap', '--model', '--answer-model'])(
    'control: %s given last is taken, as before', async (flag) => {
      taken(await run(['--index', 'INDEX', '--estimate', flag]));
    });

  it('the two lists are the flags read with a value, and the rest plus --thinking-off', async () => {
    const { SWITCH_FLAGS, VALUE_FLAGS } = await import('./harness-flags');
    // --thinking-off is read by nothing: it is the default, kept as a flag the usage text names.
    expect(source).toContain('[--thinking-off | --effort-low]');
    expect([...VALUE_FLAGS].sort()).toEqual([...READ_WITH_VALUE].sort());
    expect([...SWITCH_FLAGS].sort()).toEqual([...READ.filter(f => !READ_WITH_VALUE.includes(f)), '--thinking-off'].sort());
  });

  it('the refusal names each of them', async () => {
    const r = await run([...SYNTHETIC, '--estimate', '--catgory', 'pin']);
    for (const flag of [...READ, '--thinking-off']) expect(r.err).toContain(` ${flag}`);
  });
});

/** Every file under `dir` with one of these endings, tests left out. */
function files(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(join(REPO_ROOT, dir), { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'node_modules') files(p, out); }
    else if (/\.(md|ts|mjs|sh|yml)$/.test(e.name) && !/\.test\.ts$/.test(e.name)) out.push(p);
  }
  return out;
}

/** Each harness command written in the docs and tools: `tools/test-chatbot-matching.ts` and the flags after it. */
function writtenCommands(): Array<[string, string]> {
  const found: Array<[string, string]> = [];
  for (const file of [...files('docs'), ...files('tools'), ...files('.github'), 'CLAUDE.md', 'README.md']) {
    const text = readFileSync(join(REPO_ROOT, file), 'utf-8');
    for (const m of text.matchAll(/tools\/test-chatbot-matching\.ts(?=\s+(?:--|\[--|<))/g)) {
      // Inside backticks a command may wrap and ends at the closing one; outside, it ends with its line or at a `#` comment.
      const paragraph = text.slice(text.lastIndexOf('\n\n', m.index) + 1, m.index);
      const quoted = (paragraph.match(/`/g) ?? []).length % 2 === 1;
      const rest = text.slice(m.index + m[0].length);
      const command = quoted ? rest.slice(0, rest.indexOf('`')) : rest.split('\n')[0].split('#')[0];
      found.push([file, command.replace(/\s+/g, ' ').trim()]);
    }
  }
  return found;
}

/** The words a person would type: `<any flags above>` is none, any other `<…>` or `${…}` is one made-up value. */
const typed = (command: string) => command.replace(/<[^>]*flags[^>]*>/g, '').replace(/<[^>]*>|\$\{[^}]*\}/g, 'made-up')
  .replace(/[[\]|]/g, ' ').split(/\s+/).filter(Boolean);

describe('the harness takes every command written in the docs and tools (US-15 AC24d)', () => {
  const commands = writtenCommands();

  it('the scan finds the commands', () => {
    expect(commands.length).toBeGreaterThanOrEqual(15);
    expect(commands.map(c => c[0])).toEqual(expect.arrayContaining(
      ['docs/loops/chat-health/LOOP.md', 'docs/user-stories.md', 'tools/check-newer-model.ts', 'tools/test-chatbot-matching.ts']));
    for (const [, command] of commands) expect(command).toMatch(/^[\w\s<>[\]|${},.-]+$/); // flags and values only: no prose swept in
  });

  // Each command as written, a placeholder filled with a made-up value, priced over the synthetic suite.
  it.each(commands)('control: %s: %s', async (_file, command) => {
    expect(typed(command).length).toBeGreaterThan(0);
    taken(await run(['--index', 'INDEX', ...typed(command), '--estimate']));
  });

  // One written command run whole: the weekly loop's check (docs/loops/chat-health/LOOP.md).
  it('control: the loop\'s command, --category <cat> --runs 3 --concurrency 5, runs the case and exits 0', async () => {
    const loop = commands.find(c => c[0] === 'docs/loops/chat-health/LOOP.md')![1];
    expect(loop).toBe('--category <cat> --runs 3 --concurrency 5');
    const r = await run(['--index', 'INDEX', ...loop.replace('<cat>', 'pin').split(' ')]);
    expect(r.out, r.err).toContain('Passing:     1');
    expect(r.calls).toBe(4); // the warm-up, then the case three times
    expect(r.status).toBe(0);
  });
});
