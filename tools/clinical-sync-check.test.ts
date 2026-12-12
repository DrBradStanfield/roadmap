import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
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

  // The command reads the reason from git's trailers, which git finds only in a message's last paragraph.
  it.each([
    { ending: 'a reason in its own last paragraph', tail: '\n\nclinical-sync-skip: Formatting only', code: 0 },
    { ending: 'a reason inside the line count paragraph', tail: '\nclinical-sync-skip: Formatting only', code: 1 },
    { ending: 'an empty reason', tail: '\n\nclinical-sync-skip:', code: 1 },
    { ending: 'no reason', tail: '', code: 1 },
  ])('US-07 AC1: the command exits $code for a page-only commit with $ending', ({ tail, code }) => {
    const repo = mkdtempSync(join(tmpdir(), 'clinical-sync-'));
    try {
      const git = (...args: string[]) => spawnSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid',
        '-c', 'commit.gpgsign=false', ...args], { cwd: repo, encoding: 'utf8' }).stdout.trim();
      git('init', '-q');
      writeFileSync(join(repo, page), article);
      git('add', '.');
      git('commit', '-qm', 'Base');
      const base = git('rev-parse', 'HEAD');
      writeFileSync(join(repo, page), article.replace('[1]', '[2]'));
      git('commit', '-qam', `Page\n\nNet production code: +0/-0 lines.${tail}`);
      const r = spawnSync('node', [resolve('tools/clinical-sync-check.mjs'), base], { cwd: repo, encoding: 'utf8' });
      expect(r.status).toBe(code);
      if (code) expect(r.stderr).toContain('Missing health_roadmap_algorithm.md');
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });
});
