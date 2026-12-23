import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

export const INDEX = 'docs/user-stories.md';
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

export const STORY_LINE = /^- \[US-(\d+) · .*\]\((?<target>stories\/US-\1\.md)\)$/;
export const CONSTITUTION_LINE = /^- \[[^\]]+\]\((?<target>stories\/_constitution\.md)\)$/;
const TARGET = /\]\(([^)\s]+)\)/g;
const isRelative = (t) => !/^([a-z][a-z0-9+.-]*:|[#/])/i.test(t);

export const toPart = (text) => text.replace(TARGET, (m, t) => (isRelative(t) ? `](../${t})` : m));
export const fromPart = (text) => text.replace(TARGET, (m, t) => (t.startsWith('../') ? `](${t.slice(3)})` : m));

export const isStoriesPath = (p) => p === INDEX || /^docs\/stories\/[^/]+\.md$/.test(p);

// tools/split-stories.mjs must be the exact inverse. Blank lines between stories live in the index.
export function expandIndex(index, readPart) {
  const seen = new Set();
  return index
    .split('\n')
    .map((line) => {
      const target = (STORY_LINE.exec(line) || CONSTITUTION_LINE.exec(line))?.groups?.target;
      if (!target) return line;
      if (seen.has(target)) throw new Error(`stories: the index lists ${basename(target, '.md')} twice`);
      seen.add(target);
      const text = readPart(target);
      return fromPart(text.endsWith('\n') ? text.slice(0, -1) : text);
    })
    .join('\n');
}

/**
 * With `ref`, keep git's error for the index. A missing part must always throw
 * a plain Error so no caller can take it for an absent index.
 * @param {string} indexPath
 * @param {{ ref?: string }} [opts]
 * @returns {string}
 */
export function readStories(indexPath, { ref } = {}) {
  const dir = dirname(indexPath);
  // The ref may hold folders the working tree does not.
  let cwd = dir;
  while (!existsSync(cwd)) cwd = dirname(cwd);
  const at = (rel) => `${ref}:./${relative(cwd, join(dir, rel))}`;
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 30 });
  const read = ref === undefined ? (rel) => readFileSync(join(dir, rel), 'utf8') : (rel) => git('show', at(rel));
  const has = (rel) => {
    if (ref === undefined) return existsSync(join(dir, rel));
    try {
      git('cat-file', '-e', at(rel));
      return true;
    } catch (e) {
      // Only git's "no such path" counts as absent. An unreadable tree (silent exit 1)
      // or any other failure must never turn a split base into an index that defines no story.
      if (e.status === 128 && /does not exist in|exists on disk, but not in/.test(String(e.stderr))) return false;
      throw e;
    }
  };
  const index = read(basename(indexPath));
  if (!has('stories')) {
    if (index.split('\n').some((l) => STORY_LINE.test(l) || CONSTITUTION_LINE.test(l))) {
      throw new Error(`stories: the index links stories/ parts, but there is no stories/ folder${ref === undefined ? '' : ` at ${ref}`}`);
    }
    return index;
  }
  return expandIndex(index, (rel) => {
    try {
      return read(rel);
    } catch (e) {
      throw new Error(`stories: the index links ${rel}, which cannot be read${ref === undefined ? '' : ` at ${ref}`}: ${String(e.stderr || e.message).trim()}`);
    }
  });
}

/**
 * @type {(root?: string, opts?: { ref?: string }) => string}
 */
export const loadStories = (root = repoRoot, opts = {}) => readStories(join(root, INDEX), opts);
