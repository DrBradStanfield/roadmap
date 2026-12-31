#!/usr/bin/env node
// This check covers the push step only. Earlier commands can replace binaries or config.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const GIT = '/usr/bin/git';
const PINNED = ['-c', 'core.hooksPath=/dev/null', '-c', 'protocol.ext.allow=never', '-c', 'core.fsmonitor=false', '-c', 'core.askPass='];
const PINNED_ENV = { GIT_NO_REPLACE_OBJECTS: '1', GIT_GRAFT_FILE: '/dev/null', GIT_TERMINAL_PROMPT: '0' };
const MOVED = 'main has moved: run `git fetch origin main` and `git merge --no-edit origin/main` (separately), then run node tools/loop-push.mjs again.';

// The cloud uses gpg.ssh.program for commit signing. This push never signs.
// GitHub runners set safe.directory. It widens which repo owners Git trusts.
const ANY_SCOPE = ['safe.directory'];
// Apple Git ships the system osxkeychain helper. Other helpers could run commands.
const CONFIG_ALLOWED = {
  system: ['filter.lfs.clean', 'filter.lfs.smudge', 'filter.lfs.process', 'filter.lfs.required', 'credential.helper=osxkeychain'],
  global: ['user.name', 'user.email', 'user.signingkey', 'gpg.format', 'gpg.ssh.program', 'commit.gpgsign',
    'http.proxyauthmethod', 'core.checkstat', 'core.trustctime', 'push.negotiate'],
  local: ['core.repositoryformatversion', 'core.filemode', 'core.bare', 'core.logallrefupdates', 'core.ignorecase',
    'core.precomposeunicode', 'core.symlinks', 'gc.auto', 'remote.origin.url', 'remote.origin.fetch',
    'branch.*.remote', 'branch.*.merge', 'user.name', 'user.email'],
  command: PINNED.filter((a) => a !== '-c').map((a) => a.slice(0, a.indexOf('=')).toLowerCase()),
};

function refuse(line) {
  console.error(`loop-push: refused: ${line}`);
  process.exit(1);
}

// The cloud proxy re-signs TLS. GIT_SSL_CAINFO changes which certificates Git trusts.
export function gitEnv(env) {
  const out = Object.fromEntries(Object.entries(env).filter(([k]) => !k.startsWith('GIT_')));
  const ca = env.GIT_SSL_CAINFO;
  let isFile = false;
  try { isFile = typeof ca === 'string' && ca !== '' && statSync(ca).isFile(); } catch {}
  return { ...out, ...(isFile ? { GIT_SSL_CAINFO: ca } : {}), ...PINNED_ENV };
}

const ENV = gitEnv(process.env);
let root = null;

function git(args, encoding = 'utf8') {
  const pre = root ? ['-C', root] : [];
  return execFileSync(GIT, [...pre, ...PINNED, ...args], {
    env: ENV, encoding, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024,
  });
}

const firstLine = (e) => String(e.stderr || e.message).trim().split('\n')[0];

// Exit 1 can mean an unset key or no ancestry. Other failures must refuse the push.
function gitOrNull(args) {
  try { return git(args); } catch (e) {
    if (e.status === 1) return null;
    refuse(`git ${args[0]} failed: ${firstLine(e)}`);
  }
}

const lines = (out) => out.split('\n').filter((l) => l !== '');

export function configProblems(out) {
  const parts = out.split('\0');
  const bad = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const scope = parts[i];
    const nl = parts[i + 1].indexOf('\n');
    const key = (nl < 0 ? parts[i + 1] : parts[i + 1].slice(0, nl)).toLowerCase();
    const value = nl < 0 ? '' : parts[i + 1].slice(nl + 1);
    const ok = [...ANY_SCOPE, ...(CONFIG_ALLOWED[scope] ?? [])].some((rule) => {
      const [name, want] = rule.split('=');
      const rx = new RegExp(`^${name.replace(/[.]/g, '\\.').replace('*', '.+')}$`);
      return rx.test(key) && (want === undefined || value === want);
    });
    if (!ok) bad.push(`${scope} ${key}`);
  }
  return bad;
}

function scopeProblems(entries) {
  const bad = [];
  for (const { mode, path } of entries) {
    if (mode === '160000') bad.push(`${path} (a gitlink)`);
    else if (mode === '120000') bad.push(`${path} (a symlink)`);
    else if (path.startsWith('docs/loops/') && /[^\x20-\x7e]/.test(path)) bad.push(`${path} (not plain ASCII)`);
    else if (path.startsWith('docs/loops/') && /\/\.git/i.test(path)) bad.push(`${path} (a git control file)`);
    else if (isBrads(path)) bad.push(`${path} (Brad's file: only Brad edits it)`);
    else if (!inScope(path)) bad.push(path);
  }
  return bad;
}

