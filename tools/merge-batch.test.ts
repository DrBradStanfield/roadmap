/**
 * US-64 AC13, AC15: tools/merge-batch.mjs builds a contributor batch. Every test runs the real script
 * in a scratch clone whose bare "origin" holds refs/pull/<n>/head, and checks what the caller
 * sees: exit code, stderr, the files and the history left behind.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fastestInTurn } from '../packages/health-core/src/linear-growth.test-helpers';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'merge-batch.mjs');
const ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com',
  GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com',
  GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null',
};

const STORIES = ['# Stories', '', '### US-1', '- AC1 one', '- AC2 two', '- Tests: none', ''].join('\n');

let root: string;
let origin: string;
let batch: string;
let work: string;

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, env: ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const write = (cwd: string, file: string, text: string) => {
  mkdirSync(dirname(join(cwd, file)), { recursive: true });
  writeFileSync(join(cwd, file), text);
};

/**
 * A PR: a branch off `base` that edits files, published as origin's refs/pull/<pr>/head. Every PR and main
 * commit is made in the one `work` clone, so it already holds each base; no clone per PR (test audit T10).
 */
function pr(pr: number, base: string, edit: (dir: string) => void): string {
  git(work, 'checkout', '-q', '-f', '-B', `pr${pr}`, base);
  edit(work);
  git(work, 'add', '-A');
  git(work, 'commit', '-q', '-m', `pr ${pr}`);
  git(work, 'push', '-q', '-f', 'origin', `HEAD:refs/pull/${pr}/head`);
  return git(work, 'rev-parse', 'HEAD');
}

/** Moves origin/main on and refreshes the batch clone. */
function advanceMain(edit: (dir: string) => void): void {
  git(work, 'fetch', '-q', 'origin', 'main');
  git(work, 'checkout', '-q', '-f', '-B', 'main', 'FETCH_HEAD');
  edit(work);
  git(work, 'add', '-A');
  git(work, 'commit', '-q', '-m', 'main moves');
  git(work, 'push', '-q', 'origin', 'HEAD:main');
}

function runBatch(lines: string[], keep = false, extra: string[] = []) {
  if (!keep) {
    git(batch, 'fetch', '-q', 'origin', 'main');
    git(batch, 'reset', '-q', '--hard', 'origin/main');
  }
  const list = join(root, 'list.txt');
  writeFileSync(list, lines.join('\n') + '\n');
  const t0 = Date.now();
  const r = spawnSync('node', [SCRIPT, list, ...extra], { cwd: batch, env: ENV, encoding: 'utf8', maxBuffer: 64 << 20 });
  return { code: r.status, out: r.stdout, err: r.stderr, ms: Date.now() - t0 };
}

let baseSha: string;
let template: string;

// origin, the work clone and the batch clone are built once and copied per test (test audit T10). Both clones
// name origin by a relative URL, so each copy talks to its own origin, never the template's.
beforeAll(() => {
  template = mkdtempSync(join(tmpdir(), 'merge-batch-tmpl-'));
  const origin = join(template, 'origin.git');
  git(template, 'init', '-q', '--bare', '-b', 'main', origin);
  // Detached auto-maintenance (after a commit, or a push into origin) can remove .git/objects/maintenance.lock
  // mid-cpSync (CI run 44860674548), so neither repo that changes here runs it.
  git(origin, 'config', 'maintenance.auto', 'false');
  const seed = join(template, 'work');
  git(template, 'clone', '-q', origin, seed);
  git(seed, 'config', 'maintenance.auto', 'false');
  git(seed, 'config', 'remote.origin.url', '../origin.git');
  git(seed, 'checkout', '-q', '-b', 'main');
  write(seed, 'docs/user-stories.md', STORIES);
  write(seed, 'src/a.txt', 'a1\na2\na3\n');
  write(seed, 'src/b.txt', 'b\n');
  git(seed, 'add', '-A');
  git(seed, 'commit', '-q', '-m', 'seed');
  git(seed, 'push', '-q', 'origin', 'main');
  baseSha = git(seed, 'rev-parse', 'HEAD');
  const batch = join(template, 'batch');
  git(template, 'clone', '-q', origin, batch);
  git(batch, 'config', 'remote.origin.url', '../origin.git');
});
afterAll(() => rmSync(template, { recursive: true, force: true }));

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'merge-batch-'));
  cpSync(template, root, { recursive: true });
  origin = join(root, 'origin.git');
  work = join(root, 'work');
  batch = join(root, 'batch');
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

const addAc = (line: string) => (d: string) => {
  const p = join(d, 'docs/user-stories.md');
  writeFileSync(p, readFileSync(p, 'utf8').replace('- Tests: none', `${line}\n- Tests: none`));
};

