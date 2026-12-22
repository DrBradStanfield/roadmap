/**
 * US-64 AC6a: a manual release (tools/release-checkout.sh) is cut from the remote-tracking main,
 * refs/remotes/origin/main, even when the main checkout holds a local branch or tag named origin/main
 * (git reads a bare `origin/main` as such a branch or tag first). Throwaway repos with a local bare
 * remote and a stub `npm`, as in tests/release-checkout.test.ts.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'tools/release-checkout.sh');
let S: string, MAIN: string, ENV: NodeJS.ProcessEnv;
const sh = (cwd: string, cmd: string) => {
  const r = spawnSync('bash', ['-c', cmd], { cwd, encoding: 'utf8', env: ENV });
  if (r.status !== 0) throw new Error(`${cmd}: ${r.stderr}`);
  return r.stdout.trim();
};

beforeAll(() => {
  S = realpathSync(mkdtempSync(join(tmpdir(), 'release-shadow-')));
  mkdirSync(join(S, 'bin'));
  writeFileSync(join(S, 'bin/npm'), '#!/bin/sh\necho "$*" > npm-ran\n');
  chmodSync(join(S, 'bin/npm'), 0o755);
  ENV = {
    ...process.env, PATH: `${join(S, 'bin')}:${process.env.PATH}`,
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_AUTHOR_NAME: 'test', GIT_AUTHOR_EMAIL: 'test@example.invalid',
    GIT_COMMITTER_NAME: 'test', GIT_COMMITTER_EMAIL: 'test@example.invalid',
  };
  MAIN = join(S, 'main');
  sh(S, 'git init -q --bare -b main remote.git && git clone -q remote.git main 2>/dev/null');
  writeFileSync(join(MAIN, '.gitignore'), 'npm-ran\n');
  writeFileSync(join(MAIN, 'app.txt'), 'merged\n');
  sh(MAIN, 'git add -A && git commit -q -m one && git push -q origin main');
  sh(MAIN, 'git commit -q --allow-empty -m unpushed');
}, 60_000);
afterAll(() => rmSync(S, { recursive: true, force: true }));

describe('tools/release-checkout.sh: a local ref named origin/main never ships (US-64 AC6a)', () => {
  it.each([
    ['no ref named origin/main', 'none', 'true', 'true'],
    ['a local branch named origin/main', 'branch', 'git branch origin/main HEAD', 'git branch -D origin/main'],
    ['a local tag named origin/main', 'tag', 'git tag origin/main HEAD', 'git tag -d origin/main'],
    ['an annotated local tag named origin/main', 'atag', 'git tag -a -m t origin/main HEAD', 'git tag -d origin/main'],
  ])('with %s at an unpushed commit, checks out the remote-tracking main and prints it', (_, kind, make, undo) => {
    sh(MAIN, make);
    try {
      const dest = join(S, `rel-${kind}`);
      const r = spawnSync('bash', [SCRIPT, dest], { cwd: MAIN, encoding: 'utf8', env: ENV });
      expect(r.status, r.stderr).toBe(0);
      expect(r.stdout.trim()).toBe(dest);
      const head = sh(dest, 'git rev-parse HEAD');
      expect(head).toBe(sh(MAIN, 'git rev-parse refs/remotes/origin/main'));
      expect(head).not.toBe(sh(MAIN, 'git rev-parse HEAD'));
    } finally {
      sh(MAIN, undo);
    }
  });
});
