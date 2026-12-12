// US-32 AC56, AC56a: a CLI's "am I the entry script" check compares real paths. Node gives import.meta.url as the
// real path but keeps process.argv[1] as typed, so a plain compare never matches when the CLI is started through a
// symlinked folder: it prints nothing and exits 0 (docs/gotchas.md, 2026-11-28). This ratchet stops new scripts
// using the plain compare; the files that still have it today are listed below.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROOT } from './file-size-baseline.mjs';

// Files that still compare with argv[1] as typed. Fix them in small PRs. Only growth fails: a new file with the plain
// compare. A listed file that was fixed or deleted passes, keeps its entry until someone removes it by hand, and prints
// a note asking for that (Brad 2026-11-28, as in scripts/file-size-ratchet.test.ts).
const KNOWN_UNSAFE = [
  'scripts/explicit-any-baseline.mjs',
  'scripts/file-size-baseline.mjs',
  'scripts/glossary-words.mjs',
  'scripts/rebuild-blog-index.ts',
  'tools/anthropic-spend.mjs',
  'tools/backfill-shopify-link-proof.ts',
  'tools/check-newer-model.ts',
  'tools/flake-watch.mjs',
  'tools/generate-instrument-scrub.mjs',
  'tools/harness-measure.mjs',
  'tools/knowledge-batch-check.ts',
  'tools/knowledge-lint-compare.ts',
  'tools/mcp-reviewer-check.mjs',
  'tools/mcp-reviewer-token.ts',
  'tools/mutation-report.mjs',
  'tools/next-ac.mjs',
  'tools/pr-cycle-time.mjs',
  'tools/repair-trigger-first-links.ts',
  'tools/roadmap-page-drift.mjs',
  'tools/router-gate.ts',
  'tools/search-knowledge-eval.ts',
  'tools/split-stories.mjs',
  'tools/test-time-budget.mjs',
];

// The entry checks in the files AC56 and AC56a fixed, and in the one that had the safe form first, copied with ARGV for
// process.argv[1]. Each must read as safe, so a detector that matches nothing, or calls the fix unsafe, fails here.
// Copies, so deleting or rewriting one of those CLIs cannot fail this test.
const AC56 = "const entry = ARGV && existsSync(ARGV) ? realpathSync(ARGV) : '';\nif (entry === realpathSync(fileURLToPath(import.meta.url))) {";
const FIXED: Array<[string, string]> = [
  ['scripts/build-master-html.mjs', "const entry = ARGV && existsSync(ARGV) ? realpathSync(ARGV) : '';\nif (entry === realpathSync(fileURLToPath(import.meta.url))) main(process.argv.slice(2));"],
  ['scripts/build-user-stories-html.ts', "const root = join(dirname(fileURLToPath(import.meta.url)), '..');\nconst entry = ARGV && existsSync(ARGV) ? realpathSync(ARGV) : '';\nif (entry === realpathSync(fileURLToPath(import.meta.url))) main();"],
  ['scripts/test-all-locked.mjs', "const entry = ARGV && fs.existsSync(ARGV) ? fs.realpathSync(ARGV) : '';\nif (entry === fs.realpathSync(fileURLToPath(import.meta.url))) {"],
  ['tools/knowledge-lint.ts', `${AC56}\n  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');`],
  // tools/agent-channel.mjs, edit-record.ts, get-plan.ts, mcp-server.ts, search-knowledge.ts and webkit-verify.mjs.
  ['the AC56 lines', AC56],
];

