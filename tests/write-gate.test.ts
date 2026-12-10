/**
 * US-64 AC6: live writes run merged code only (tools/write-gate.mjs, docs/git-workflow.md § Exceptions).
 * A throwaway "main checkout" with a local bare remote stands in for Brad's; each case checks the refusal the
 * tool would print, or null when it may write.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkCanonicalRoot, mergedWorktreeProblem } from '../tools/write-gate.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ENV = {
  ...process.env,
  GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_AUTHOR_NAME: 'test', GIT_AUTHOR_EMAIL: 'test@example.invalid',
  GIT_COMMITTER_NAME: 'test', GIT_COMMITTER_EMAIL: 'test@example.invalid',
};
let S: string, MAIN: string;
const sh = (cwd: string, cmd: string) => {
  const r = spawnSync('bash', ['-c', cmd], { cwd, encoding: 'utf8', env: ENV });
  if (r.status !== 0) throw new Error(`${cmd}: ${r.stderr}`);
  return r.stdout.trim();
};
// The real git, run with the clean config above.
const git = (dir: string, args: string[]) => {
  const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8', env: ENV });
  return r.status === 0 ? r.stdout.trim() : null;
};
const gate = (repoRoot: string, cwd = repoRoot) => checkCanonicalRoot({ roots: [MAIN], repoRoot, cwd, git });
const worktree = (name: string) => {
  sh(MAIN, `git fetch -q origin main && git worktree add -q --detach .claude/worktrees/${name} origin/main`);
  return join(MAIN, '.claude/worktrees', name);
};

beforeAll(() => {
  S = realpathSync(mkdtempSync(join(tmpdir(), 'write-gate-')));
  MAIN = join(S, 'main');
  sh(S, 'git init -q --bare -b main remote.git && git clone -q remote.git main 2>/dev/null');
  writeFileSync(join(MAIN, '.gitignore'), '.claude/\n');
  writeFileSync(join(MAIN, 'tool.mjs'), 'one\n');
  sh(MAIN, 'git add -A && git commit -q -m one && git push -q origin main');
}, 60_000);
afterAll(() => rmSync(S, { recursive: true, force: true }));

describe('write-gate.mjs (US-64 AC6)', () => {
  it('allows the main checkout at exactly origin/main with no tracked change', () => {
    expect(gate(MAIN)).toBeNull();
  });
  it('refuses the main checkout with a tracked change or an unpushed commit (review R2)', () => {
    writeFileSync(join(MAIN, 'tool.mjs'), 'edited in main\n');
    expect(gate(MAIN)).toMatch(/it has tracked changes/);
    sh(MAIN, 'git checkout -q -- tool.mjs && git commit -q --allow-empty -m local');
    expect(gate(MAIN)).toMatch(/HEAD is not exactly origin\/main/);
    sh(MAIN, 'git reset -q --hard origin/main');
    expect(gate(MAIN)).toBeNull();
  });
  it('allows a session worktree at exactly origin/main with no tracked change', () => {
    expect(gate(worktree('clean'))).toBeNull();
  });
  it('refuses a session worktree with a tracked change (its own unmerged code)', () => {
    const w = worktree('dirty');
    writeFileSync(join(w, 'tool.mjs'), 'changed\n');
    expect(gate(w)).toMatch(/it has tracked changes/);
  });
  it('refuses a session worktree whose HEAD is not origin/main', () => {
    const w = worktree('ahead');
    sh(w, 'git commit -q --allow-empty -m unmerged');
    expect(gate(w)).toMatch(/HEAD is not exactly origin\/main/);
  });
  it('refuses a change hidden by skip-worktree', () => {
    const w = worktree('hidden');
    sh(w, 'git update-index --skip-worktree tool.mjs');
    writeFileSync(join(w, 'tool.mjs'), 'hidden\n');
    expect(gate(w)).toMatch(/skip-worktree/);
  });
  it('refuses a change hidden by assume-unchanged', () => {
    const w = worktree('assumed');
    sh(w, 'git update-index --assume-unchanged tool.mjs');
    writeFileSync(join(w, 'tool.mjs'), 'hidden\n');
    expect(sh(w, 'git status --porcelain --untracked-files=no')).toBe('');
    expect(gate(w)).toMatch(/assume-unchanged/);
  });
  it('refuses a plain folder under .claude/worktrees/, which git resolves to the main checkout', () => {
    const fake = join(MAIN, '.claude/worktrees/fake');
    mkdirSync(fake, { recursive: true });
    expect(mergedWorktreeProblem(fake, [MAIN], git)).toMatch(/not a git worktree/);
    expect(gate(fake)).toMatch(/this tool copy is at/);
  });
  it('refuses a separate clone, and a merged tool invoked from a dirty worktree', () => {
    sh(S, 'git clone -q remote.git other 2>/dev/null');
    expect(gate(join(S, 'other'))).toMatch(/this tool copy is at/);
    const w = worktree('cwd-dirty');
    writeFileSync(join(w, 'tool.mjs'), 'changed\n');
    expect(gate(MAIN, w)).toMatch(/must be invoked from the main checkout or a session worktree at exactly origin\/main.*tracked changes/);
  });
  it('refuses a registered worktree path that now holds a separate clone with its own origin/main', () => {
    const w = worktree('swapped');
    rmSync(w, { recursive: true, force: true });
    sh(S, `git clone -q remote.git ${w} 2>/dev/null`);
    sh(w, 'echo unmerged > tool.mjs && git commit -qam unmerged && git update-ref refs/remotes/origin/main HEAD');
    expect(sh(MAIN, 'git worktree list --porcelain').split('\n')).toContain(`worktree ${w}`);
    expect(mergedWorktreeProblem(w, [MAIN], git)).toMatch(/not a worktree of the canonical repo/);
    expect(gate(w)).toMatch(/this tool copy is at .*not a worktree of the canonical repo/);
  });
  it('refuses a copy of a session worktree that the main checkout does not list', () => {
    const w = worktree('listed');
    const copy = join(MAIN, '.claude/worktrees/copied');
    sh(S, `cp -R ${w} ${copy}`);
    expect(sh(MAIN, 'git worktree list --porcelain').split('\n')).not.toContain(`worktree ${copy}`);
    expect(mergedWorktreeProblem(copy, [MAIN], git)).toMatch(/not a registered worktree of the canonical repo/);
    expect(gate(copy)).toMatch(/this tool copy is at .*not a registered worktree of the canonical repo/);
  });
  it('refuses a scratch folder whose tools/ links to the real one (the cwd check)', () => {
    const scratch = join(S, 'scratch');
    mkdirSync(scratch);
    symlinkSync(MAIN, join(scratch, 'tools'));
    expect(gate(MAIN, scratch)).toMatch(/is not in a git checkout/);
  });
  // A copy of each tool outside the main checkout is always refused, so these runs can never write for real.
  it('publish-guides and build-privacy-page --publish stop at the gate: no request leaves, exit 1 (review R9)', () => {
    const copy = join(S, 'toolcopy');
    for (const f of ['scripts/publish-guides.mjs', 'scripts/build-privacy-page.mjs', 'tools/write-gate.mjs',
      'tools/escape-html.mjs', 'scripts/guide-compare.mjs', 'scripts/guide-front-matter.mjs', 'docs/privacy-connector-addendum.md']) {
      mkdirSync(dirname(join(copy, f)), { recursive: true });
      copyFileSync(join(ROOT, f), join(copy, f));
    }
    // Any fetch the tool makes is written down instead of sent.
    const log = join(S, 'fetches.log');
    writeFileSync(join(S, 'no-fetch.mjs'), `import { appendFileSync } from 'node:fs';\n`
      + `globalThis.fetch = async (u) => { appendFileSync(${JSON.stringify(log)}, String(u) + '\\n'); throw new Error('no network'); };\n`);
    for (const tool of ['scripts/publish-guides.mjs', 'scripts/build-privacy-page.mjs']) {
      const r = spawnSync('node', ['--import', join(S, 'no-fetch.mjs'), join(copy, tool), '--publish'], {
        cwd: copy, encoding: 'utf8', env: { ...ENV, SHOPIFY_EDU_SHOP: 'example.invalid', SHOPIFY_EDU_ACCESS_TOKEN: 'x' } });
      expect(r.status, tool).toBe(1);
      expect(r.stderr, tool).toMatch(/^REFUSED \(.*--publish\): live writes run only from the main checkout/m);
      expect(existsSync(log), tool).toBe(false);
    }
  });
  it('the TypeScript live-write tools run the gate as the first statement of their command-line entry', () => {
    for (const f of ['tools/backfill-shopify-link-proof.ts', 'tools/repair-trigger-first-links.ts', 'tools/mcp-reviewer-token.ts']) {
      const src = readFileSync(join(ROOT, f), 'utf8');
      expect(src, f).toMatch(/import\.meta\.url[^\n]*\{\n\s*(if \(process\.argv\.includes\('--execute'\)\) )?requireMergedCode\('/);
    }
  });
});
