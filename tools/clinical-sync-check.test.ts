import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkClinicalSync } from './clinical-sync-check.mjs';

const algorithm = 'health_roadmap_algorithm.md';
const evidence = 'packages/health-core/src/evidence-general.ts';
const page = 'roadmap_text.html';
const article = '<p>[1, 2-3] [1]</p><h2 id="references">References</h2>' +
  '<ol><li>A</li><li>B</li><li>C</li></ol><h2>Changelog</h2>[4]';
const reason = 'clinical-sync-skip: Formatting only';

describe('US-07 AC1 clinical sync', () => {
  it('accepts the repository article and a change to all three sources', () => {
    expect(checkClinicalSync([algorithm, evidence, page], '', readFileSync(page, 'utf8'))).toEqual([]);
  });

  it.each([
    { paths: [algorithm], missing: page },
    { paths: [page], missing: algorithm },
    { paths: [evidence], missing: page },
    { paths: ['packages/health-core/src/evidence.ts'], missing: algorithm },
    { paths: [algorithm, page, 'packages/health-core/src/evidence.test.ts'], missing: 'evidence' },
    { paths: [algorithm, evidence], missing: page },
    { paths: [page, evidence], missing: algorithm },
    { paths: [evidence, 'packages/health-core/src/renamed.ts'], missing: page },
  ])('reports $missing for $paths', ({ paths, missing }) => {
    expect(checkClinicalSync(paths, 'clinical-sync-skip:   \nMore text', article))
      .toEqual([expect.stringContaining(missing)]);
  });

  it('accepts unrelated paths, tests alone and an explained partial change', () => {
    expect(checkClinicalSync(['docs/' + page, 'packages/health-core/src/evidence.test.ts'], '', article)).toEqual([]);
    expect(checkClinicalSync([page], reason, article)).toEqual([]);
  });

  it.each(['[0]', '[4]', '[1, 3-2]', '[1, 2-4]', '[1,]', '[2', '[01]'])(
    'reports %s even with a reason', citation => {
      expect(checkClinicalSync([page], reason, article.replace('[1, 2-3]', citation)))
        .toEqual([expect.stringContaining('citation')]);
    });

  it.each(['', '<ol></ol>', '<ol start="2"><li>A</li></ol>', '<ol><li value="3">A</li></ol>'])(
    'requires a numbered list starting at one (%s)', list => {
      expect(checkClinicalSync([], '', article.replace(/<ol>.*<\/ol>/, list)))
        .toEqual([expect.stringContaining('reference')]);
    });

  /** A temporary repository with the article at a base commit; `check` runs the command there. */
  function withRepo(test: (git: (...args: string[]) => string, check: (base: string) => { status: number | null; stderr: string }) => void) {
    const repo = mkdtempSync(join(tmpdir(), 'clinical-sync-'));
    try {
      const git = (...args: string[]) => spawnSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid',
        '-c', 'commit.gpgsign=false', ...args], { cwd: repo, encoding: 'utf8' }).stdout.trim();
      git('init', '-q');
      writeFileSync(join(repo, page), article);
      git('add', '.');
      git('commit', '-qm', 'Base');
      test(git, (base) => spawnSync('node', [resolve('tools/clinical-sync-check.mjs'), base], { cwd: repo, encoding: 'utf8' }));
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  }
  const edit = (git: (...args: string[]) => string, file: string, text: string, message: string) => {
    mkdirSync(dirname(join(git('rev-parse', '--show-toplevel'), file)), { recursive: true });
    writeFileSync(join(git('rev-parse', '--show-toplevel'), file), text);
    git('add', '.');
    git('commit', '-qm', message);
  };

  // The command reads the reason from git's trailers, which git finds only in a message's last paragraph.
  it.each([
    { ending: 'a reason in its own last paragraph', tail: '\n\nclinical-sync-skip: Formatting only', code: 0 },
    { ending: 'a reason inside the line count paragraph', tail: '\nclinical-sync-skip: Formatting only', code: 1 },
    { ending: 'an empty reason', tail: '\n\nclinical-sync-skip:', code: 1 },
    { ending: 'no reason', tail: '', code: 1 },
  ])('US-07 AC1: the command exits $code for a page-only commit with $ending', ({ tail, code }) => {
    withRepo((git, check) => {
      const base = git('rev-parse', 'HEAD');
      edit(git, page, article.replace('[1]', '[2]'), `Page\n\nNet production code: +0/-0 lines.${tail}`);
      const r = check(base);
      expect(r.status).toBe(code);
      if (code) expect(r.stderr).toContain('Missing health_roadmap_algorithm.md');
    });
  });

  it('US-07 AC1: the command compares from the merge base, so a base that moved on changes nothing', () => {
    withRepo((git, check) => {
      git('checkout', '-qb', 'branch');
      edit(git, page, article.replace('[1]', '[2]'), 'Page only');
      git('checkout', '-q', '-');
      edit(git, algorithm, 'rule', 'Algorithm');
      edit(git, evidence, 'reason', 'Evidence');
      edit(git, page, article.replace('[1]', '[3]'), 'Page');
      const main = git('rev-parse', 'HEAD');
      git('checkout', '-q', 'branch');
      const r = check(main);
      expect(r.status).toBe(1);
      expect(r.stderr).toContain('Missing health_roadmap_algorithm.md, packages/health-core/src/evidence*.ts.');
    });
  });

  it('US-07 AC1: a base commit missing from the clone exits 1 with one plain sentence', () => {
    withRepo((_git, check) => {
      const r = check('0123456789abcdef0123456789abcdef01234567');
      expect(r.status).toBe(1);
      expect(r.stderr.trim()).toBe('Base commit 0123456789abcdef0123456789abcdef01234567 or its merge base with HEAD is ' +
        'not in this clone. The check needs the history from the merge base to HEAD (in CI, a checkout with fetch-depth: 0).');
    });
  });
});
