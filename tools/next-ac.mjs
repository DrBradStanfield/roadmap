#!/usr/bin/env node
// Two workers can still get the same id before either opens a PR.
// Run again right before pushing, after `git fetch`, and renumber if it changed.
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadStories } from './stories.mjs';

const STORY_HEAD = /^### (US-\d+)\b/;
const ANY_HEAD = /^#{1,3} /;
const LEADING_AC = /^\s*[-*]\s+(?:\*\*)?(AC\d+[a-z]?)(?![\w])/;
// Amendments repeat an id on purpose.
const DEFINES_AC = /^\s*[-*]\s+(?:\*\*)?(AC\d+[a-z]?)(?:\*\*)?(?=\s*(?:$|[:(—–.,;]|[A-Z]{3,}\b))/;

/**
 * @param {string} text
 * @param {RegExp} [pattern] LEADING_AC (any leading id), or DEFINES_AC (definitions only)
 * @returns {Map<string, string[]>}
 */
export function leadingAcIds(text, pattern = LEADING_AC) {
  const out = new Map();
  let story = null;
  for (const line of text.split('\n')) {
    const head = line.match(STORY_HEAD);
    if (head) {
      story = head[1];
      if (!out.has(story)) out.set(story, []);
      continue;
    }
    if (ANY_HEAD.test(line)) { story = null; continue; }
    const ac = story && line.match(pattern);
    if (ac) out.get(story).push(ac[1]);
  }
  return out;
}

/**
 * @param {string} text
 * @returns {string[]}
 */
export function duplicateAcIds(text) {
  const dups = [];
  for (const [story, ids] of leadingAcIds(text, DEFINES_AC)) {
    const seen = new Set();
    for (const id of ids) {
      const key = `${story} ${id}`;
      if (seen.has(id) && !dups.includes(key)) dups.push(key);
      seen.add(id);
    }
  }
  return dups;
}

/**
 * @param {string[]} texts
 * @param {string} story
 * @returns {string | null}
 */
export function nextAcId(texts, story) {
  let found = false;
  let max = 0;
  for (const text of texts) {
    const ids = leadingAcIds(text).get(story);
    if (!ids) continue;
    found = true;
    for (const id of ids) max = Math.max(max, Number(id.match(/\d+/)[0]));
  }
  return found ? `AC${max + 1}` : null;
}

// Use a private ref so no remote branch is ever overwritten.
export const prRef = (n) => `refs/next-ac/pr/${n}`;
// A listing this long may be cut short.
export const PR_LIMIT = 200;

/**
 * @param {string} root
 */
export function liveSource(root) {
  const run = (cmd, args, input) => execFileSync(cmd, args, { cwd: root, encoding: 'utf8', input, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'], maxBuffer: 1 << 30 });
  return {
    /** @returns {{ number: number, headRefName: string }[]} */
    openPrs: () => JSON.parse(run('gh', ['pr', 'list', '--state', 'open', '--limit', String(PR_LIMIT), '--json', 'number,headRefName'])),
    // GitHub provides pull/<n>/head even for a fork's PR.
    /** @param {number[]} numbers */
    fetch: (numbers) => run('git', ['fetch', '-q', 'origin', '+refs/heads/main:refs/remotes/origin/main',
      ...numbers.map((n) => `+refs/pull/${n}/head:${prRef(n)}`)]),
    /** @param {string} ref */
    storiesAt: (ref) => loadStories(root, { ref }),
    cleanup: () => {
      const refs = run('git', ['for-each-ref', '--format=%(refname)', 'refs/next-ac/']).split('\n').filter(Boolean);
      if (refs.length) run('git', ['update-ref', '--stdin'], refs.map((r) => `delete ${r}\n`).join(''));
    },
  };
}

/**
 * @param {ReturnType<typeof liveSource>} source
 * @returns {{ texts: string[], read: string[], skipped: string[], truncated: boolean }}
 */
export function collectVersions(source) {
  const listed = source.openPrs();
  if (listed.length >= PR_LIMIT) return { texts: [], read: [], skipped: [], truncated: true };
  const prs = listed.filter((pr) => Number.isSafeInteger(pr.number) && pr.number > 0);
  try {
    source.fetch(prs.map((pr) => pr.number));
    const texts = [source.storiesAt('origin/main')];
    const read = ['origin/main'];
    const skipped = [];
    for (const pr of prs) {
      try {
        texts.push(source.storiesAt(prRef(pr.number)));
        read.push(`#${pr.number}`);
      } catch {
        skipped.push(`#${pr.number} (${pr.headRefName})`);
      }
    }
    return { texts, read, skipped, truncated: false };
  } finally {
    source.cleanup();
  }
}

/**
 * @param {string[]} argv
 * @param {ReturnType<typeof liveSource>} source
 * @returns {{ code: number, out: string, err: string }}
 */
export function main(argv, source) {
  const allowUnread = argv.includes('--allow-unread');
  const args = argv.filter((a) => a !== '--allow-unread');
  const story = args[0];
  if (args.length !== 1 || !/^US-\d+$/.test(story)) return { code: 2, out: '', err: 'usage: node tools/next-ac.mjs [--allow-unread] <US-id>, for example US-64\n' };
  const { texts, read, skipped, truncated } = collectVersions(source);
  if (truncated) return { code: 1, out: '', err: `the open PR list reached its limit of ${PR_LIMIT} and may be cut short; no id printed\n` };
  const next = nextAcId(texts, story);
  const note = `read ${read.length} versions (origin/main and ${read.length - 1} open PRs)`;
  if (!next) return { code: 1, out: '', err: `${story} is in no version read; ${note}${skipped.length ? `; could not read ${skipped.join(', ')}` : ''}\n` };
  if (!skipped.length) return { code: 0, out: `${story} ${next}\n`, err: `${note}\n` };
  if (!allowUnread) return { code: 1, out: '', err: `${note}; could not read ${skipped.join(', ')}, so the id is not certain (pass --allow-unread to print it anyway)\n` };
  return { code: 0, out: `${story} ${next}\n`, err: `${note}; warning: could not read ${skipped.join(', ')}, which may already hold a higher id\n` };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  try {
    const r = main(process.argv.slice(2), liveSource(root));
    process.stdout.write(r.out);
    process.stderr.write(r.err);
    process.exit(r.code);
  } catch (e) {
    process.stderr.write(`next-ac: ${String(e instanceof Error ? e.message : e).split('\n')[0]}\n`);
    process.exit(1);
  }
}