function isBrads(path) {
  const p = path.toLowerCase();
  return /^docs\/loops\/(registry\.md|_template\.md)(\/|$)/.test(p)
    || /^docs\/loops\/(.+\/)?(loop\.md|rules\.md|lint-allowlist\.json)(\/|$)/.test(p);
}

function inScope(path) {
  return path === 'docs/user-stories.md' || /^docs\/stories\/US-\d+\.md$/.test(path)
    || (path.startsWith('docs/loops/') && path.length > 'docs/loops/'.length);
}

// In raw diff-tree output, n leading colons mean n parents. The new mode is field n (zero-based).
export function parseRaw(out) {
  const parts = out.split('\0');
  if (parts[parts.length - 1] !== '') refuse('unexpected diff-tree output: unterminated');
  const entries = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const meta = parts[i].replace(/^\n/, '');
    const n = meta.match(/^:+/)?.[0].length ?? 0;
    if (!n) refuse(`unexpected diff-tree output: ${JSON.stringify(meta.slice(0, 40))}`);
    entries.push({ mode: meta.slice(n).split(' ')[n], path: parts[i + 1] });
  }
  return entries;
}

export const DOC_CAPS = [
  { re: /^CLAUDE\.md$/, lines: 160 },
  { re: /^(ios|widget-src)\/CLAUDE\.md$/, lines: 100 },
  { re: /^(\.claude\/.+\.md|docs\/reference\.md|docs\/deploy-runbook\.md)$/, lines: 500 },
  { re: /^docs\/loops\/(LOOP\.md|[^/]+\/(LOOP|LEARNINGS|RULES)\.md)$/, lines: 200, bytes: 25 * 1024 },
  { re: /^docs\/loops\/[^/]+\/notes\/[^/]+\.md$/, lines: 500 },
  { re: /^docs\/loops\/[^/]+\/\d{4}-W\d{2}\.md$/, lines: 150 },
];

export function capProblems(paths, read) {
  const bad = [];
  for (const path of paths) {
    const cap = DOC_CAPS.find((c) => c.re.test(path));
    if (!cap) continue;
    const buf = read(path);
    let n = buf.length && buf[buf.length - 1] !== 10 ? 1 : 0; // Count lines the same way scripts/file-size-baseline.mjs does.
    for (const b of buf) if (b === 10) n++;
    if (n > cap.lines) bad.push(`${path}: ${n} lines (cap ${cap.lines})`);
    if (cap.bytes && buf.length > cap.bytes) bad.push(`${path}: ${buf.length} bytes (cap ${cap.bytes})`);
  }
  return bad;
}

// SSH could run ProxyCommand. Local paths are for tests only, outside cloud sessions.
function allowedUrl(url) {
  if (/^https:\/\/[^\s]+$/.test(url)) return true;
  return process.env.LOOP_PUSH_TEST_ALLOW_LOCAL === '1' && process.env.CLAUDE_CODE_REMOTE !== 'true' && /^\/[^:\s]*$/.test(url);
}

// Never use a '+' refspec or --force. GitHub must also block force pushes and deletions.
export function pushArgs(sha) {
  return ['push', '--no-verify', '--porcelain', '--no-follow-tags', '--recurse-submodules=no', 'origin', `${sha}:refs/heads/main`];
}

// Do not use --git-path: it reports GIT_GRAFT_FILE's /dev/null instead of the repo's grafts file.
function gitPathExists(p) {
  const common = git(['rev-parse', '--git-common-dir']).trim();
  return existsSync(join(isAbsolute(common) ? common : resolve(root, common), p));
}

const DIFF = ['diff-tree', '-r', '-z', '--raw', '--no-renames', '--ignore-submodules=none', '--no-commit-id'];

