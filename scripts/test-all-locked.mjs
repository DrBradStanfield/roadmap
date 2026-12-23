#!/usr/bin/env node
// The git common dir shares the lock across worktrees.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { workerCap, inCI } from './test-workers.mjs';

export function lockDir() {
  try {
    const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    if (common) return path.join(common, 'test-all.lock');
  } catch { }
  return path.join(os.tmpdir(), 'roadmap-test-all.lock');
}

const alive = (pid) => {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
};
const groupAlive = (pgid) => {
  try { process.kill(-pgid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
};
export const holderAlive = (h) => !!h && (alive(h.pid) || (!!h.child && groupAlive(h.child)));

export function readHolder(dir) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, 'owner.json'), 'utf8')); } catch { return null; }
}

const writeOwner = (dir, info) => fs.writeFileSync(path.join(dir, 'owner.json'), JSON.stringify(info));

// The vitest pid is its process group ID so a killed wrapper leaves the lock held.
export function recordChild(dir, pid) {
  const h = readHolder(dir);
  if (h && h.pid === process.pid) writeOwner(dir, { ...h, child: pid });
}

export function tryAcquire(dir, info = { pid: process.pid, started: new Date().toISOString(), cwd: process.cwd() }) {
  try {
    fs.mkdirSync(dir);
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    const holder = readHolder(dir);
    if (holderAlive(holder)) return false;
    if (!holder) {
      // A new owner may not have written owner.json yet.
      try { if (Date.now() - fs.statSync(dir).mtimeMs < 10_000) return false; } catch { return false; }
    }
    // Rename first so only one racing taker wins. Check what moved in case a fresh owner got in.
    const aside = `${dir}.stale-${process.pid}-${Date.now()}`;
    try { fs.renameSync(dir, aside); } catch { return false; }
    const moved = readHolder(aside);
    if (holder ? moved?.pid !== holder.pid : holderAlive(moved)) {
      try { fs.renameSync(aside, dir); } catch { }
      return false;
    }
    fs.rmSync(aside, { recursive: true, force: true });
    return tryAcquire(dir, info);
  }
  writeOwner(dir, info);
  return true;
}

export function release(dir, pid = process.pid) {
  const holder = readHolder(dir);
  if (holder && holder.pid === pid) fs.rmSync(dir, { recursive: true, force: true });
}

export async function acquire(dir, { timeoutMs = 60 * 60_000, pollMs = 3000, log = console.error } = {}) {
  const end = Date.now() + timeoutMs;
  let told = false;
  while (!tryAcquire(dir)) {
    if (!told) {
      const h = readHolder(dir);
      const hint = !holderAlive(h) ? `looks stale; to clear: rm -rf ${dir}`
        : alive(h.pid) ? `do not remove; pid ${h.pid} is alive` : `do not remove; vitest pid ${h.child} is alive`;
      log(`test:all is locked by pid ${h?.pid ?? '?'} (started ${h?.started ?? '?'}, in ${h?.cwd ?? '?'}); waiting (${hint})`);
      told = true;
    }
    if (Date.now() >= end) throw new Error(`timed out waiting for the test:all lock (${dir})`);
    await new Promise((r) => setTimeout(r, pollMs));
  }
}

export { workerCap, inCI };
export const timeoutMinutes = (env = process.env) => (Number(env.TEST_ALL_LOCK_TIMEOUT_MIN) > 0 ? Number(env.TEST_ALL_LOCK_TIMEOUT_MIN) : 60);
export const isTargeted = (extra) =>
  extra.some((a, i) => !a.startsWith('-') && !(i > 0 && extra[i - 1].startsWith('-') && !extra[i - 1].includes('=')) &&
    (a.includes('/') || a.includes('.test.') || /\.(ts|tsx|mjs|js)$/.test(a)));

export function vitestArgs(extra, env = process.env) {
  return inCI(env) ? ['run', ...extra] : ['run', `--maxWorkers=${workerCap(env)}`, ...extra];
}

export function findVitest(from = process.cwd()) {
  for (let d = path.resolve(from); ; d = path.dirname(d)) {
    const bin = path.join(d, 'node_modules', '.bin', 'vitest');
    if (fs.existsSync(bin)) return bin;
    if (path.dirname(d) === d) return null;
  }
}

async function main() {
  const extra = process.argv.slice(2);
  const bin = findVitest();
  if (!bin) { console.error('test:all: no node_modules/.bin/vitest found above ' + process.cwd()); process.exit(1); }
  const locked = !inCI() && !isTargeted(extra);
  const dir = lockDir();
  const poll = Number(process.env.TEST_ALL_LOCK_POLL_MS) > 0 ? { pollMs: Number(process.env.TEST_ALL_LOCK_POLL_MS) } : {};
  if (locked) await acquire(dir, { timeoutMs: timeoutMinutes() * 60_000, ...poll });

  // Install handlers before spawn so a signal during startup cannot strand vitest with the lock.
  // The event loop runs them after `child` is set.
  let firstSignal = 0;
  let exitCode = null;
  for (const [name, num] of [['SIGINT', 2], ['SIGTERM', 15]]) {
    process.on(name, () => {
      // npm forwards one Ctrl-C as several signals within milliseconds.
      if (!firstSignal) { firstSignal = Date.now(); exitCode = 128 + num; kill(name); }
      else if (Date.now() - firstSignal > 1000) kill('SIGKILL');
    });
  }
  // Outside CI, the process group lets signals and the lock cover vitest's workers too.
  const child = spawn(bin, vitestArgs(extra), { stdio: 'inherit', detached: !inCI() });
  const kill = (sig) => { try { process.kill(inCI() ? child.pid : -child.pid, sig); } catch { } };
  if (locked) {
    try { recordChild(dir, child.pid); } catch (e) { kill('SIGKILL'); release(dir); console.error(`test:all: ${e.message}`); process.exit(1); }
  }
  child.on('error', (e) => { console.error(`test:all: could not start vitest (${e.code ?? e.message})`); exitCode = 1; if (locked) release(dir); process.exit(1); });
  child.on('exit', (code, sig) => {
    if (locked) release(dir);
    process.exit(exitCode ?? code ?? (sig ? 128 + (os.constants.signals[sig] ?? 0) : 1));
  });
}

// Node gives import.meta.url as the real path and argv[1] as typed.
const entry = process.argv[1] && fs.existsSync(process.argv[1]) ? fs.realpathSync(process.argv[1]) : '';
if (entry === fs.realpathSync(fileURLToPath(import.meta.url))) {
  main().catch((e) => { console.error(e.message); process.exit(1); });
}
