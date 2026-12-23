#!/usr/bin/env node
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { INDEX, STORY_LINE, CONSTITUTION_LINE, loadStories, toPart } from './stories.mjs';
import { SplitRefusal, checkExisting, checkGitEnv, checkMerge, checkNormalize, conflictMarker, diffs, gitIn, guardedRoot, mergeHead, readTree } from './split-stories-guards.mjs';

export { SplitRefusal };

const STORY = /^### (US-\d+) · (.*)$/;
const CONSTITUTION = /^## (The product constitution)\b/;
const BOUNDARY = /^(#{1,3} |---\s*$)/;
const SHAPE = "one heading, its body to its last non-blank line, one final newline";
const REPAIR = 'run `node tools/split-stories.mjs --normalize`';

export function planSplit(text) {
  const lines = text.split('\n');
  const already = lines.find((l) => STORY_LINE.test(l) || CONSTITUTION_LINE.test(l));
  if (already !== undefined) throw new SplitRefusal(`the input is already split: it holds the index line "${already}"`);
  const index = [];
  const parts = new Map();
  for (let i = 0; i < lines.length; ) {
    const story = STORY.exec(lines[i]);
    if (!story && lines[i].startsWith('### US-')) throw new SplitRefusal(`a story heading is not "### US-NN · <title>": ${lines[i]}`);
    const cons = !story && CONSTITUTION.exec(lines[i]);
    if (!story && !cons) {
      index.push(lines[i++]);
      continue;
    }
    let end = i + 1;
    while (end < lines.length && !BOUNDARY.test(lines[end])) end++;
    while (end > i + 1 && lines[end - 1] === '') end--;
    const name = story ? `${story[1]}.md` : '_constitution.md';
    if (parts.has(name)) throw new SplitRefusal(`${story ? story[1] : 'the constitution'} appears twice`);
    const label = story ? `${story[1]} · ${story[2].split(' — ')[0]}` : cons[1];
    const line = `- [${label}](stories/${name})`;
    if (/[[\]]/.test(label) || (story && !story[2].split(' — ')[0].trim()) || !(story ? STORY_LINE : CONSTITUTION_LINE).test(line)) {
      throw new SplitRefusal(`the title of ${story ? story[1] : 'the constitution'} would break its index line: ${line}`);
    }
    parts.set(name, `${toPart(lines.slice(i, end).join('\n'))}\n`);
    index.push(line);
    i = end;
  }
  return { index: index.join('\n'), parts };
}

// Deletes every .md file in docs/stories missing from the plan.
// A failure can leave files removed or overwritten. SplitRefusal.partway reports what changed.
function writePlan(root, { index, parts }) {
  const dir = join(root, 'docs/stories');
  const removed = [];
  let made, tmp, written = 0;
  try {
    made = mkdirSync(dir, { recursive: true });
    for (const f of readdirSync(dir).filter((f) => f.endsWith('.md') && !parts.has(f))) {
      rmSync(join(dir, f));
      removed.push(f);
    }
    for (const [path, text] of [...[...parts].map(([n, t]) => [join(dir, n), t]), [join(root, INDEX), index]]) {
      tmp = `${path}.tmp`; // a full disk fails the temp file, never the part it replaces
      writeFileSync(tmp, text);
      renameSync(tmp, path);
      tmp = undefined;
      written++;
    }
    return removed;
  } catch (e) {
    try {
      if (tmp !== undefined) rmSync(tmp, { force: true });
    } catch {}
    const done = [`${written} file${written === 1 ? '' : 's'} written`, removed.length && `${removed.length} removed`, made && 'docs/stories/ created'];
    throw new SplitRefusal(`cannot write under ${root}: ${e.message}`, written || removed.length || made ? `${done.filter(Boolean).join(', ')} under ${root}` : undefined);
  }
}

export function verifyPlan(text, plan) {
  const tmp = mkdtempSync(join(tmpdir(), 'split-stories-'));
  try {
    try {
      writePlan(tmp, plan);
    } catch (e) {
      throw new SplitRefusal(e.message);
    }
    const back = loadStories(tmp);
    if (back === text) return;
    let k = 0;
    while (k < back.length && back[k] === text[k]) k++;
    const line = text.slice(0, k).split('\n').length;
    throw new SplitRefusal(`the round trip is not exact: the reassembled text first differs at line ${line} (${back.length} vs ${text.length} bytes)`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

export function splitStories({ root = process.cwd(), from, out, replace = false } = {}) {
  // Outside a merge, --replace overwrites differing parts and the index.
  // During a merge, the incoming split must match the merge base monolith exactly.
  const guarded = guardedRoot(root, out);
  let text;
  try {
    text = from === undefined
      ? readFileSync(join(root, INDEX), 'utf8')
      : gitIn(root)('show', `${from}:${INDEX}`);
  } catch (e) {
    throw new SplitRefusal(`cannot read the stories${from === undefined ? '' : ` at ${from}`}: ${String(e.stderr || e.message).trim()}`);
  }
  const plan = planSplit(text);
  verifyPlan(text, plan);
  if (guarded !== undefined) {
    const incoming = mergeHead(guarded);
    if (incoming !== undefined) checkMerge(guarded, incoming, planSplit);
    else if (!replace) checkExisting(guarded, plan);
  }
  const stale = writePlan(out ?? root, plan);
  return {
    stories: [...plan.parts.keys()].filter((n) => n.startsWith('US-')).length,
    parts: plan.parts.size,
    indexBytes: Buffer.byteLength(plan.index),
    stale,
  };
}

function treeAndPlan(root) {
  if (!existsSync(join(root, 'docs/stories'))) throw new SplitRefusal('there is no split tree here: docs/stories/ does not exist');
  const have = readTree(root);
  const marker = conflictMarker(have); // Check raw files before loadStories can fail on a conflict.
  if (marker !== undefined) return { marker: `${marker}: resolve the conflict by hand` };
  let text;
  try {
    text = loadStories(root);
  } catch (e) {
    throw new SplitRefusal(`the loader refuses the tree: ${e.message}`);
  }
  return { have, plan: planSplit(text), text };
}

export function shapeReport(root) {
  const { have, plan, marker } = treeAndPlan(root);
  if (marker !== undefined) return marker;
  const [d] = diffs(have, plan);
  if (d === undefined) return undefined;
  if (d.have === undefined || d.want === undefined) return `${d.path} ${d.have === undefined ? 'is missing' : 'is listed in no index line'}`;
  const rule = d.path === INDEX ? "the split's exact index (the text outside the parts as is, one line per part)" : `the split's exact form (${SHAPE})`;
  const [a, b] = [d.have.split('\n'), d.want.split('\n')];
  let k = 0;
  while (k < a.length && a[k] === b[k]) k++;
  const at = (l) => (k < l.length ? JSON.stringify(l[k]) : '(end of file)');
  return `${d.path} is not in ${rule}: ${REPAIR}\n  line ${k + 1}\n    have: ${at(a)}\n    want: ${at(b)}`;
}

export function normalizeStories({ root = process.cwd() } = {}) {
  checkNormalize(root);
  const { have, plan, text, marker } = treeAndPlan(root);
  if (marker !== undefined) throw new SplitRefusal(marker);
  verifyPlan(text, plan);
  const changed = diffs(have, plan);
  for (const d of changed) {
    if (d.want === undefined) throw new SplitRefusal(`${d.path} is listed in no index line, so normalizing would delete it`);
    if (d.have === undefined) throw new SplitRefusal(`normalizing would make a new part, ${d.path}: a story heading sits inside another part`);
    if (d.path === INDEX || d.have.trimEnd() === d.want.trimEnd()) continue;
    const [a, b] = [d.have.trimEnd().split('\n'), d.want.trimEnd().split('\n')];
    let k = 0;
    while (a[k] === b[k]) k++;
    while (k < a.length - 1 && !a[k].trim()) k++;
    const where = k < a.length ? `, from its line ${k + 1}: ${JSON.stringify(a[k])}` : `: it would gain its line ${k + 1}, ${JSON.stringify(b[k])}`;
    throw new SplitRefusal(`normalizing would change the text of ${d.path}, not only its shape${where}. Edit it by hand`);
  }
  if (changed.length) writePlan(root, plan);
  return changed.map((d) => d.path);
}

function main(argv) {
  const opts = {};
  const usage = () => {
    console.error('usage: node tools/split-stories.mjs [--from <git-ref>] [--out <dir>] [--replace] | --normalize');
    return 64;
  };
  for (let i = 0; i < argv.length; i += 2) {
    const [flag, value] = [argv[i], argv[i + 1]];
    if (flag === '--replace' || flag === '--normalize') {
      opts[flag.slice(2)] = true;
      i--;
      continue;
    }
    if ((flag !== '--from' && flag !== '--out') || value === undefined || value.startsWith('--')) return usage();
    opts[flag.slice(2)] = flag === '--out' ? resolve(value) : value;
  }
  if (opts.normalize && Object.keys(opts).length > 1) return usage();
  try {
    checkGitEnv();
    if (opts.normalize) {
      const changed = normalizeStories();
      console.log(changed.length
        ? `split-stories: normalized ${changed.join(', ')}; the stories text is unchanged.`
        : "split-stories: the tree is already in the split's exact form; nothing written.");
      return 0;
    }
    const r = splitStories(opts);
    const where = opts.out ?? process.cwd();
    console.log(`split-stories: ${r.stories} stories, ${r.parts} parts, index ${r.indexBytes} bytes, written under ${where}; round trip exact.`);
    if (r.stale.length) console.log(`split-stories: removed stale parts: ${r.stale.join(', ')}`);
    return 0;
  } catch (e) {
    if (!(e instanceof SplitRefusal)) throw e;
    console.error(`split-stories: ${e.partway ? `refused partway: ${e.partway}` : 'refused, nothing written'}: ${e.message}`);
    return 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
