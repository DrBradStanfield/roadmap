/**
 * US-50 AC2a: the index rebuild exits 1, naming each article it leaves out and
 * why, so CI's "Verify blog index is in sync" step (.github/workflows/ci.yml)
 * goes red on an article that would never reach docs/blog/index.json. The step
 * runs the rebuild and then `git diff --quiet docs/blog/index.json`; a skipped
 * file changes nothing in the index, so only the rebuild's exit can catch it.
 *
 * The rebuild and the readers that serve an article (parseFrontmatter, used by
 * the chatbot's matched content, the YouTube context and the MCP knowledge
 * tool) agree: the rebuild refuses exactly the files whose frontmatter
 * parseFrontmatter cannot read a title from. Synthetic articles in a temp dir.
 */
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO_ROOT, tsxSpawn } from '../tools/test-helpers';
import { parseFrontmatter } from '../app/lib/frontmatter';

const GOOD = '---\ntitle: "Synthetic good article"\n---\n\nBody.\n';

/** Runs the rebuild in a temp tree holding a good blog article and `md` as docs/<dir>/new-article.md. */
function rebuild(md: string, dir = 'blog') {
  const root = mkdtempSync(join(tmpdir(), 'blog-index-'));
  try {
    mkdirSync(join(root, 'docs/blog'), { recursive: true });
    mkdirSync(join(root, 'docs/guideline'), { recursive: true });
    writeFileSync(join(root, 'docs/blog/good-article.md'), GOOD);
    writeFileSync(join(root, `docs/${dir}/new-article.md`), md);
    const [bin, args] = tsxSpawn([join(REPO_ROOT, 'scripts/rebuild-blog-index.ts')]);
    const r = spawnSync(bin, args, { cwd: root, encoding: 'utf8' });
    const handles = (JSON.parse(readFileSync(join(root, 'docs/blog/index.json'), 'utf8')) as { handle: string }[]).map((e) => e.handle);
    return { status: r.status, stderr: r.stderr, handles };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const CASES: [label: string, md: string, why: string | null][] = [
  ['LF frontmatter with a title', GOOD.replace('good', 'new'), null],
  ['CRLF line endings', '---\r\ntitle: "Synthetic article"\r\n---\r\n\r\nBody.\r\n', 'has CRLF line endings'],
  ['a byte order mark', '\uFEFF---\ntitle: "Synthetic article"\n---\n\nBody.\n', 'starts with a byte order mark'],
  ['a byte order mark and CRLF', '\uFEFF---\r\ntitle: "Synthetic article"\r\n---\r\nBody.\r\n', 'starts with a byte order mark'],
  ['no title', '---\nsummary: "Synthetic"\n---\nBody.\n', 'has no title'],
  ['an empty title', '---\ntitle: ""\n---\nBody.\n', 'has no title'],
  ['no frontmatter block', '# Synthetic article\n\nBody.\n', 'has no frontmatter block'],
  ['a blank line before the block', '\n---\ntitle: "Synthetic article"\n---\nBody.\n', 'has no frontmatter block'],
];

describe('rebuild-blog-index: an article left out of the index fails the run (US-50 AC2a)', () => {
  it.each(CASES)('%s', (_label, md, why) => {
    const r = rebuild(md);
    // The readers agree: refused exactly when parseFrontmatter finds no title.
    expect(Boolean(parseFrontmatter(md)?.title)).toBe(why === null);
    expect(r.handles).toContain('good-article');
    if (why === null) {
      expect(r.status).toBe(0);
      expect(r.handles).toContain('new-article');
    } else {
      expect(r.status).toBe(1);
      expect(r.handles).not.toContain('new-article');
      expect(r.stderr).toContain(`new-article.md ${why}: not indexed`);
      expect(r.stderr).toMatch(/1 file left out of docs\/blog\/index\.json: new-article\.md/);
    }
  }, 60_000);

  it('names a guideline the same way', () => {
    const r = rebuild('---\r\ntitle: "Synthetic guideline"\r\n---\r\n', 'guideline');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('new-article.md has CRLF line endings: not indexed');
  }, 60_000);
});
