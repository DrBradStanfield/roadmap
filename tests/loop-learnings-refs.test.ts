/**
 * A loop reads its docs/loops/<loop>/LEARNINGS.md at the start of every run and acts on it, but
 * nothing checked that the files it names still exist: an audit on 2026-12-07 found stale facts
 * there (PR 2601 corrected them). This test fails when a LEARNINGS file names a repo file that
 * is gone, so a rename or delete has to update the loop's notes in the same change.
 * Housekeeping (no user-facing behaviour). Same idea as tests/deploy-doc-refs.test.ts.
 */
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LOOPS = join(ROOT, 'docs/loops');
const EXT = 'ts|tsx|mts|mjs|cjs|js|jsx|swift|md|json|csv|sql|sh|py|yml|yaml|toml|html|css';
// A full repo path: starts at a real top-level folder, ends in a file extension.
const FULL = new RegExp(`(?<![\\w./-])((?:\\.github|\\.claude|app|docs|extensions|ios|packages|prototype|public|scripts|supabase|tests|tools|widget-src)/[\\w.@/-]*?\\.(?:${EXT}))(?![\\w/-])`, 'g');
// A bare file name with no folder in front of it.
const BARE = new RegExp(`(?<![\\w./-])([\\w.-]+\\.(?:${EXT}))(?![\\w/-])`, 'g');
// Names a LEARNINGS file may give that are not repo files, each with its reason.
const NOT_REPO_FILES: Record<string, string> = {
  'health-upload.js': 'the built widget bundle (sentry-fix, pdfjs Promise.withResolvers entry), not a source file',
};

const learnings = readdirSync(LOOPS, { withFileTypes: true })
  .filter((d) => d.isDirectory() && existsSync(join(LOOPS, d.name, 'LEARNINGS.md')))
  .map((d) => `docs/loops/${d.name}/LEARNINGS.md`);
const tracked = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);
const trackedNames = new Set(tracked.map((p) => basename(p)));
const trackedSet = new Set(tracked);

// Where a bare name points: the file of that name beside the LEARNINGS file, else at the repo root, else the
// only tracked file with that name. Several elsewhere is ambiguous (review of PR 2613: a deleted index.ts or
// types.ts would pass on another folder's copy), so the note has to give a path.
function bareProblem(doc: string, name: string): string | null {
  if (name in NOT_REPO_FILES || trackedSet.has(`${dirname(doc)}/${name}`) || trackedSet.has(name)) return null;
  const hits = tracked.filter((p) => basename(p) === name).length;
  if (hits === 1) return null;
  return hits === 0 ? 'not a file in the repo' : `${hits} files have this name; give its path`;
}

type Ref = { at: string; name: string };
function refs(doc: string): { full: Ref[]; bare: Ref[] } {
  const full: Ref[] = [];
  const bare: Ref[] = [];
  readFileSync(join(ROOT, doc), 'utf8').split('\n').forEach((text, i) => {
    const at = `${doc}:${i + 1}`;
    for (const [, path] of text.matchAll(FULL)) full.push({ at, name: path });
    // Strip full paths first so their last segment is not also read as a bare name.
    for (const [, name] of text.replace(FULL, ' ').matchAll(BARE)) bare.push({ at, name });
  });
  return { full, bare };
}

describe('loop LEARNINGS name files that exist', () => {
  it('finds every loop LEARNINGS file', () => {
    expect(learnings.length).toBeGreaterThanOrEqual(4);
  });

  it('reads file references from them (a broken reader cannot pass silently)', () => {
    const all = learnings.map(refs);
    expect(all.flatMap((r) => r.full).length).toBeGreaterThan(0);
    expect(all.flatMap((r) => r.bare).length).toBeGreaterThan(0);
  });

  it.each(learnings)('%s: every repo path it names exists', (doc) => {
    const missing = refs(doc).full.filter(({ name }) => !existsSync(join(ROOT, name))).map(({ at, name }) => `${at} ${name}`);
    expect(missing).toEqual([]);
  });

  it.each(learnings)('%s: every bare file name it gives is one file in the repo', (doc) => {
    const problems = refs(doc).bare
      .map(({ at, name }) => ({ at, name, problem: bareProblem(doc, name) }))
      .filter(({ problem }) => problem !== null)
      .map(({ at, name, problem }) => `${at} ${name}: ${problem}`);
    expect(problems).toEqual([]);
  });

  it('a bare name that several folders hold, none of them the loop folder or the root, is refused', () => {
    expect(bareProblem('docs/loops/repo-health/LEARNINGS.md', 'index.ts')).toMatch(/files have this name; give its path/);
    expect(bareProblem('docs/loops/repo-health/LEARNINGS.md', 'no-such-file.ts')).toBe('not a file in the repo');
    expect(bareProblem('docs/loops/chat-health/LEARNINGS.md', 'LOOP.md')).toBeNull();
  });

  it('keeps the not-a-repo-file list honest: each entry is still named and still not a repo file', () => {
    const named = new Set(learnings.flatMap((d) => refs(d).bare.map((r) => r.name)));
    for (const name of Object.keys(NOT_REPO_FILES)) {
      expect(named.has(name), `${name} is no longer named in any LEARNINGS file; drop it from NOT_REPO_FILES`).toBe(true);
      expect(trackedNames.has(name), `${name} is now a repo file; drop it from NOT_REPO_FILES`).toBe(false);
    }
  });
});