const ARGV1 = /\bprocess\.argv\[1\]/;
// The module's own path: import.meta.url, or import.meta.filename on newer Node.
const META = /\bimport\.meta\.(?:url|filename)\b/;
// realpath (or realpathSync, either with .native) applied straight to argv[1].
const REALPATH_ARGV1 = /\brealpath(?:Sync)?(?:\.native)?\(\s*process\.argv\[1\]/;
const COMPARE = /[!=]==?/;

type EntryCheck = { line: number; safe: boolean };

// Finds the lines that compare import.meta.url or import.meta.filename with argv[1], on one line, either directly or
// through a variable set from either side (`const entry = ...`, `const __filename = fileURLToPath(import.meta.url)`).
// A check is safe when argv[1] goes through realpath. Comment lines are skipped.
// Limit: a compare split across lines, argv taken apart by destructuring or read other than as process.argv[1], and a
// second plain compare in a listed file are not seen.
function entryChecks(source: string): EntryCheck[] {
  const lines = source.split('\n');
  const code = (l: string) => !/^\s*(\/\/|\/\*|\*)/.test(l);
  const fromArgv = new Map<string, boolean>();
  const fromMeta: string[] = [];
  for (const l of lines.filter(code)) {
    const m = /\b(?:const|let|var)\s+(\w+)\s*=(.*)$/.exec(l);
    if (m && ARGV1.test(m[2])) fromArgv.set(m[1], REALPATH_ARGV1.test(m[2]));
    else if (m && META.test(m[2])) fromMeta.push(m[1]);
  }
  const named = (l: string, name: string) => new RegExp(`\\b${name}\\b`).test(l);
  const checks: EntryCheck[] = [];
  lines.forEach((l, i) => {
    if (!code(l) || !COMPARE.test(l) || !(META.test(l) || fromMeta.some((n) => named(l, n)))) return;
    const vars = [...fromArgv].filter(([name]) => named(l, name));
    if (ARGV1.test(l)) checks.push({ line: i + 1, safe: REALPATH_ARGV1.test(l) });
    else if (vars.length) checks.push({ line: i + 1, safe: vars.every(([, safe]) => safe) });
  });
  return checks;
}

const scanned = execFileSync('git', ['ls-files', '-z', 'tools', 'scripts'], { cwd: ROOT, maxBuffer: 1 << 26 })
  .toString()
  .split('\0')
  .filter((f) => /\.(ts|mts|mjs|js)$/.test(f));
const unsafeNow = new Map(
  scanned.map((f) => [f, entryChecks(readFileSync(join(ROOT, f), 'utf8')).filter((c) => !c.safe)] as const).filter(([, bad]) => bad.length > 0),
);

/** Files off the list with a plain compare. These fail. */
const fresh = (known: string[], unsafe: Map<string, EntryCheck[]>): string[] => [...unsafe]
  .filter(([f]) => !known.includes(f))
  .map(([f, bad]) => `${f}:${bad.map((c) => c.line).join(',')}: compares import.meta.url (or .filename) with process.argv[1] as typed, ` +
    'so the CLI does nothing when started through a symlinked folder. Resolve both sides, as tools/get-plan.ts does.');

/** Listed files without a plain compare now (fixed or deleted). These pass; the note asks for the entry to be removed by hand. */
const fixedSince = (known: string[], unsafe: Map<string, EntryCheck[]>): string[] => known
  .filter((f) => !unsafe.has(f))
  .map((f) => `${f} no longer compares argv[1] as typed. Not a failure: please remove it from KNOWN_UNSAFE in scripts/cli-entry-check.test.ts by hand.`);

describe('CLI entry check ratchet (US-32 AC56, AC56a)', () => {
  it('no file off the list compares import.meta.url with argv[1] as typed (a fixed listed file passes with a note)', () => {
    const notes = fixedSince(KNOWN_UNSAFE, unsafeNow);
    if (notes.length) console.log(notes.join('\n'));
    const problems = fresh(KNOWN_UNSAFE, unsafeNow);
    expect(problems, problems.join('\n')).toEqual([]);
  });

  it('the growth check on a made-up list: a new file fails; a fixed or deleted listed file passes with a note', () => {
    const bad: EntryCheck[] = [{ line: 3, safe: false }];
    const unsafe = new Map([['a.mjs', bad], ['new.ts', bad]]);
    expect(fresh(['a.mjs', 'b.mjs'], unsafe)).toEqual([
      'new.ts:3: compares import.meta.url (or .filename) with process.argv[1] as typed, ' +
        'so the CLI does nothing when started through a symlinked folder. Resolve both sides, as tools/get-plan.ts does.',
    ]);
    expect(fixedSince(['a.mjs', 'b.mjs'], unsafe)).toEqual([
      'b.mjs no longer compares argv[1] as typed. Not a failure: please remove it from KNOWN_UNSAFE in scripts/cli-entry-check.test.ts by hand.',
    ]);
    expect(fresh(['a.mjs', 'b.mjs', 'new.ts'], unsafe)).toEqual([]);
    expect(fixedSince(['a.mjs', 'new.ts'], unsafe)).toEqual([]);
  });

  for (const [name, copy] of FIXED) {
    it(`reads the fixed check in ${name} as safe (a copy, so a real fix or deletion cannot trip it)`, () => {
      expect(entryChecks(copy.replaceAll('ARGV', 'process.argv[1]')), 'the detector misreads a fixed CLI: fix it, do not edit FIXED')
        .toEqual([expect.objectContaining({ safe: true })]);
    });
  }

  // ARGV stands for process.argv[1], so these rows do not trip the scan of this file.
  const rows: Array<[string, string, boolean[]]> = [
    ['pathToFileURL(argv).href', 'if (ARGV && import.meta.url === pathToFileURL(ARGV).href) {', [false]],
    ['pathToFileURL(resolve(argv))', 'if (ARGV && import.meta.url === pathToFileURL(resolve(ARGV)).href) main();', [false]],
    ['argv === fileURLToPath', 'if (ARGV === fileURLToPath(import.meta.url)) {', [false]],
    ['path.resolve(argv) on the right', 'if (ARGV && fileURLToPath(import.meta.url) === path.resolve(ARGV)) {', [false]],
    ["argv ?? ''", "if (import.meta.url !== pathToFileURL(ARGV ?? '').href) return;", [false]],
    ['a variable from argv, no realpath', 'const entry = ARGV;\nif (import.meta.url === pathToFileURL(entry).href) {', [false]],
    ['import.meta.filename === argv', 'if (import.meta.filename === ARGV) main();', [false]],
    ['argv === a variable from import.meta.url', 'const __filename = fileURLToPath(import.meta.url);\nif (ARGV === __filename) main();', [false]],
    ['realpath argv === a variable from import.meta.url', 'const self = realpathSync(fileURLToPath(import.meta.url));\nif (realpathSync(ARGV) === self) {', [true]],
    ['realpath on argv in the compare', 'if (ARGV && import.meta.url === pathToFileURL(realpathSync(ARGV)).href) {', [true]],
    ['fs.realpathSync on argv in the compare', "try { d = fs.realpathSync(ARGV ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch {}", [true]],
    ['AC56 three lines', "const entry = ARGV && existsSync(ARGV) ? realpathSync(ARGV) : '';\nif (entry === realpathSync(fileURLToPath(import.meta.url))) {", [true]],
    ['a comment', '// import.meta.url === pathToFileURL(ARGV).href', []],
    ['no compare', 'const here = fileURLToPath(import.meta.url); console.log(ARGV);', []],
  ];
  for (const [name, source, safe] of rows) {
    it(`reads ${name} as ${JSON.stringify(safe)}`, () => {
      expect(entryChecks(source.replaceAll('ARGV', 'process.argv[1]')).map((c) => c.safe)).toEqual(safe);
    });
  }
});