describe('merge-batch.mjs (US-64 AC13)', () => {
  it('merges each reviewed head as is, with the batch message', () => {
    const a = pr(11, baseSha, (d) => write(d, 'src/b.txt', 'b changed\n'));
    const c = pr(12, baseSha, (d) => write(d, 'src/new.txt', 'new\n'));
    const r = runBatch([`11 ${a}`, `12 ${c}`]);
    expect(r.code).toBe(0);
    expect(r.out).toContain('PR #11');
    expect(r.out).toContain(`HEAD ${git(batch, 'rev-parse', 'HEAD')}`);
    expect(readFileSync(join(batch, 'src/b.txt'), 'utf8')).toBe('b changed\n');
    expect(existsSync(join(batch, 'src/new.txt'))).toBe(true);
    // The reviewed heads themselves are in the history, so GitHub marks the PRs merged.
    expect(() => git(batch, 'merge-base', '--is-ancestor', a, 'HEAD')).not.toThrow();
    expect(() => git(batch, 'merge-base', '--is-ancestor', c, 'HEAD')).not.toThrow();
    expect(git(batch, 'log', '--format=%s', '-n', '8')).toContain(`Merge PR #11 (${a.slice(0, 8)}) into the batch`);
  });


  it('keeps the ACs of two PRs added at the same line, in AC order, and proves the diff', () => {
    const late = pr(31, baseSha, addAc('- AC4 from thirty-one'));
    const early = pr(32, baseSha, addAc('- AC3 from thirty-two'));
    const r = runBatch([`32 ${early}`, `31 ${late}`]);
    expect(r.code).toBe(0);
    expect(r.out).toContain('proof ok');
    const md = readFileSync(join(batch, 'docs/user-stories.md'), 'utf8');
    expect(md).not.toMatch(/^(<<<<<<<|=======|>>>>>>>)/m);
    expect(md.indexOf('- AC2 two')).toBeLessThan(md.indexOf('- AC3 from thirty-two'));
    expect(md.indexOf('- AC3 from thirty-two')).toBeLessThan(md.indexOf('- AC4 from thirty-one'));
    expect(md.indexOf('- AC4 from thirty-one')).toBeLessThan(md.indexOf('- Tests: none'));
    expect(git(batch, 'status', '--porcelain')).toBe('');
    expect(() => git(batch, 'merge-base', '--is-ancestor', early, 'HEAD')).not.toThrow();
  });

  it('orders the same two PRs the same way in the other merge order', () => {
    const late = pr(36, baseSha, addAc('- AC4 from thirty-six'));
    const early = pr(37, baseSha, addAc('- AC3 from thirty-seven'));
    expect(runBatch([`36 ${late}`, `37 ${early}`]).code).toBe(0);
    const md = readFileSync(join(batch, 'docs/user-stories.md'), 'utf8');
    expect(md.indexOf('- AC3 from thirty-seven')).toBeLessThan(md.indexOf('- AC4 from thirty-six'));
  });

  it('orders a letter suffix after its number', () => {
    const a = pr(33, baseSha, addAc('- AC3b second'));
    const b = pr(34, baseSha, addAc('- AC3a first'));
    expect(runBatch([`33 ${a}`, `34 ${b}`]).code).toBe(0);
    const md = readFileSync(join(batch, 'docs/user-stories.md'), 'utf8');
    expect(md.indexOf('- AC3a first')).toBeLessThan(md.indexOf('- AC3b second'));
  });

  it('stops with exit 3 when the resolved stories change is not exactly the PR own lines, and undoes the merge', () => {
    // Both PRs add "- AC3 x" in different company: keeping each line once makes the merge add
    // fewer lines than the second PR's own diff, so the proof must refuse.
    const a = pr(38, baseSha, addAc('- AC3 x\n- AC5 y'));
    const b = pr(39, baseSha, addAc('- AC4 z\n- AC3 x'));
    const list = [`38 ${a}`, `39 ${b}`];
    const r = runBatch(list);
    expect(r.code).toBe(3);
    expect(r.err).toContain('#39');
    // Nothing of the unproven merge stays: no merge in progress, clean tree, PR 39 not in history.
    expect(existsSync(join(batch, '.git/MERGE_HEAD'))).toBe(false);
    expect(git(batch, 'status', '--porcelain')).toBe('');
    expect(() => git(batch, 'merge-base', '--is-ancestor', b, 'HEAD')).toThrow();
    expect(() => git(batch, 'merge-base', '--is-ancestor', a, 'HEAD')).not.toThrow();
    // A rerun refuses again rather than reporting "Already up to date".
    const before = git(batch, 'rev-parse', 'HEAD');
    expect(runBatch([`39 ${b}`], true).code).toBe(3);
    expect(git(batch, 'rev-parse', 'HEAD')).toBe(before);
  });

  it('stops with exit 2 when two PRs take the same next AC number in one story', () => {
    const a = pr(43, baseSha, addAc('- AC3 from forty-three'));
    const b = pr(44, baseSha, addAc('- AC3 from forty-four'));
    const r = runBatch([`43 ${a}`, `44 ${b}`]);
    expect(r.code).toBe(2);
    expect(r.err).toContain('#44');
    expect(r.err).toContain('AC3');
  });

  it('stops with exit 2 when a PR adds an AC number its story already has', () => {
    const a = pr(45, baseSha, addAc('- AC3 from forty-five'));
    advanceMain((d) => {
      const p = join(d, 'docs/user-stories.md');
      writeFileSync(p, readFileSync(p, 'utf8').replace('- AC2 two', '- AC2 two\n- AC3 on main\n- AC4 on main'));
    });
    const r = runBatch([`45 ${a}`]);
    expect(r.code).toBe(2);
    expect(r.err).toContain('#45');
  });

  it('refuses to start mid-merge or in an unclean worktree (exit 1)', () => {
    const sha = pr(47, baseSha, (d) => write(d, 'src/new.txt', 'new\n'));
    runBatch([`47 ${sha}`]);
    write(batch, 'src/b.txt', 'local edit\n');
    const dirty = runBatch([`47 ${sha}`], true);
    expect(dirty.code).toBe(1);
    expect(dirty.err).toContain('not clean');
    const a = pr(48, baseSha, (d) => write(d, 'src/a.txt', 'a1\nfrom 48\na3\n'));
    const b = pr(49, baseSha, (d) => write(d, 'src/a.txt', 'a1\nfrom 49\na3\n'));
    expect(runBatch([`48 ${a}`, `49 ${b}`]).code).toBe(2);
    const mid = runBatch([`48 ${a}`], true);
    expect(mid.code).toBe(1);
    expect(mid.err).toContain('in progress');
  });

  it('names git\'s own error when a merge fails with no conflicted file (US-64 AC17)', () => {
    const sha = pr(80, baseSha, (d) => write(d, 'src/new.txt', 'new\n'));
    runBatch([`80 ${sha}`]);
    git(batch, 'reset', '-q', '--hard', 'origin/main');
    // A held index lock fails the merge with nothing unmerged: the only evidence is git's message.
    writeFileSync(join(git(batch, 'rev-parse', '--absolute-git-dir'), 'index.lock'), '');
    const r = runBatch([`80 ${sha}`], true);
    expect(r.code).toBe(2);
    expect(r.err).toContain('merge failed with no conflicted file');
    expect(r.err).toContain('index.lock');
  });

  it('merges while the OS is still bumping a fresh checkout\'s ctimes (US-64 AC20)', () => {
    // macOS tags each file a new worktree writes with com.apple.provenance a second or two later, which bumps
    // its ctime. `git merge` refreshes the index, then runs `git stash create`, whose unrefreshed pre-check sees
    // the files tagged in between as changed; its own refresh then finds no change and it exits 1: "fatal:
    // stash failed" (2026-11-06, four batches). A `git` shim on git's exec path replays that: it bumps every
    // tracked file's ctime (mode off and on) just as `stash create` starts.
    const real = git(root, '--exec-path');
    const shim = join(root, 'exec-path');
    mkdirSync(shim);
    for (const f of readdirSync(real)) if (f !== 'git') symlinkSync(join(real, f), join(shim, f));
    writeFileSync(join(shim, 'git'), `#!/bin/sh
if [ "$1 $2" = "stash create" ]; then
  sleep 1.1 # past the index's second, for a git built without nanosecond stat times
  "${real}/git" ls-files -z | xargs -0 sh -c 'for f; do chmod u-w "$f"; chmod u+w "$f"; done' _
fi
exec "${real}/git" "$@"
`);
    chmodSync(join(shim, 'git'), 0o755);
    const sha = pr(82, baseSha, (d) => write(d, 'src/new.txt', 'new\n'));
    git(batch, 'fetch', '-q', 'origin', 'main');
    git(batch, 'reset', '-q', '--hard', 'origin/main');
    const list = join(root, 'list.txt');
    writeFileSync(list, `82 ${sha}\n`);
    const r = spawnSync('node', [SCRIPT, list], { cwd: batch, env: { ...ENV, GIT_EXEC_PATH: shim }, encoding: 'utf8' });
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(existsSync(join(batch, 'src/new.txt'))).toBe(true);
  });

  it('exits 4 when a git command fails, apart from a moved head', () => {
    const r = runBatch([`70 ${'a'.repeat(40)}`]); // origin has no refs/pull/70/head
    expect(r.code).toBe(4);
    expect(r.err).toContain('git failed');
  });

  it('stops with exit 2 when the stories conflict is not only added AC lines', () => {
    const a = pr(41, baseSha, (d) => {
      const p = join(d, 'docs/user-stories.md');
      writeFileSync(p, readFileSync(p, 'utf8').replace('# Stories', '# Stories by 41'));
    });
    const b = pr(42, baseSha, (d) => {
      const p = join(d, 'docs/user-stories.md');
      writeFileSync(p, readFileSync(p, 'utf8').replace('# Stories', '# Stories by 42'));
    });
    const r = runBatch([`41 ${a}`, `42 ${b}`]);
    expect(r.code).toBe(2);
    expect(r.err).toContain('docs/user-stories.md');
    expect(r.err).toContain('#42');
    expect(existsSync(join(batch, '.git/MERGE_HEAD'))).toBe(true);
  });

  it('stops with exit 2 on a code conflict, naming the file and leaving the merge', () => {
    const a = pr(51, baseSha, (d) => write(d, 'src/a.txt', 'a1\nfrom 51\na3\n'));
    const b = pr(52, baseSha, (d) => write(d, 'src/a.txt', 'a1\nfrom 52\na3\n'));
    const r = runBatch([`51 ${a}`, `52 ${b}`]);
    expect(r.code).toBe(2);
    expect(r.err).toContain('src/a.txt');
    expect(r.err).toContain('#52');
    expect(existsSync(join(batch, '.git/MERGE_HEAD'))).toBe(true);
  });

  it('refuses a moved head on a later PR before any earlier PR merges (exit 1)', () => {
    const first = pr(62, baseSha, (d) => write(d, 'src/new.txt', 'new by 62\n'));
    const reviewed = pr(63, baseSha, (d) => write(d, 'src/b.txt', 'reviewed\n'));
    pr(63, baseSha, (d) => write(d, 'src/b.txt', 'pushed after review\n'));
    const r = runBatch([`62 ${first}`, `63 ${reviewed}`]);
    expect(r.code).toBe(1);
    expect(r.err).toContain('#63');
    expect(r.err).toContain('head moved');
    expect(git(batch, 'rev-parse', 'HEAD')).toBe(git(batch, 'rev-parse', 'origin/main'));
  });

  it('keeps its exit code when stderr cannot be written (exit 4, not a crash in stop)', async () => {
    const list = join(root, 'list.txt');
    writeFileSync(list, `70 ${'a'.repeat(40)}\n`); // origin has no refs/pull/70/head: a git failure, exit 4
    const child = spawn('node', [SCRIPT, list], { cwd: batch, env: ENV, stdio: ['ignore', 'ignore', 'pipe'] });
    child.stderr.destroy(); // the reader is gone, so the script's stderr write fails with EPIPE
    const code = await new Promise((done) => child.on('exit', done));
    expect(code).toBe(4);
  });

  it('refuses a head that moved since the review (exit 1) and merges nothing from it', () => {
    const reviewed = pr(61, baseSha, (d) => write(d, 'src/b.txt', 'reviewed\n'));
    pr(61, baseSha, (d) => write(d, 'src/b.txt', 'pushed after review\n')); // overwrites refs/pull/61/head
    const r = runBatch([`61 ${reviewed}`]);
    expect(r.code).toBe(1);
    expect(r.err).toContain('#61');
    expect(r.err).toContain('head moved');
    expect(readFileSync(join(batch, 'src/b.txt'), 'utf8')).toBe('b\n');
  });
});