function main() {
  if (process.argv.length > 2) refuse('takes no arguments: run `node tools/loop-push.mjs` alone.');
  if (!existsSync(GIT)) refuse(`${GIT} is missing.`);

  try { root = git(['rev-parse', '--show-toplevel']).trim(); } catch { refuse('not inside a git work tree.'); }
  if (!root) refuse('not inside a git work tree.');

  // Unlisted config can run commands or redirect the push.
  const badConfig = configProblems(git(['config', '--list', '--show-scope', '-z']));
  if (badConfig.length) refuse(`git config this script does not allow: ${badConfig.slice(0, 5).join(', ')}; unset it first.`);
  if (gitPathExists('info/grafts')) refuse('a grafts file (.git/info/grafts) exists; remove it first.');
  if (process.env.GIT_ALTERNATE_OBJECT_DIRECTORIES !== undefined || gitPathExists('objects/info/alternates')) {
    refuse('alternate object stores are set (objects/info/alternates); remove them first.');
  }

  const urls = lines(gitOrNull(['remote', 'get-url', '--all', 'origin']) ?? '');
  if (urls.length !== 1) refuse('origin must have exactly one URL.');
  if (!allowedUrl(urls[0])) refuse('origin must be an https:// URL.');

  // Check and push the same SHA in this process. A branch can move after a hook checks it.
  const sha = (gitOrNull(['rev-parse', '--verify', '--end-of-options', 'HEAD^{commit}']) ?? '').trim();
  if (!/^[0-9a-f]{40}$/.test(sha)) refuse('HEAD is not a commit.');

  try {
    git(['fetch', '--no-tags', '--no-recurse-submodules', 'origin', '+refs/heads/main:refs/loop-push/main']);
  } catch (e) {
    refuse(`fetch of origin main failed: ${firstLine(e)}`);
  }
  const R = (gitOrNull(['rev-parse', '--verify', '--end-of-options', 'refs/loop-push/main^{commit}']) ?? '').trim();
  if (!/^[0-9a-f]{40}$/.test(R)) refuse("could not read origin's main.");

  // This catches accidental edits. A modified script can remove its own check.
  const self = realpathSync(fileURLToPath(import.meta.url));
  const expected = join(realpathSync(root), 'tools', 'loop-push.mjs');
  if (realpathSync(process.argv[1]) !== expected || self !== expected) {
    refuse(`run it from the repo's top folder as node tools/loop-push.mjs (this copy is ${self}).`);
  }
  let mainCopy = null;
  try { mainCopy = git(['cat-file', 'blob', `${R}:tools/loop-push.mjs`], 'buffer'); } catch {}
  if (!mainCopy || !readFileSync(self).equals(mainCopy)) refuse(`this copy differs from main's. ${MOVED}`);

  if (sha === R) {
    console.log('loop-push: nothing to push');
    return;
  }
  if (gitOrNull(['merge-base', '--is-ancestor', sha, R]) !== null) {
    console.log('loop-push: nothing to push (HEAD is behind main)');
    return;
  }
  if (gitOrNull(['merge-base', '--is-ancestor', R, sha]) === null) refuse(MOVED);

  // Shallow clones can hide commits from the walk. Keep the net diff and ancestry checks.
  const net = parseRaw(git([...DIFF, R, sha]));
  const bad = new Set(scopeProblems(net));
  for (const c of lines(git(['rev-list', '--no-merges', `${R}..${sha}`]))) {
    for (const p of scopeProblems(parseRaw(git([...DIFF, '--root', c])))) bad.add(p);
  }
  for (const m of lines(git(['rev-list', '--merges', `${R}..${sha}`]))) {
    for (const p of scopeProblems(parseRaw(git([...DIFF, '-c', m])))) bad.add(p);
  }
  if (bad.size) {
    const list = [...bad];
    refuse(`outside a loop's scope: ${list.slice(0, 5).join(', ')}${list.length > 5 ? ` and ${list.length - 5} more` : ''}. `
      + 'Loops push only docs/loops/ in plain ASCII, no .git* names (not REGISTRY.md, _TEMPLATE.md, any LOOP.md, RULES.md or lint-allowlist.json), docs/user-stories.md and docs/stories/US-<digits>.md; '
      + 'land the rest by a claude/ branch and PR.');
  }

  // Check the bytes at the SHA being pushed.
  const capped = capProblems(net.filter((e) => !/^0+$/.test(e.mode)).map((e) => e.path),
    (p) => git(['cat-file', 'blob', `${sha}:${p}`], 'buffer'));
  if (capped.length) {
    refuse(`over a line cap (DOC_CAPS in tools/loop-push.mjs, docs/loops/LOOP.md): ${capped.join(', ')}. `
      + 'Split or trim it, commit, then run node tools/loop-push.mjs again.');
  }

  try {
    git(pushArgs(sha));
  } catch (e) {
    console.error(String(e.stderr || e.message).trim());
    refuse(`push failed. ${MOVED}`);
  }

  console.log(`loop-push: pushed ${sha} to main (${net.length} paths)`);
}

let direct = false;
try { direct = realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch {}
if (direct) main();