describe('merge-batch.mjs --skip and pre-flight (US-64 AC15)', () => {
  it('--skip builds the list without the skipped PR', () => {
    const a = pr(81, baseSha, (d) => write(d, 'src/b.txt', 'b by 81\n'));
    const c = pr(82, baseSha, (d) => write(d, 'src/new.txt', 'new by 82\n'));
    const r = runBatch([`81 ${a}`, `82 ${c}`], false, ['--skip', '81']);
    expect(r.code).toBe(0);
    expect(r.out).not.toContain('PR #81');
    expect(readFileSync(join(batch, 'src/b.txt'), 'utf8')).toBe('b\n');
    expect(existsSync(join(batch, 'src/new.txt'))).toBe(true);
    expect(() => git(batch, 'merge-base', '--is-ancestor', a, 'HEAD')).toThrow();
    expect(() => git(batch, 'merge-base', '--is-ancestor', c, 'HEAD')).not.toThrow();
  });

  it('--skip refuses a PR number that is not in the list (exit 1) and merges nothing', () => {
    const a = pr(83, baseSha, (d) => write(d, 'src/b.txt', 'b by 83\n'));
    const r = runBatch([`83 ${a}`], false, ['--skip', '83,99']);
    expect(r.code).toBe(1);
    expect(r.err).toContain('#99');
    expect(git(batch, 'rev-parse', 'HEAD')).toBe(git(batch, 'rev-parse', 'origin/main'));
  });

  // Fixtures are assembled at run time, so this file is never secret-shaped itself.
  const pat = ['github', '_pat_', 'SYNT', 'HETIC0123456789'].join('');
  const q = (s: string) => `'${s}'`;
  const authKeyLine = `  ${q('ios/Auth' + 'Key_ABC123.p8')}, ${q('dist' + '-cert.p12')},`;

  it('pre-flight stops with exit 5 on a PAT-shaped string, naming file:line and rule but not the value', () => {
    const sha = pr(84, baseSha, (d) => write(d, 'src/fixture.ts', `// fixture\nconst sample = '${pat}';\n`));
    const r = runBatch([`84 ${sha}`]);
    expect(r.code).toBe(5);
    expect(r.err).toContain('src/fixture.ts:2 github_pat');
    expect(r.err).not.toContain(pat);
    // The batch commits stay for a human to fix the fixture.
    expect(() => git(batch, 'merge-base', '--is-ancestor', sha, 'HEAD')).not.toThrow();
  });

  it('pre-flight stops with exit 5 on the generic-api-key shape (the AuthKey line CI\'s gitleaks caught)', () => {
    const sha = pr(85, baseSha, (d) => write(d, 'src/files.ts', `const files = [\n${authKeyLine}\n];\n`));
    const r = runBatch([`85 ${sha}`]);
    expect(r.code).toBe(5);
    expect(r.err).toContain('src/files.ts:2 generic-api-key');
    expect(r.err).not.toContain('dist-cert');
  });

  // US-64 AC15: every added line is scanned as text, whatever .gitattributes says or the bytes hold.
  it.each([
    ['a path its .gitattributes marks binary', 'fx/** binary\n', ''],
    ['a path its .gitattributes marks -diff', 'fx/** -diff\n', ''],
    ['a file holding a NUL byte', '', '\u0000'],
    ['a path whose diff driver has a textconv that prints nothing', 'fx/** diff=quiet\n', ''],
  ])('pre-flight scans %s and stops with exit 5, naming file:line', (_, attrs, lead) => {
    git(batch, 'config', 'diff.quiet.textconv', 'true');
    const sha = pr(96, baseSha, (d) => {
      if (attrs) write(d, '.gitattributes', attrs);
      write(d, 'fx/k.txt', `${lead}// fixture\nconst sample = '${pat}';\n`);
    });
    const r = runBatch([`96 ${sha}`]);
    expect(r.out).not.toContain('pre-flight ok');
    expect(r.code).toBe(5);
    expect(r.err).toContain('fx/k.txt:2 github_pat');
    expect(r.err).not.toContain(pat);
  });

  it('pre-flight passes a binary file with no secret-shaped text', () => {
    const sha = pr(97, baseSha, (d) => write(d, 'fx/img.bin', '\u0000\u0001PNG\r\n\u001a\nIHDR\u0000\u0000\u0010\n'));
    const r = runBatch([`97 ${sha}`]);
    expect(r.code).toBe(0);
    expect(r.out).toContain('pre-flight ok');
  });

  it('pre-flight passes a plain test string', () => {
    const sha = pr(86, baseSha, (d) => write(d, 'src/plain.ts', "const label = 'plain test string';\nconst key = 'unitChoices.v1';\n"));
    const r = runBatch([`86 ${sha}`]);
    expect(r.code).toBe(0);
    expect(r.out).toContain('pre-flight ok');
  });

  it('--skip refuses a kept PR whose head contains the skipped one (exit 1), naming both, before merging', () => {
    const a = pr(87, baseSha, (d) => write(d, 'src/b.txt', 'b by 87\n'));
    const c = pr(88, a, (d) => write(d, 'src/new.txt', 'new by 88\n')); // built on 87
    const r = runBatch([`87 ${a}`, `88 ${c}`], false, ['--skip', '87']);
    expect(r.code).toBe(1);
    expect(r.err).toContain('#88');
    expect(r.err).toContain('#87');
    expect(git(batch, 'rev-parse', 'HEAD')).toBe(git(batch, 'rev-parse', 'origin/main'));
  });

  it('--skip refuses a kept PR built on a skipped PR\'s middle commit (exit 1), naming both, before anything merges', () => {
    const free = pr(93, baseSha, (d) => write(d, 'src/free.txt', 'free\n')); // unrelated, listed first
    const a1 = pr(87, baseSha, (d) => write(d, 'src/b.txt', 'b by 87, first\n'));
    const a2 = pr(87, a1, (d) => write(d, 'src/b.txt', 'b by 87, second\n')); // 87's head is A2
    const c = pr(88, a1, (d) => write(d, 'src/new.txt', 'new by 88\n')); // built on A1, not on 87's head
    const r = runBatch([`93 ${free}`, `87 ${a2}`, `88 ${c}`], false, ['--skip', '87']);
    expect(r.code).toBe(1);
    expect(r.err).toContain('#88');
    expect(r.err).toContain('#87');
    expect(git(batch, 'rev-parse', 'HEAD')).toBe(git(batch, 'rev-parse', 'origin/main'));
  });

  // US-64 AC15a: main is refs/remotes/origin/main. A local branch named origin/main, made after the batch clone is
  // reset to main and pointing at a PR's head, changes no answer; each row runs first without it.
  it.each([
    ['the pre-flight scan', () => {
      const sha = pr(84, baseSha, (d) => write(d, 'src/fixture.ts', `// fixture\nconst sample = '${pat}';\n`));
      return { at: sha, lines: [`84 ${sha}`], extra: [], code: 5, says: 'src/fixture.ts:2 github_pat' };
    }],
    ['the --skip ancestry check', () => {
      const a = pr(87, baseSha, (d) => write(d, 'src/b.txt', 'b by 87\n'));
      const c = pr(88, a, (d) => write(d, 'src/new.txt', 'new by 88\n'));
      return { at: a, lines: [`87 ${a}`, `88 ${c}`], extra: ['--skip', '87'], code: 1, says: 'PR #88 shares commit' };
    }],
    ['the stories proof (AC13)', () => {
      const late = pr(31, baseSha, addAc('- AC4 from thirty-one'));
      const early = pr(32, baseSha, addAc('- AC3 from thirty-two'));
      return { at: late, lines: [`32 ${early}`, `31 ${late}`], extra: [], code: 0, says: 'proof ok' };
    }],
  ])('%s reads main as refs/remotes/origin/main, not a local branch named origin/main (US-64 AC15a)', (_, make) => {
    const { at, lines, extra, code, says } = make();
    for (const shadow of [false, true]) {
      git(batch, 'fetch', '-q', 'origin', 'main');
      git(batch, 'reset', '-q', '--hard', 'refs/remotes/origin/main');
      if (shadow) git(batch, 'branch', 'origin/main', at);
      const r = runBatch(lines, true, extra);
      expect(r.code, `shadow ${shadow}: ${r.err}`).toBe(code);
      expect(`${r.out}${r.err}`).toContain(says);
    }
  });

  /** Skipped PR 87 reviewed at A2 (on A1), then force-pushed onto an unrelated commit; kept PR 88 is built on A1. */
  function forcePushedSkip() {
    const a1 = pr(87, baseSha, (d) => write(d, 'src/b.txt', 'b by 87, first\n'));
    const a2 = pr(87, a1, (d) => write(d, 'src/b.txt', 'b by 87, second\n'));
    const c = pr(88, a1, (d) => write(d, 'src/new.txt', 'new by 88\n'));
    pr(87, baseSha, (d) => write(d, 'src/other.txt', 'rewritten 87\n')); // A2 is now on no PR ref
    return { a2, c };
  }

  it('--skip stops (exit 4, naming the PR) when a skipped PR\'s reviewed head cannot be fetched', () => {
    const { a2, c } = forcePushedSkip();
    git(origin, 'reflog', 'expire', '--expire=now', '--all');
    git(origin, 'gc', '-q', '--prune=now'); // A2 is gone from origin too
    const r = runBatch([`87 ${a2}`, `88 ${c}`], false, ['--skip', '87']);
    expect(r.code).toBe(4);
    expect(r.err).toContain('#87');
    expect(git(batch, 'rev-parse', 'HEAD')).toBe(git(batch, 'rev-parse', 'origin/main'));
  });

  it('--skip fetches a skipped PR\'s force-pushed reviewed head and still catches the shared commit', () => {
    const { a2, c } = forcePushedSkip();
    const r = runBatch([`87 ${a2}`, `88 ${c}`], false, ['--skip', '87']);
    expect(r.code).toBe(1);
    expect(r.err).toContain('#88');
    expect(r.err).toContain('#87');
    expect(git(batch, 'rev-parse', 'HEAD')).toBe(git(batch, 'rev-parse', 'origin/main'));
  });

  it('--skip still checks a skipped PR\'s current head after fetching its reviewed one by sha', () => {
    const reviewed = pr(87, baseSha, (d) => write(d, 'src/b.txt', 'b by 87, reviewed\n'));
    const now = pr(87, baseSha, (d) => write(d, 'src/other.txt', 'rewritten 87\n')); // reviewed is now on no ref
    const c = pr(88, now, (d) => write(d, 'src/new.txt', 'new by 88\n')); // built on 87's current head
    const r = runBatch([`87 ${reviewed}`, `88 ${c}`], false, ['--skip', '87']);
    expect(r.code).toBe(1);
    expect(r.err).toContain('#88');
    expect(git(batch, 'rev-parse', 'HEAD')).toBe(git(batch, 'rev-parse', 'origin/main'));
  });

  it('--skip that leaves nothing to build exits 1', () => {
    const a = pr(89, baseSha, (d) => write(d, 'src/b.txt', 'b by 89\n'));
    const r = runBatch([`89 ${a}`], false, ['--skip', '89']);
    expect(r.code).toBe(1);
    expect(r.err).toContain('nothing to build');
  });

  it('pre-flight finds a private key whose body is on the next line, at the header line', () => {
    const pem = ['-----BEGIN ', 'PRIVATE KEY-----', '\n', 'MIIE', 'abcd'.repeat(10), '\n'].join('');
    const sha = pr(90, baseSha, (d) => write(d, 'src/key.txt', `intro\n${pem}`));
    const r = runBatch([`90 ${sha}`]);
    expect(r.code).toBe(5);
    expect(r.err).toContain('src/key.txt:2 private_key');
    expect(r.err).not.toContain('abcd');
  });

  it('pre-flight reports each credential at its own line, a private key starting mid-hunk included', () => {
    const pem = ['-----BEGIN ', 'PRIVATE KEY-----', '\n', 'MIIE', 'abcd'.repeat(10)].join('');
    // src/a.txt has three lines, so the added hunk starts at line 4.
    const body = ['plain', `const one = '${pat}';`, 'plain', pem, 'plain', `const two = '${pat}';`].join('\n');
    const sha = pr(94, baseSha, (d) => write(d, 'src/a.txt', `a1\na2\na3\n${body}\n`));
    const r = runBatch([`94 ${sha}`]);
    expect(r.code).toBe(5);
    const hits = r.err.split('\n').filter((l) => l.startsWith('src/a.txt:')).sort();
    expect(hits).toEqual(['src/a.txt:10 github_pat', 'src/a.txt:5 github_pat', 'src/a.txt:7 private_key']);
    expect(r.err).not.toContain(pat);
    expect(r.err).not.toContain('abcd');
  });

  // Times growth, not speed (docs/gotchas.md 2026-11-13 and 2026-12-13, lead TA-3), through the shared helper: 8x the
  // lines must take under 8x the time. The batch's fixed cost (a process and a git diff, about 0.4 s) keeps a linear
  // scan near 2x (0.65 s for 150,000 lines, 2026-11-26) and dilutes a quadratic one, so the limit stays at 8, not the
  // helper's default 8^1.5: a per-match search from the top measured 17x on 2026-12-13.
  it('pre-flight scans a 150,000-line hunk of credential shapes in linear time', async () => {
    const hunk = (n: number, size: number) => {
      const lines = Array.from({ length: size }, (_, i) => `v${i} ${pat}`).join('\n');
      return { n, size, sha: pr(n, baseSha, (d) => write(d, 'src/big.txt', `${lines}\n`)) };
    };
    const ratio = await fastestInTurn('pre-flight scan', [hunk(96, 18_750), hunk(95, 150_000)], ({ n, size, sha }) => {
      const r = runBatch([`${n} ${sha}`]);
      expect(r.code).toBe(5);
      expect(r.err).toContain('src/big.txt:1 github_pat');
      expect(r.err).toContain(`src/big.txt:${size} github_pat`); // the whole report, not cut short at exit
      expect(r.err).not.toContain(pat);
    }, 8);
    expect(ratio).toBeLessThan(8);
  }, 120000);

  /** The batch as a linked worktree of a main clone whose own hook is `hook`; main has two package folders. */
  function inWorktree(hook: string): { main: string; got: string } {
    const main = join(root, 'main-clone');
    git(root, 'clone', '-q', origin, main);
    write(main, '.claude/hooks/worktree-guard.cjs', hook);
    writeFileSync(join(main, '.git/info/exclude'), '.claude/hooks/\nnode_modules\n');
    mkdirSync(join(main, 'node_modules'));
    mkdirSync(join(main, 'widget-src/node_modules'), { recursive: true });
    batch = join(main, '.claude/worktrees/b');
    git(main, 'worktree', 'add', '-q', '--detach', batch, 'origin/main');
    return { main, got: join(main, '.claude/hooks/got.json') };
  }
  const RECORD = "const fs = require('fs'); const path = require('path'); const i = fs.readFileSync(0, 'utf8'); fs.writeFileSync(path.join(__dirname, 'got.json'), i);\n";

  it('pre-flight runs the main checkout hook for the worktree, never the batch tree copy', () => {
    const made = "for (const d of ['node_modules', 'widget-src/node_modules']) fs.mkdirSync(path.join(JSON.parse(i).cwd, d), { recursive: true });\n";
    const { got } = inWorktree(RECORD + made);
    const trap = join(root, 'trapped');
    const sha = pr(91, baseSha, (d) =>
      write(d, '.claude/hooks/worktree-guard.cjs', `require('fs').writeFileSync(${JSON.stringify(trap)}, 'ran');\n`),
    );
    const r = runBatch([`91 ${sha}`]);
    expect(r.code).toBe(0);
    expect(existsSync(trap)).toBe(false);
    const event = JSON.parse(readFileSync(got, 'utf8'));
    expect(event).toMatchObject({ hook_event_name: 'PreToolUse', tool_name: 'Bash', cwd: realpathSync(batch) });
    expect(existsSync(join(batch, 'widget-src/node_modules'))).toBe(true);
    expect(r.out).not.toContain('run:');
  });

  it('pre-flight calls the hook when only some package folders exist, and prints the command for the rest', () => {
    const { main, got } = inWorktree(RECORD);
    mkdirSync(join(batch, 'node_modules'));
    const sha = pr(92, baseSha, (d) => write(d, 'src/new.txt', 'new by 92\n'));
    const r = runBatch([`92 ${sha}`]);
    expect(r.code).toBe(0);
    expect(existsSync(got)).toBe(true);
    expect(r.out).toContain('no widget-src/node_modules;');
    expect(r.out).toContain(`| node ${join(realpathSync(main), '.claude/hooks/worktree-guard.cjs')}`);
  });
});

describe('merge-batch.mjs on the split stories (docs/stories/, tools/stories.mjs)', () => {
  const INDEX = ['# Stories', '', '- [US-1 · One](stories/US-1.md)', '', '## Coverage', ''].join('\n');
  const PART = ['### US-1 · One', '- AC1 one', '- AC2 two', '- Tests: none', ''].join('\n');
  let splitSha: string;
  beforeEach(() => {
    advanceMain((d) => {
      write(d, 'docs/user-stories.md', INDEX);
      write(d, 'docs/stories/US-1.md', PART);
    });
    splitSha = git(root, '--git-dir', origin, 'rev-parse', 'main');
  });
  const addPartAc = (line: string) => (d: string) => {
    const p = join(d, 'docs/stories/US-1.md');
    writeFileSync(p, readFileSync(p, 'utf8').replace('- Tests: none', `${line}\n- Tests: none`));
  };
  const addStory = (id: number, title: string) => (d: string) => {
    const p = join(d, 'docs/user-stories.md');
    const line = `- [US-${id} · ${title}](stories/US-${id}.md)`;
    writeFileSync(p, readFileSync(p, 'utf8').replace('(stories/US-1.md)\n', `(stories/US-1.md)\n\n${line}\n`));
    write(d, `docs/stories/US-${id}.md`, `### US-${id} · ${title}\n- AC1 ${title}\n`);
  };

  it('keeps the ACs two PRs add at the same line of one part, in AC order, and proves the diff', () => {
    const late = pr(131, splitSha, addPartAc('- AC4 from 131'));
    const early = pr(132, splitSha, addPartAc('- AC3 from 132'));
    const r = runBatch([`131 ${late}`, `132 ${early}`]);
    expect(r.code).toBe(0);
    expect(r.out).toContain('proof ok');
    const md = readFileSync(join(batch, 'docs/stories/US-1.md'), 'utf8');
    expect(md).toBe(PART.replace('- Tests: none', '- AC3 from 132\n- AC4 from 131\n- Tests: none'));
  });

  it('keeps the index lines of two new stories added at the same place, ours first', () => {
    const a = pr(133, splitSha, addStory(74, 'Seventy-four'));
    const b = pr(134, splitSha, addStory(75, 'Seventy-five'));
    const r = runBatch([`133 ${a}`, `134 ${b}`]);
    expect(r.code).toBe(0);
    expect(r.out).toContain('proof ok');
    expect(readFileSync(join(batch, 'docs/user-stories.md'), 'utf8')).toBe(
      INDEX.replace(
        '(stories/US-1.md)\n',
        '(stories/US-1.md)\n\n- [US-74 · Seventy-four](stories/US-74.md)\n\n- [US-75 · Seventy-five](stories/US-75.md)\n',
      ),
    );
    expect(git(batch, 'status', '--porcelain')).toBe('');
  });

  // Each PR puts its line right after US-1's, with no blank; a blank then ends the list before "## Coverage".
  const addAdjacent = (id: number, title: string) => (d: string) => {
    const p = join(d, 'docs/user-stories.md');
    writeFileSync(p, readFileSync(p, 'utf8').replace('(stories/US-1.md)\n', `(stories/US-1.md)\n- [US-${id} · ${title}](stories/US-${id}.md)\n`));
    write(d, `docs/stories/US-${id}.md`, `### US-${id} · ${title}\n- AC1 ${title}\n`);
  };

  it('keeps two adjacent index lines added at the same place, with no blank invented before the section break', () => {
    const a = pr(141, splitSha, addAdjacent(74, 'Seventy-four'));
    const b = pr(142, splitSha, addAdjacent(75, 'Seventy-five'));
    const r = runBatch([`141 ${a}`, `142 ${b}`]);
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    expect(r.out).toContain('proof ok');
    expect(readFileSync(join(batch, 'docs/user-stories.md'), 'utf8')).toBe(
      INDEX.replace('(stories/US-1.md)\n', '(stories/US-1.md)\n- [US-74 · Seventy-four](stories/US-74.md)\n- [US-75 · Seventy-five](stories/US-75.md)\n'),
    );
  });

  it('keeps both index lines when two PRs add a story at the same place with different trailing blanks, and proves the diff', () => {
    // Both insert right after US-1's line; 143's line carries a blank of its own, 144's does not, so git conflicts.
    const withBlank = (d: string) => {
      const p = join(d, 'docs/user-stories.md');
      writeFileSync(p, readFileSync(p, 'utf8').replace('(stories/US-1.md)\n', '(stories/US-1.md)\n- [US-74 · Seventy-four](stories/US-74.md)\n\n'));
      write(d, 'docs/stories/US-74.md', '### US-74 · Seventy-four\n- AC1 Seventy-four\n');
    };
    const a = pr(143, splitSha, withBlank);
    const b = pr(144, splitSha, addAdjacent(75, 'Seventy-five'));
    const r = runBatch([`143 ${a}`, `144 ${b}`]);
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    expect(r.out).toContain('#144');
    expect(r.out).toMatch(/PR #144 \S+ merged \(stories ACs merged, proof ok\)/);
    expect(readFileSync(join(batch, 'docs/user-stories.md'), 'utf8')).toBe(
      INDEX.replace('(stories/US-1.md)\n', '(stories/US-1.md)\n- [US-74 · Seventy-four](stories/US-74.md)\n\n- [US-75 · Seventy-five](stories/US-75.md)\n'),
    );
    expect(git(batch, 'status', '--porcelain')).toBe('');
  });

  it('stops with exit 2 when two PRs take the same story number', () => {
    const a = pr(135, splitSha, addStory(74, 'Mine'));
    const b = pr(136, splitSha, addStory(74, 'Theirs'));
    const r = runBatch([`135 ${a}`, `136 ${b}`]);
    expect(r.code).toBe(2);
    expect(r.err).toContain('#136');
    expect(existsSync(join(batch, '.git/MERGE_HEAD'))).toBe(true);
  });

  it('stops with exit 2 when two PRs list the same story at separate places and git merges them cleanly', () => {
    const line = '- [US-74 · Twice](stories/US-74.md)';
    const part = (d: string) => write(d, 'docs/stories/US-74.md', '### US-74 · Twice\n- AC1 twice\n');
    const top = (d: string) => {
      const p = join(d, 'docs/user-stories.md');
      writeFileSync(p, readFileSync(p, 'utf8').replace('# Stories\n', `# Stories\n\n${line}\n`));
      part(d);
    };
    const end = (d: string) => {
      writeFileSync(join(d, 'docs/user-stories.md'), `${INDEX}\n${line}\n`);
      part(d);
    };
    const a = pr(139, splitSha, top);
    const b = pr(140, splitSha, end);
    const r = runBatch([`139 ${a}`, `140 ${b}`]);
    expect(r.code).toBe(2);
    expect(r.err).toContain('#140');
    expect(r.err).toContain('US-74 twice');
    expect(() => git(batch, 'merge-base', '--is-ancestor', b, 'HEAD')).toThrow();
    expect(existsSync(join(batch, '.git/MERGE_HEAD'))).toBe(true);
  });

  it('still stops with exit 2 on a code conflict beside a stories one', () => {
    const a = pr(137, splitSha, (d) => { addPartAc('- AC3 a')(d); write(d, 'src/a.txt', 'a1\nfrom 137\na3\n'); });
    const b = pr(138, splitSha, (d) => { addPartAc('- AC4 b')(d); write(d, 'src/a.txt', 'a1\nfrom 138\na3\n'); });
    const r = runBatch([`137 ${a}`, `138 ${b}`]);
    expect(r.code).toBe(2);
    expect(r.err).toContain('src/a.txt');
  });
});
